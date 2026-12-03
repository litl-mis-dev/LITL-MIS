// Adviser / Department Chair invitations: President-only management, seat
// limits (2 Advisers + 1 Department Chair), one-time 48-hour links, accept,
// resend, revoke, deactivate (sessions end, history kept), reactivate and
// title change. Also members the President or VP add without registering:
// approved at once, no password until they open their 7-day setup link.
// Runs against an in-memory fake Prisma — no database, email or network.
// Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')

process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-123'
process.env.FRONTEND_URL = 'https://litltrece.me'
process.env.RESET_TOKEN_SECRET = 'test-reset-secret-that-is-long-enough-1'
process.env.QR_SIGNING_SECRET = 'test-qr-secret-that-is-long-enough-12345'
const backend = path.resolve(__dirname, '..')
const stub = (rel, exports) => { require.cache[require.resolve(path.join(backend, rel))] = { exports } }

// ── Fake database ────────────────────────────────────────────────────────────
let db
let nextId
const reset = () => { db = { users: [], members: [], invites: [], pushSubs: [], pending: [], membersList: [], payments: [] }; nextId = 1 }

const cond = (value, c) => {
  if (c === null) return value === null || value === undefined
  if (c && typeof c === 'object' && !(c instanceof Date)) {
    if ('gt' in c) return value > c.gt
    if ('not' in c) return value !== c.not
    if ('in' in c) return c.in.includes(value)
    if ('notIn' in c) return !c.notIn.includes(value)
  }
  return value === c
}
const matches = (row, where = {}) => Object.entries(where).every(([k, c]) => (k === 'OR' ? c.some((w) => matches(row, w)) : cond(row[k], c)))
const applyData = (row, data) => {
  for (const [k, v] of Object.entries(data)) row[k] = v && typeof v === 'object' && 'increment' in v ? row[k] + v.increment : v
  return row
}
const withMember = (u) => u && { ...u, member: db.members.find((m) => m.userId === u.id) ?? null }
const P2002 = () => Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })

let lockCalls = 0
const fakePrisma = {
  user: {
    count: async ({ where }) => db.users.filter((u) => matches(u, where)).length,
    findUnique: async ({ where }) => withMember(db.users.find((u) => matches(u, where))) ?? null,
    findMany: async ({ where }) => db.users.filter((u) => matches(u, where)).map(withMember),
    create: async ({ data }) => {
      const { member, ...rest } = data
      if (db.users.some((u) => u.email === rest.email)) throw P2002()
      const user = { id: nextId++, tokenVersion: 0, failedLoginAttempts: 0, lockedUntil: null, studentNumber: null, adviserTitle: null, createdAt: new Date(), updatedAt: new Date(), ...rest }
      db.users.push(user)
      if (member?.create) db.members.push({ id: nextId++, userId: user.id, yearLevel: null, section: null, status: 'ACTIVE', ...member.create })
      return withMember(user)
    },
    update: async ({ where, data }) => applyData(db.users.find((x) => x.id === where.id), data),
    findFirst: async ({ where }) => db.users.find((u) => matches(u, where)) ?? null,
    updateMany: async ({ where, data }) => {
      const rows = db.users.filter((u) => matches(u, where))
      rows.forEach((u) => applyData(u, data))
      return { count: rows.length }
    },
    delete: async ({ where }) => { db.users = db.users.filter((u) => u.id !== where.id) },
  },
  member: {
    findUnique: async ({ where }) => {
      const m = db.members.find((x) => x.id === where.id)
      return m ? { ...m, user: { ...db.users.find((u) => u.id === m.userId) } } : null
    },
    update: async ({ where, data }) => Object.assign(db.members.find((m) => m.id === where.id), data),
    delete: async ({ where }) => { db.members = db.members.filter((m) => m.id !== where.id) },
  },
  pendingRegistration: {
    findFirst: async ({ where }) => db.pending.find((p) => matches(p, where)) ?? null,
    findUnique: async ({ where }) => db.pending.find((p) => matches(p, where)) ?? null,
  },
  membersListEntry: {
    findUnique: async ({ where }) => db.membersList.find((e) => e.studentNumber === where.studentNumber) ?? null,
    upsert: async ({ where, create, update }) => {
      const row = db.membersList.find((e) => e.studentNumber === where.studentNumber)
      return row ? Object.assign(row, update) : (db.membersList.push({ ...create }), create)
    },
  },
  payment: { count: async ({ where }) => db.payments.filter((p) => matches(p, where)).length },
  membershipCertificate: { count: async () => 0 },
  officerAssignment: { count: async () => 0 },
  notification: { deleteMany: async () => ({ count: 0 }) },
  otp: { deleteMany: async () => ({ count: 0 }) },
  pendingEmailChange: { deleteMany: async () => ({ count: 0 }) },
  adviserInvite: {
    count: async ({ where }) => db.invites.filter((i) => matches(i, where)).length,
    findFirst: async ({ where }) => db.invites.find((i) => matches(i, where)) ?? null,
    findUnique: async ({ where }) => db.invites.find((i) => matches(i, where)) ?? null,
    findMany: async ({ where }) => db.invites.filter((i) => matches(i, where)),
    create: async ({ data }) => {
      const row = { id: nextId++, suffix: null, acceptedAt: null, acceptedUserId: null, revokedAt: null, createdAt: new Date(), ...data }
      db.invites.push(row)
      return row
    },
    update: async ({ where, data }) => Object.assign(db.invites.find((i) => i.id === where.id), data),
  },
  pushSubscription: { deleteMany: async ({ where }) => { db.pushSubs = db.pushSubs.filter((s) => s.userId !== where.userId) } },
  $queryRaw: async () => { lockCalls++; return [{ got: 1 }] },
  $transaction: async (arg) => {
    if (Array.isArray(arg)) return Promise.all(arg)
    const snapshot = JSON.stringify(db)
    try { return await arg(fakePrisma) } catch (err) {
      db = JSON.parse(snapshot, (k, v) => (/At$/.test(k) && v ? new Date(v) : v))
      throw err
    }
  },
}

const sentEmails = []
let failEmail = false
const audit = []
const disconnected = []
stub('src/lib/prisma', fakePrisma)
stub('src/utils/auditLog', { writeAuditLog: async (e) => { audit.push(e) } })
stub('src/utils/email', {
  sendAdviserInviteEmail: async (m) => { if (failEmail) throw new Error('SMTP down'); sentEmails.push(m) },
  sendMemberSetupEmail: async (m) => { if (failEmail) throw new Error('SMTP down'); sentEmails.push({ ...m, setup: true }) },
  sendEmailChangedByOfficerEmail: async (to) => { sentEmails.push({ changedNotice: to }) },
  sendOtpEmail: async () => { sentEmails.push({ otp: true }) },
  sendRegistrationStatusEmail: async () => {}, sendPaymentReminderEmail: async () => {}, sendContactFormEmail: async () => {},
})
stub('src/realtime/socket', new Proxy({}, { get: (_, name) => (name === 'disconnectUser' ? (id) => disconnected.push(id) : () => {}) }))
stub('src/services/notification.service', new Proxy({}, { get: () => async () => {} }))

const ctrl = require(path.join(backend, 'src/controllers/adviser.controller'))
const auth = require(path.join(backend, 'src/controllers/auth.controller'))
const officer = require(path.join(backend, 'src/controllers/officer.controller'))
const { hashSetupToken } = require(path.join(backend, 'src/services/memberApproval.service'))
const { signResetToken } = require(path.join(backend, 'src/utils/jwt'))
const authMiddleware = require(path.join(backend, 'src/middleware/auth.middleware'))
const roleGuard = require(path.join(backend, 'src/middleware/role.middleware'))
const roles = require(path.join(backend, 'src/utils/roles'))

const call = async (fn, req) => {
  const out = { status: 200, body: undefined }
  const res = {
    status(s) { out.status = s; return this },
    json(b) { out.body = b; return this },
    cookie() { return this }, clearCookie() { return this }, set() { return this },
  }
  await fn({ body: {}, params: {}, query: {}, cookies: {}, headers: {}, ip: '10.0.0.1', ...req }, res)
  return out
}
const runMiddleware = async (mw, req) => {
  let passed = false
  const out = await call((rq, rs) => mw(rq, rs, () => { passed = true }), req)
  return { passed, status: out.status }
}

let president
const asPresident = () => ({ user: { id: president.id, role: 'PRESIDENT_ADMIN' } })
const tokenFrom = (email) => new URL(email.link).hash.replace('#token=', '')
const invite = async (overrides = {}) => {
  const n = nextId
  const r = await call(ctrl.createInvite, { ...asPresident(), body: { firstName: 'Maria', lastName: 'Santos', email: `adviser${n}@cvsu.edu.ph`, title: 'ADVISER', ...overrides } })
  return { ...r, token: r.status === 201 ? tokenFrom(sentEmails.at(-1)) : null }
}
const accept = (token, overrides = {}) => call(ctrl.acceptInvite, {
  body: { token, firstName: 'Maria', lastName: 'Santos', sex: 'FEMALE', password: 'Strong#Pass1', confirmPassword: 'Strong#Pass1', ...overrides },
})
const adviserUsers = () => db.users.filter((u) => u.role === 'ADVISER_DEPT_CHAIR')
// A refused request rolls the fake DB back to fresh row objects — always re-read.
const userById = (id) => db.users.find((u) => u.id === id)

test.beforeEach(() => {
  reset()
  sentEmails.length = 0
  audit.length = 0
  disconnected.length = 0
  failEmail = false
  president = { id: nextId++, email: 'president@cvsu.edu.ph', role: 'PRESIDENT_ADMIN', status: 'APPROVED', tokenVersion: 0, adviserTitle: null }
  db.users.push(president)
})

// ── Inviting ─────────────────────────────────────────────────────────────────
test('President invite: emails a one-time link (token in #fragment), stores only its hash, expires in 48 h', async () => {
  const r = await invite({ title: 'DEPT_CHAIR' })
  assert.equal(r.status, 201)
  const mail = sentEmails[0]
  assert.match(mail.link, /^https:\/\/litltrece\.me\/adviser-invite#token=[A-Za-z0-9_-]{40,}$/)
  assert.equal(mail.titleLabel, 'Department Chair')
  const row = db.invites[0]
  assert.equal(row.tokenHash, ctrl.hashToken(r.token))
  assert.ok(!JSON.stringify(row).includes(r.token), 'the raw token is never stored')
  const hours = (row.expiresAt - Date.now()) / 3600000
  assert.ok(hours > 47.9 && hours <= 48)
  assert.equal(audit.at(-1).action, 'ADVISER_INVITED')
})

test('seat limits: 2 Advisers and 1 Department Chair, counting pending invites', async () => {
  assert.equal((await invite()).status, 201)
  assert.equal((await invite()).status, 201)
  const third = await invite()
  assert.equal(third.status, 409)
  assert.match(third.body.message, /Adviser seats are taken \(2\/2\)/)
  assert.equal((await invite({ title: 'DEPT_CHAIR' })).status, 201)
  assert.equal((await invite({ title: 'DEPT_CHAIR' })).status, 409)
  assert.ok(lockCalls > 0, 'seat checks run under the database lock')
})

test('no duplicate invites and no invites to existing accounts', async () => {
  await invite({ email: 'dup@cvsu.edu.ph' })
  assert.equal((await invite({ email: 'dup@cvsu.edu.ph' })).status, 409)
  assert.equal((await invite({ email: 'president@cvsu.edu.ph' })).status, 409)
})

test('invalid invite input is rejected', async () => {
  for (const body of [{ firstName: '' }, { lastName: 'X1' }, { email: 'not-an-email' }, { title: 'PRESIDENT_ADMIN' }, { suffix: '<b>' }, { firstName: ['Maria'] }]) {
    assert.equal((await invite(body)).status, 400, JSON.stringify(body))
  }
  assert.equal(db.invites.length, 0)
})

test('if the invitation email fails, the invite is revoked so its seat is freed', async () => {
  failEmail = true
  const r = await invite()
  assert.equal(r.status, 502)
  assert.ok(db.invites[0].revokedAt)
  failEmail = false
  assert.equal((await invite()).status, 201)
  assert.equal((await invite()).status, 201)
})

// ── The invited person ───────────────────────────────────────────────────────
test('lookup prefills the accept page; bad, expired or revoked links are refused', async () => {
  const { token } = await invite()
  const ok = await call(ctrl.lookupInvite, { body: { token } })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.invite.titleLabel, 'Adviser')
  assert.equal((await call(ctrl.lookupInvite, { body: { token: 'x'.repeat(43) } })).status, 410)
  assert.equal((await call(ctrl.lookupInvite, { body: { token: ['a'] } })).status, 400)
  db.invites[0].expiresAt = new Date(Date.now() - 1000)
  assert.equal((await call(ctrl.lookupInvite, { body: { token } })).status, 410)
})

test('accepting creates an approved adviser with only the needed data, and the link works once', async () => {
  const { token } = await invite({ title: 'DEPT_CHAIR', email: 'Chair@CvSU.edu.ph' })
  const r = await accept(token, { suffix: 'Jr.' })
  assert.equal(r.status, 201)
  const user = adviserUsers()[0]
  assert.equal(user.email, 'chair@cvsu.edu.ph')
  assert.equal(user.status, 'APPROVED')
  assert.equal(user.adviserTitle, 'DEPT_CHAIR')
  assert.equal(user.studentNumber, null)
  assert.equal(user.emailType, 'CVSU')
  assert.ok(await bcrypt.compare('Strong#Pass1', user.password))
  const member = db.members.find((m) => m.userId === user.id)
  assert.deepEqual([member.firstName, member.lastName, member.suffix, member.sex, member.yearLevel, member.section], ['Maria', 'Santos', 'Jr.', 'FEMALE', null, null])
  assert.ok(db.invites[0].acceptedAt)
  assert.equal(audit.at(-1).action, 'ADVISER_JOINED')
  assert.equal((await accept(token)).status, 410, 'second use of the same link fails')
})

test('accept validates every field and never crashes on wrong types', async () => {
  const { token } = await invite()
  for (const bad of [{ password: 'weak' }, { confirmPassword: 'Other#Pass1' }, { sex: 'OTHER' }, { firstName: 42 }, { lastName: '' }, { password: ['x'] }]) {
    const r = await accept(token, bad)
    assert.equal(r.status, 400, JSON.stringify(bad))
  }
  assert.equal(adviserUsers().length, 0)
})

test('accept is refused when active advisers already fill the title', async () => {
  const { token } = await invite()
  db.users.push({ id: nextId++, email: 'a1@x.ph', role: 'ADVISER_DEPT_CHAIR', status: 'APPROVED', adviserTitle: 'ADVISER' },
                { id: nextId++, email: 'a2@x.ph', role: 'ADVISER_DEPT_CHAIR', status: 'APPROVED', adviserTitle: 'ADVISER' })
  assert.equal((await accept(token)).status, 409)
  assert.equal(adviserUsers().length, 2)
})

test('resend issues a new link and kills the old one; revoke kills the link and frees the seat', async () => {
  const first = await invite()
  const resent = await call(ctrl.resendInvite, { ...asPresident(), params: { id: String(db.invites[0].id) } })
  assert.equal(resent.status, 200)
  const newToken = tokenFrom(sentEmails.at(-1))
  assert.notEqual(newToken, first.token)
  assert.equal((await call(ctrl.lookupInvite, { body: { token: first.token } })).status, 410)
  assert.equal((await call(ctrl.lookupInvite, { body: { token: newToken } })).status, 200)

  await invite()
  assert.equal((await invite()).status, 409)
  const revoked = await call(ctrl.revokeInvite, { ...asPresident(), params: { id: String(db.invites[0].id) } })
  assert.equal(revoked.status, 200)
  assert.equal((await call(ctrl.lookupInvite, { body: { token: newToken } })).status, 410)
  assert.equal((await invite()).status, 201, 'the revoked seat is free again')
})

test('an expired invite releases its seat; resending it needs a free seat again', async () => {
  await invite()
  await invite()
  db.invites[0].expiresAt = new Date(Date.now() - 1000)
  assert.equal((await invite()).status, 201, 'expired invite no longer holds a seat')
  const r = await call(ctrl.resendInvite, { ...asPresident(), params: { id: String(db.invites[0].id) } })
  assert.equal(r.status, 409)
})

// ── Managing advisers ────────────────────────────────────────────────────────
const joinedAdviser = async (title = 'ADVISER') => {
  const { token } = await invite({ title })
  await accept(token)
  return adviserUsers().at(-1)
}

test('deactivate blocks login, ends sessions and push, frees the seat, keeps the account', async () => {
  const adviser = await joinedAdviser()
  adviser.password = await bcrypt.hash('Strong#Pass1', 4)
  db.pushSubs.push({ userId: adviser.id, endpoint: 'https://fcm.googleapis.com/x' })
  const oldCookie = jwt.sign({ id: adviser.id, role: adviser.role, tokenVersion: adviser.tokenVersion }, process.env.JWT_SECRET)

  const r = await call(ctrl.deactivateAdviser, { ...asPresident(), params: { userId: String(adviser.id) } })
  assert.equal(r.status, 200)
  assert.equal(adviser.status, 'DEACTIVATED')
  assert.equal(adviser.tokenVersion, 1)
  assert.deepEqual(disconnected, [adviser.id])
  assert.equal(db.pushSubs.length, 0)
  assert.ok(db.users.includes(adviser), 'account and history are kept')

  const session = await runMiddleware(authMiddleware, { cookies: { 'LITL-MIS': oldCookie } })
  assert.equal(session.passed, false)
  assert.equal(session.status, 401)
  const login = await call(auth.login, { body: { identifier: adviser.email, password: 'Strong#Pass1' } })
  assert.equal(login.status, 403)
  assert.match(login.body.message, /deactivated/)

  assert.equal((await invite()).status, 201)
  assert.equal((await invite()).status, 201, 'both Adviser seats are free again')
})

test('a deactivated account gets no password-reset codes', async () => {
  const adviser = await joinedAdviser()
  await call(ctrl.deactivateAdviser, { ...asPresident(), params: { userId: String(adviser.id) } })
  sentEmails.length = 0
  db.otps = []
  const r = await call(auth.forgotPassword, { body: { email: adviser.email } })
  assert.equal(r.status, 200)
  assert.equal(sentEmails.length, 0)
})

test('reactivate only into a free seat', async () => {
  const adviser = await joinedAdviser()
  await call(ctrl.deactivateAdviser, { ...asPresident(), params: { userId: String(adviser.id) } })
  await invite()
  await invite()
  const blocked = await call(ctrl.reactivateAdviser, { ...asPresident(), params: { userId: String(adviser.id) } })
  assert.equal(blocked.status, 409)
  await call(ctrl.revokeInvite, { ...asPresident(), params: { id: String(db.invites.at(-1).id) } })
  const ok = await call(ctrl.reactivateAdviser, { ...asPresident(), params: { userId: String(adviser.id) } })
  assert.equal(ok.status, 200)
  assert.equal(userById(adviser.id).status, 'APPROVED')
})

test('title change only into a free seat', async () => {
  const chair = await joinedAdviser('DEPT_CHAIR')
  const adviser = await joinedAdviser('ADVISER')
  const full = await call(ctrl.changeAdviserTitle, { ...asPresident(), params: { userId: String(adviser.id) }, body: { title: 'DEPT_CHAIR' } })
  assert.equal(full.status, 409)
  const same = await call(ctrl.changeAdviserTitle, { ...asPresident(), params: { userId: String(chair.id) }, body: { title: 'DEPT_CHAIR' } })
  assert.equal(same.status, 400)
  const ok = await call(ctrl.changeAdviserTitle, { ...asPresident(), params: { userId: String(chair.id) }, body: { title: 'ADVISER' } })
  assert.equal(ok.status, 200)
  assert.equal(userById(chair.id).adviserTitle, 'ADVISER')
  assert.equal((await call(ctrl.changeAdviserTitle, { ...asPresident(), params: { userId: String(chair.id) }, body: { title: 'NOPE' } })).status, 400)
})

test('management actions refuse non-advisers', async () => {
  const r = await call(ctrl.deactivateAdviser, { ...asPresident(), params: { userId: String(president.id) } })
  assert.equal(r.status, 404)
  assert.equal(president.status, 'APPROVED')
})

test('the overview reports seats, active, open invites and past advisers', async () => {
  const adviser = await joinedAdviser()
  await invite({ title: 'DEPT_CHAIR' })
  const past = await joinedAdviser()
  await call(ctrl.deactivateAdviser, { ...asPresident(), params: { userId: String(past.id) } })
  const r = await call(ctrl.listAdvisers, asPresident())
  assert.deepEqual(r.body.seats.ADVISER, { label: 'Adviser', limit: 2, used: 1 })
  assert.deepEqual(r.body.seats.DEPT_CHAIR, { label: 'Department Chair', limit: 1, used: 1 })
  assert.deepEqual(r.body.active.map((a) => a.userId), [adviser.id])
  assert.equal(r.body.invites.length, 1)
  assert.deepEqual(r.body.past.map((a) => a.userId), [past.id])
})

// ── Who may do what ─────────────────────────────────────────────────────────
test('only the President may manage advisers; the invite link endpoints are public', async () => {
  const guard = roleGuard(['PRESIDENT_ADMIN'])
  for (const role of ['VICE_PRESIDENT_ADMIN', 'SECRETARY', 'ADVISER_DEPT_CHAIR', 'DEVELOPER', 'MEMBER']) {
    assert.equal((await runMiddleware(guard, { user: { id: 1, role } })).passed, false, role)
  }
  assert.equal((await runMiddleware(guard, { user: { id: 1, role: 'PRESIDENT_ADMIN' } })).passed, true)

  const router = require(path.join(backend, 'src/routes/adviser.routes'))
  const guardIndex = router.stack.findIndex((l) => !l.route && l.handle.name === 'authMiddleware')
  const indexOf = (p) => router.stack.findIndex((l) => l.route?.path === p)
  assert.ok(indexOf('/invites/lookup') < guardIndex && indexOf('/invites/accept') < guardIndex, 'public link routes come first')
  for (const p of ['/', '/invites', '/invites/:id/resend', '/invites/:id/revoke', '/:userId/deactivate', '/:userId/reactivate', '/:userId/title']) {
    assert.ok(indexOf(p) > guardIndex, `${p} is behind the President guard`)
  }
})

test('both titles share one role, outside every member list; labels differ', () => {
  assert.ok(roles.MEMBERSHIP_USER_FILTER.role.notIn.includes('ADVISER_DEPT_CHAIR'))
  assert.ok(!roles.ASSIGNABLE_OFFICER_ROLES.includes('ADVISER_DEPT_CHAIR'), 'cannot be assigned through Manage Roles')
  assert.equal(roles.positionLabel({ role: 'ADVISER_DEPT_CHAIR', adviserTitle: 'ADVISER' }), 'Adviser')
  assert.equal(roles.positionLabel({ role: 'ADVISER_DEPT_CHAIR', adviserTitle: 'DEPT_CHAIR' }), 'Department Chair')
  assert.equal(roles.positionLabel({ role: 'SEN_FINANCE' }), 'Senator for Finance')
})

// ── Members added by the President or VP ─────────────────────────────────────
// A student who hasn't registered: approved at once with no password, on the
// Members List, and emailed a 7-day link to set the password.
const newStudent = (fields = {}) => ({
  firstName: 'Rosa', middleName: '', lastName: 'Garcia', suffix: '', sex: 'FEMALE', yearLevel: '1st Year',
  section: '3', email: 'rosa.garcia@cvsu.edu.ph', studentNumber: '2026-100-1234', ...fields,
})
const addStudent = async (fields = {}, actor = asPresident()) => {
  const r = await call(officer.addMember, { ...actor, body: newStudent(fields) })
  const mail = sentEmails.filter((m) => m.setup).at(-1)
  return { ...r, token: r.status === 201 && mail ? tokenFrom(mail) : null }
}
const userByEmail = (email) => db.users.find((u) => u.email === email)

test('adding a member: approved at once with no password, on the Members List, setup link emailed', async () => {
  const r = await addStudent()
  assert.equal(r.status, 201)
  assert.equal(r.body.emailSent, true)
  const user = userByEmail('rosa.garcia@cvsu.edu.ph')
  assert.equal(user.status, 'APPROVED')
  assert.equal(user.role, 'MEMBER')
  assert.equal(user.password, null)
  assert.equal(user.addedById, president.id)
  assert.equal(db.members.find((m) => m.userId === user.id).firstName, 'Rosa')
  assert.deepEqual(db.membersList.map((e) => [e.studentNumber, e.lastName]), [['2026-100-1234', 'Garcia']])

  const mail = sentEmails.at(-1)
  assert.match(mail.link, /^https:\/\/litltrece\.me\/set-up-account#token=[A-Za-z0-9_-]{40,}$/)
  assert.equal(user.claimTokenHash, hashSetupToken(r.token))
  assert.ok(!JSON.stringify(user).includes(r.token), 'the raw token is never stored')
  const days = (user.claimExpiresAt - Date.now()) / 86400000
  assert.ok(days > 6.99 && days <= 7)
  assert.equal(audit.find((a) => a.action === 'MEMBER_ADDED').targetUserId, user.id)
})

test('adding a member refuses bad details, a taken email or student number, and someone registering now', async () => {
  const bad = await addStudent({ firstName: 'R', sex: 'OTHER', email: 'nope' })
  assert.equal(bad.status, 400)
  assert.deepEqual(Object.keys(bad.body.errors).sort(), ['email', 'firstName', 'sex'])

  assert.equal((await addStudent()).status, 201)
  assert.match((await addStudent({ studentNumber: '2026-100-9999' })).body.message, /already uses that email/)
  assert.match((await addStudent({ email: 'other@cvsu.edu.ph' })).body.message, /already uses that student number/)

  db.pending.push({ id: 1, email: 'mid@cvsu.edu.ph', studentNumber: '2026-100-5555' })
  const registering = await addStudent({ email: 'mid@cvsu.edu.ph', studentNumber: '2026-100-5555' })
  assert.equal(registering.status, 409)
  assert.match(registering.body.message, /registering right now/)
})

test('if the setup email fails, the member is still added and Resend link tries again', async () => {
  failEmail = true
  const r = await addStudent()
  assert.equal(r.status, 201)
  assert.equal(r.body.emailSent, false)
  assert.match(r.body.message, /Resend link/)
  failEmail = false
  const member = db.members.find((m) => m.userId === userByEmail('rosa.garcia@cvsu.edu.ph').id)
  const resent = await call(officer.resendMemberSetupLink, { ...asPresident(), params: { id: String(member.id) } })
  assert.equal(resent.status, 200)
  assert.equal(sentEmails.filter((m) => m.setup).length, 1)
})

test('before setting it up: no sign-in, registration points to the link, no event check-in', async () => {
  await addStudent()
  const login = await call(auth.login, { body: { identifier: '2026-100-1234', password: 'Strong#Pass1' } })
  assert.equal(login.status, 403)
  assert.match(login.body.message, /An officer added your account/)

  const register = await call(auth.register, {
    body: { ...newStudent(), password: 'Strong#Pass1', confirmPassword: 'Strong#Pass1' },
  })
  assert.equal(register.status, 400)
  assert.match(register.body.message, /An officer added your account/)
  assert.equal(db.users.filter((u) => u.studentNumber === '2026-100-1234').length, 1, 'registering never takes over the account')
})

test('the setup link sets the password once; lookup shows the details; bad or expired links fail', async () => {
  const { token } = await addStudent()
  const lookup = await call(auth.lookupAccountSetup, { body: { token } })
  assert.equal(lookup.status, 200)
  assert.equal(lookup.body.account.name, 'Rosa Garcia')
  assert.equal(lookup.body.account.studentNumber, '2026-100-1234')

  assert.equal((await call(auth.lookupAccountSetup, { body: { token: 'x'.repeat(43) } })).status, 410)
  assert.equal((await call(auth.completeAccountSetup, { body: { token, password: 'weak', confirmPassword: 'weak', consent: true } })).status, 400)
  assert.equal((await call(auth.completeAccountSetup, { body: { token, password: 'Strong#Pass1', confirmPassword: 'Strong#Pass2', consent: true } })).status, 400)
  for (const consent of [undefined, false, 'true']) {
    const refused = await call(auth.completeAccountSetup, { body: { token, password: 'Strong#Pass1', confirmPassword: 'Strong#Pass1', consent } })
    assert.equal(refused.status, 400, `consent ${consent} is refused`)
    assert.match(refused.body.message, /Terms and Conditions and Privacy Notice/)
  }
  assert.equal(userByEmail('rosa.garcia@cvsu.edu.ph').password, null, 'no password is set without consent')

  const done = await call(auth.completeAccountSetup, { body: { token, password: 'Strong#Pass1', confirmPassword: 'Strong#Pass1', consent: true } })
  assert.equal(done.status, 200)
  const user = userByEmail('rosa.garcia@cvsu.edu.ph')
  assert.ok(await bcrypt.compare('Strong#Pass1', user.password))
  assert.ok(user.claimedAt instanceof Date)
  assert.equal(user.claimTokenHash, null)
  assert.equal(audit.at(-1).action, 'MEMBER_ACCOUNT_CLAIMED')
  assert.equal((await call(auth.completeAccountSetup, { body: { token, password: 'Other#Pass1', confirmPassword: 'Other#Pass1', consent: true } })).status, 410, 'the link works once')
  assert.equal((await call(auth.login, { body: { identifier: '2026-100-1234', password: 'Strong#Pass1' } })).status, 200)

  const second = await addStudent({ email: 'late@cvsu.edu.ph', studentNumber: '2026-100-7777' })
  userByEmail('late@cvsu.edu.ph').claimExpiresAt = new Date(Date.now() - 1000)
  assert.equal((await call(auth.lookupAccountSetup, { body: { token: second.token } })).status, 410, 'an expired link fails')
})

test('resend gives a new link and the old one stops working; forgot password also sets the account up', async () => {
  const first = await addStudent()
  const member = db.members.find((m) => m.userId === userByEmail('rosa.garcia@cvsu.edu.ph').id)
  assert.equal((await call(officer.resendMemberSetupLink, { ...asPresident(), params: { id: String(member.id) } })).status, 200)
  const newToken = tokenFrom(sentEmails.at(-1))
  assert.notEqual(newToken, first.token)
  assert.equal((await call(auth.lookupAccountSetup, { body: { token: first.token } })).status, 410)
  assert.equal((await call(auth.lookupAccountSetup, { body: { token: newToken } })).status, 200)
  assert.equal(audit.at(-1).action, 'MEMBER_SETUP_LINK_SENT')

  const user = userByEmail('rosa.garcia@cvsu.edu.ph')
  const reset = await call(auth.resetPassword, {
    body: { resetToken: signResetToken(user.id, user.tokenVersion), newPassword: 'Strong#Pass1', confirmNewPassword: 'Strong#Pass1' },
  })
  assert.equal(reset.status, 200)
  const after = userByEmail('rosa.garcia@cvsu.edu.ph')
  assert.ok(after.claimedAt instanceof Date)
  assert.equal(after.claimTokenHash, null)
  assert.equal((await call(auth.lookupAccountSetup, { body: { token: newToken } })).status, 410)
  assert.ok(audit.some((a) => a.action === 'MEMBER_ACCOUNT_CLAIMED'))
  assert.equal((await call(officer.resendMemberSetupLink, { ...asPresident(), params: { id: String(member.id) } })).status, 404, 'nothing to resend once set up')
})

test('correcting the email of an unclaimed member sends a fresh link to the new address', async () => {
  const first = await addStudent()
  const member = db.members.find((m) => m.userId === userByEmail('rosa.garcia@cvsu.edu.ph').id)
  sentEmails.length = 0
  const r = await call(officer.updateMemberInfo, {
    ...asPresident(), params: { id: String(member.id) }, body: newStudent({ email: 'rosa.g@cvsu.edu.ph' }),
  })
  assert.equal(r.status, 200)
  // The new link is sent in the background, after the response.
  for (let i = 0; i < 40 && sentEmails.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(sentEmails.length, 1)
  assert.equal(sentEmails[0].toEmail, 'rosa.g@cvsu.edu.ph')
  assert.equal((await call(auth.lookupAccountSetup, { body: { token: first.token } })).status, 410, 'the old link stops working')
})

test('delete: only an unclaimed member with nothing recorded', async () => {
  await addStudent()
  const member = db.members.find((m) => m.userId === userByEmail('rosa.garcia@cvsu.edu.ph').id)
  db.payments.push({ id: 1, memberId: member.id })
  const blocked = await call(officer.deleteAddedMember, { ...asPresident(), params: { id: String(member.id) } })
  assert.equal(blocked.status, 409)
  assert.ok(userByEmail('rosa.garcia@cvsu.edu.ph'), 'kept while a payment is recorded')

  db.payments = []
  const deleted = await call(officer.deleteAddedMember, { ...asPresident(), params: { id: String(member.id) } })
  assert.equal(deleted.status, 200)
  assert.equal(userByEmail('rosa.garcia@cvsu.edu.ph'), undefined)
  assert.equal(db.members.some((m) => m.id === member.id), false)
  assert.equal(audit.at(-1).action, 'MEMBER_ADD_UNDONE')

  // A self-registered (or already set up) member can't be deleted this way.
  db.users.push({ id: 900, email: 'self@cvsu.edu.ph', studentNumber: '2026-100-0900', role: 'MEMBER', status: 'APPROVED', password: 'hash' })
  db.members.push({ id: 901, userId: 900, firstName: 'Self', lastName: 'Made' })
  assert.equal((await call(officer.deleteAddedMember, { ...asPresident(), params: { id: '901' } })).status, 400)
})

test('adding, resending, deleting and editing member details are President and VP only', () => {
  const router = require(path.join(backend, 'src/routes/officer.routes'))
  const guardsOf = (method, p) => {
    const layer = router.stack.find((l) => l.route?.path === p && l.route.methods[method])
    assert.ok(layer, `${method} ${p}`)
    return layer.route.stack.map((s) => s.handle)
  }
  for (const [method, p] of [['post', '/members'], ['post', '/members/:id/setup-link'], ['delete', '/members/:id'], ['put', '/members/:id/info']]) {
    const handles = guardsOf(method, p)
    const guard = handles.find((h) => h.name !== 'authMiddleware' && handles.indexOf(h) < handles.length - 1 && h.length === 3)
    for (const role of ['SEN_FINANCE', 'SECRETARY', 'YEAR_REP_1', 'MEMBER']) {
      let passed = false
      guard({ user: { role } }, { status() { return this }, json() { return this } }, () => { passed = true })
      assert.equal(passed, false, `${role} on ${method} ${p}`)
    }
    for (const role of roles.OFFICER_MANAGERS) {
      let passed = false
      guard({ user: { role } }, {}, () => { passed = true })
      assert.equal(passed, true, `${role} on ${method} ${p}`)
    }
  }
})

test('an officer role waits until the added member has set up their account', async () => {
  await addStudent()
  const member = db.members.find((m) => m.userId === userByEmail('rosa.garcia@cvsu.edu.ph').id)
  const r = await call(officer.assignOfficerRole, { ...asPresident(), body: { memberId: member.id, role: 'SECRETARY' } })
  assert.equal(r.status, 400)
  assert.match(r.body.message, /hasn't set up their account yet/)
  assert.equal(userByEmail('rosa.garcia@cvsu.edu.ph').role, 'MEMBER')
})

// Add Member follows Registration: the form's rules (frontend/src/utils/
// formInputs.js, used by both forms) and the server give the same message
// for the same input.
test('Add Member checks every field like Registration, with the same messages in the form and on the server', async () => {
  const { pathToFileURL } = require('node:url')
  const { memberDetailRules } = await import(pathToFileURL(path.join(backend, '..', 'frontend', 'src', 'utils', 'formInputs.js')).href)
  const cases = [
    { firstName: '' }, { firstName: 'R' }, { firstName: 'R0sa' }, { lastName: '' }, { lastName: 'G@rcia' },
    { middleName: 'X' }, { sex: '' }, { studentNumber: '' }, { studentNumber: '2026-100' }, { studentNumber: '19991234' },
    { yearLevel: '' }, { section: '' }, { section: '0' }, { section: '100' },
    { email: '' }, { email: 'rosa@gmail.com' }, { email: 'rosa@cvsu.edu.ph', hasCvsuEmail: false },
    { email: 'not-an-email', hasCvsuEmail: false }, { email: '', hasCvsuEmail: false },
  ]
  for (const over of cases) {
    const input = newStudent(over)
    const hasCvsuEmail = input.hasCvsuEmail !== false
    const field = Object.keys(over).find((k) => k !== 'hasCvsuEmail')
    const formMessage = field === 'email' ? memberDetailRules.email(input.email, hasCvsuEmail) : memberDetailRules[field](input[field])
    const r = await call(officer.addMember, { ...asPresident(), body: input })
    const serverMessage = r.status === 400 ? r.body.errors?.[field] ?? '' : ''
    assert.equal(serverMessage, formMessage, `${JSON.stringify(over)}: form "${formMessage}" vs server "${serverMessage}"`)
  }
})

test('Add Member requires a CvSU email unless the student has none, like Registration', async () => {
  const personal = await addStudent({ email: 'rosa.garcia@gmail.com' })
  assert.equal(personal.status, 400)
  assert.equal(personal.body.errors.email, 'Must be a valid @cvsu.edu.ph email.')
  const noCvsu = await addStudent({ email: 'rosa.garcia@gmail.com', hasCvsuEmail: false })
  assert.equal(noCvsu.status, 201)
  assert.equal(userByEmail('rosa.garcia@gmail.com').emailType, 'PERSONAL')
})
