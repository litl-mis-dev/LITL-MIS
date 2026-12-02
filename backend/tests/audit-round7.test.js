// Audit round 7: profile photos lose their hidden data (GPS location) and
// are resized before they're stored, and a reminder run still sending when
// the server shuts down gets time to finish. Also one set of character
// limits for the whole system: the forms, the server checks and the database
// columns must agree. Runs locally with no database, email or network.
// Run with: npm test
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const test = require('node:test')
const sharp = require('sharp')

process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-123'
const backend = path.resolve(__dirname, '..')
const stub = (rel, exports) => { require.cache[require.resolve(path.join(backend, rel))] = { exports } }

let lookups = 0
stub('src/lib/prisma', {
  user: { findUnique: async () => { lookups++; return null } },
  certificate: { findFirst: async () => { lookups++; return null } },
  membershipCertificate: { findFirst: async () => { lookups++; return null }, findUnique: async () => { lookups++; return null } },
})
const sentEmails = []
stub('src/utils/email', new Proxy({}, { get: (_, name) => (name === 'sendContactFormEmail' ? async (m) => sentEmails.push(m) : async () => {}) }))
stub('src/utils/auditLog', { writeAuditLog: async () => {} })
stub('src/realtime/socket', new Proxy({}, { get: () => () => {} }))

const validators = require(path.join(backend, 'src/utils/validators'))
const { LIMITS } = validators
const { validateMembersListRows } = require(path.join(backend, 'src/services/membersList.service'))
const { fitTitle } = require(path.join(backend, 'src/services/notification.service'))
const contact = require(path.join(backend, 'src/controllers/contact.controller'))
const auth = require(path.join(backend, 'src/controllers/auth.controller'))
const certification = require(path.join(backend, 'src/controllers/certification.controller'))

const { normalizeAvatar } = require(path.join(backend, 'src/utils/avatarImage'))
const { waitForBackgroundWork } = require(path.join(backend, 'src/utils/backgroundWork'))

test('shutdown waits for reminders that are still sending', async () => {
  let sent = 0
  const run = (async () => { for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 20)); sent++ } })()
  assert.equal(await waitForBackgroundWork(run, 2000), 'finished')
  assert.equal(sent, 5, 'every email in the run went out before shutdown')
})

test('shutdown never waits longer than the limit, and copes with no work or a failed run', async () => {
  const started = Date.now()
  assert.equal(await waitForBackgroundWork(new Promise(() => {}), 50), 'timed out')
  assert.ok(Date.now() - started < 1000)
  assert.equal(await waitForBackgroundWork(Promise.resolve(), 50), 'finished')
  assert.equal(await waitForBackgroundWork(Promise.reject(new Error('SMTP down')), 50), 'finished')
})

// A 2000 × 1000 phone-style photo, stored sideways (EXIF orientation 6),
// with a GPS location and camera details.
const phonePhoto = () => sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#c45a00' } })
  .jpeg()
  .withMetadata({ orientation: 6 })
  .withExifMerge({
    IFD0: { Make: 'PhoneMaker', Model: 'Phone 15' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '14/1 16/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '120/1 52/1 0/1' },
  })
  .toBuffer()

test('profile photo: GPS and camera data are removed', async () => {
  const before = await sharp(await phonePhoto()).metadata()
  assert.ok(before.exif, 'the test photo starts with EXIF data')
  assert.equal(before.orientation, 6, 'the test photo is stored sideways')
  assert.ok(before.exif.includes(Buffer.from('PhoneMaker')), 'the test photo names its camera')

  const after = await sharp(await normalizeAvatar(await phonePhoto())).metadata()
  assert.equal(after.exif, undefined)
  assert.equal(after.format, 'webp')
})

test('profile photo: turned upright and shrunk to fit 512 × 512', async () => {
  const after = await sharp(await normalizeAvatar(await phonePhoto())).metadata()
  // Orientation 6 means the camera was turned: the stored 2000 × 1000 image
  // is really 1000 × 2000, so upright and shrunk it's 256 × 512.
  assert.deepEqual([after.width, after.height], [256, 512])
  assert.equal(after.orientation, undefined)
})

test('profile photo: small images are not enlarged; transparency is kept', async () => {
  const small = await sharp({ create: { width: 120, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
  const after = await sharp(await normalizeAvatar(small)).metadata()
  assert.deepEqual([after.width, after.height], [120, 80])
  assert.equal(after.hasAlpha, true)
})

// ── Field limits: general text 255, long text 1000, formats keep their own ──
const letters = (n) => 'A'.repeat(n)
const call = async (fn, req) => {
  const out = { status: 200 }
  const res = { status(s) { out.status = s; return this }, json(b) { out.body = b; return this }, cookie() { return this } }
  await fn({ body: {}, params: {}, query: {}, headers: {}, cookies: {}, ip: '10.0.0.1', ...req }, res)
  return out
}

test('the forms and the server use the same limits', async () => {
  const forms = await import(pathToFileURL(path.join(backend, '..', 'frontend', 'src', 'utils', 'fieldLimits.js')).href)
  assert.deepEqual({ ...forms.LIMITS }, LIMITS)
})

test('general text is 255, long text 1000, formats keep their own limit', () => {
  for (const key of ['name', 'eventTitle', 'proponent', 'eventLocation', 'disbursementField', 'fundCategory', 'documentName',
    'announcementTitle', 'remarks', 'revokeReason', 'membersListLastName', 'contactName', 'contactOrganization', 'contactSubject', 'url']) {
    assert.equal(LIMITS[key], 255, key)
  }
  for (const key of ['eventDescription', 'announcementMessage', 'contactMessage']) assert.equal(LIMITS[key], 1000, key)
  assert.equal(LIMITS.email, 254)
  assert.equal(LIMITS.password, 72)
  assert.equal(LIMITS.studentNumber, 20)
})

// Each database column and the limit it must hold (prisma/schema.prisma).
const COLUMNS = {
  'User.email': LIMITS.email, 'User.studentNumber': LIMITS.studentNumber,
  'Member.firstName': LIMITS.name, 'Member.middleName': LIMITS.name, 'Member.lastName': LIMITS.name, 'Member.suffix': LIMITS.suffix,
  'PendingRegistration.firstName': LIMITS.name, 'PendingRegistration.lastName': LIMITS.name,
  'PendingRegistration.email': LIMITS.email, 'PendingRegistration.studentNumber': LIMITS.studentNumber,
  'AdviserInvite.firstName': LIMITS.name, 'AdviserInvite.lastName': LIMITS.name, 'AdviserInvite.email': LIMITS.email,
  'PendingEmailChange.newEmail': LIMITS.email,
  'Event.title': LIMITS.eventTitle, 'Event.proponent': LIMITS.proponent, 'Event.location': LIMITS.eventLocation, 'Event.googleFormUrl': LIMITS.url,
  'Disbursement.name': LIMITS.disbursementField, 'Disbursement.purposeOfFund': LIMITS.disbursementField,
  'Disbursement.titleOfActivities': LIMITS.disbursementField, 'Disbursement.receivedBy': LIMITS.disbursementField,
  'Disbursement.receivedByPosition': LIMITS.disbursementField,
  'ReturnFund.receivedFrom': LIMITS.disbursementField, 'ReturnFund.refundedBy': LIMITS.disbursementField,
  'FundCategory.name': LIMITS.fundCategory, 'DocumentItem.name': LIMITS.documentName,
  'Announcement.title': LIMITS.announcementTitle, 'Notification.title': LIMITS.notificationTitle,
  'Audit.remarks': LIMITS.remarks, 'Certificate.revokeReason': LIMITS.revokeReason,
  'MembersListEntry.lastName': LIMITS.membersListLastName, 'MembersListEntry.studentNumber': LIMITS.studentNumber,
}

test('every database column is sized to its field limit', () => {
  const schema = fs.readFileSync(path.join(backend, 'prisma/schema.prisma'), 'utf8').replace(/\r\n/g, '\n')
  const sizes = {}
  let model = null
  for (const line of schema.split('\n')) {
    const m = line.match(/^model (\w+) \{/)
    if (m) { model = m[1]; continue }
    const f = line.match(/^\s+(\w+)\s+String\??.*@db\.VarChar\((\d+)\)/)
    if (model && f) sizes[`${model}.${f[1]}`] = Number(f[2])
  }
  for (const [column, limit] of Object.entries(COLUMNS)) assert.equal(sizes[column], limit, column)
  // Officers' full names (first + middle + last + suffix) can pass 255, so the
  // signatory columns filled from them hold any length.
  for (const column of ['disbursedBy', 'approvedBy']) assert.match(schema, new RegExp(`\\n\\s+${column}\\s+String @db\\.Text`))
})

test('names: up to 255 letters', () => {
  assert.equal(validators.isValidName(letters(255)), true)
  assert.equal(validators.isValidName(letters(256)), false)
})

test('email: up to 254 characters', () => {
  const at254 = `${'a'.repeat(240)}@cvsu.edu.ph`.padStart(254, 'b')
  assert.equal(at254.length, 254)
  assert.equal(validators.isValidEmail(at254), true)
  assert.equal(validators.isCvsuEmail(at254), true)
  assert.equal(validators.isValidEmail(`b${at254}`), false)
  assert.equal(validators.isCvsuEmail(`b${at254}`), false)
})

test('password: 8 to 72 characters (bcrypt reads only 72)', () => {
  const valid = (n) => `Aa1!${'x'.repeat(n - 4)}`
  assert.equal(validators.isValidPassword(valid(8)), true)
  assert.equal(validators.isValidPassword(valid(72)), true)
  assert.equal(validators.isValidPassword(valid(73)), false)
})

test('student number: at most 20 characters, on every form', () => {
  assert.equal('2026-100-12345678901'.length, 20)
  assert.equal(validators.studentNumberError('2026-100-12345678901'), null)
  assert.notEqual(validators.studentNumberError('2026-100-123456789012'), null) // 21
})

test('suffix: only the dropdown values', () => {
  assert.deepEqual(validators.VALID_SUFFIXES, ['Jr.', 'Sr.', 'II', 'III', 'IV'])
})

test('Members List upload: last names up to 255 characters, like registration', () => {
  const { entries, invalid } = validateMembersListRows([
    { row: 2, studentNumber: '2026-100-1', lastName: letters(255) },
    { row: 3, studentNumber: '2026-100-2', lastName: letters(256) },
  ])
  assert.deepEqual([...entries.keys()], ['2026-100-1'])
  assert.deepEqual(invalid.map((r) => r.row), [3])
})

test('notification titles longer than 255 are shortened with "…"', () => {
  assert.equal(fitTitle('Reminder: IT Week is tomorrow'), 'Reminder: IT Week is tomorrow')
  const long = fitTitle(`Reminder: ${letters(300)} is tomorrow`)
  assert.equal(long.length, 255)
  assert.ok(long.endsWith('…'))
})

test('contact form: 255 for name, organization and subject; 1000 for the message', async () => {
  const body = (over) => ({ name: 'Rosa Garcia', email: 'rosa@gmail.com', subject: 'Membership', message: 'I would like to join LITL.', ...over })
  assert.equal((await call(contact.submitContactForm, { body: body({ name: letters(255), organization: letters(255), subject: letters(255), message: letters(1000) }) })).status, 200)
  for (const over of [{ name: letters(256) }, { organization: letters(256) }, { subject: letters(256) }, { message: letters(1001) }, { email: `${'a'.repeat(250)}@gmail.com` }]) {
    assert.equal((await call(contact.submitContactForm, { body: body(over) })).status, 400, Object.keys(over)[0])
  }
})

test('login: an identifier longer than any email is refused without a lookup', async () => {
  lookups = 0
  const res = await call(auth.login, { body: { identifier: 'a'.repeat(300), password: 'whatever' } })
  assert.equal(res.status, 401)
  assert.equal(lookups, 0)
})

test('certificate check: input longer than any certificate ID is refused without a lookup', async () => {
  lookups = 0
  const res = await call(certification.verifyCertificate, { params: { publicId: 'a'.repeat(65) } })
  assert.equal(res.body.status, 'INVALID')
  assert.equal(lookups, 0)
})

// ── Search engines ────────────────────────────────────────────────────────────
test('pages opened from one-time links are kept out of search results', () => {
  const robots = fs.readFileSync(path.join(backend, '..', 'frontend', 'public', 'robots.txt'), 'utf8')
  const disallowed = robots.split(/\r?\n/).filter((l) => l.startsWith('Disallow:')).map((l) => l.slice(9).trim())
  for (const page of ['/otp', '/reset-password', '/adviser-invite', '/set-up-account']) {
    assert.ok(disallowed.includes(page), page)
  }
})
