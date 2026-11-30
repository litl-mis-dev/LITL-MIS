// Student numbers in both formats: YYYY-100-N / YYYY-200-N (required from
// 2022 on) and the older 8-11 digit number for students who entered in 2021
// or earlier. Checks the server rule, the registration page's copy of it,
// the Members List upload and login. Runs against a fake Prisma; no
// database, email or network. Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const test = require('node:test')

process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-123'
const backend = path.resolve(__dirname, '..')
const stub = (rel, exports) => { require.cache[require.resolve(path.join(backend, rel))] = { exports } }

const lookups = []
stub('src/lib/prisma', {
  user: { findUnique: async ({ where }) => { lookups.push(where); return null } },
})
stub('src/utils/auditLog', { writeAuditLog: async () => {} })
stub('src/utils/email', new Proxy({}, { get: () => async () => {} }))
stub('src/realtime/socket', new Proxy({}, { get: () => () => {} }))
stub('src/services/notification.service', new Proxy({}, { get: () => async () => {} }))

const { studentNumberError, isValidStudentNumber } = require(path.join(backend, 'src/utils/validators'))
const { validateMembersListRows } = require(path.join(backend, 'src/services/membersList.service'))
const auth = require(path.join(backend, 'src/controllers/auth.controller'))

const NEW_ONLY = 'From 2022 onward, use the format 2026-100-1234.'
const OLD_YEARS = 'Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.'
const OTHER = 'Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.'

// [number, expected error or null when valid]
const CASES = [
  // 2022 onward: the dashed format only.
  ['2023-100-123', null],
  ['2026-200-1234', null],
  ['2022-100-1', null],
  ['2023104636', NEW_ONLY],
  ['2022-300-12', NEW_ONLY],
  ['2023-100-', NEW_ONLY],
  // 2021 and earlier: either format.
  ['2020-100-123', null],
  ['2021-200-45', null],
  ['20211046', null],
  ['2021104636', null],
  // The examples shown in the messages and placeholders are valid themselves.
  ['2026-100-1234', null],
  ['202101234', null],
  ['20201046361', null],
  ['2000123456', null],
  ['2021104', OLD_YEARS],
  ['202110463612', OLD_YEARS],
  ['2020-300-12', OLD_YEARS],
  ['2021 104636', OLD_YEARS],
  // Anything else.
  ['1999104636', OTHER],
  ['21-104636', OTHER],
  ['abc', OTHER],
  ['', OTHER],
]

test('server rule: every example gives the expected answer', () => {
  for (const [value, expected] of CASES) {
    assert.equal(studentNumberError(value), expected, value)
    assert.equal(isValidStudentNumber(value), expected === null, value)
  }
  assert.equal(isValidStudentNumber(undefined), false)
  assert.equal(isValidStudentNumber(2021104636), false, 'numbers must arrive as text')
})

test('registration page rule matches the server rule', async () => {
  const page = await import(pathToFileURL(path.join(backend, '..', 'frontend', 'src', 'utils', 'studentNumber.js')).href)
  for (const [value, expected] of CASES) assert.equal(page.studentNumberError(value), expected, value)
})

test('Members List upload: both formats are accepted, with the reason for any rejected row', () => {
  const { entries, invalid } = validateMembersListRows([
    { row: 2, studentNumber: '2023-100-123', lastName: 'Reyes' },
    { row: 3, studentNumber: '2021104636', lastName: 'Cruz' },
    { row: 4, studentNumber: 20201046361, lastName: 'Lim' }, // a spreadsheet cell read as a number
    { row: 5, studentNumber: '2020-100-9', lastName: 'Tan' },
    { row: 6, studentNumber: '2023104636', lastName: 'Santos' },
  ])
  assert.deepEqual([...entries.keys()], ['2023-100-123', '2021104636', '20201046361', '2020-100-9'])
  assert.deepEqual(invalid.map((r) => [r.row, r.reason]), [[6, NEW_ONLY]])
})

const login = async (identifier) => {
  const out = {}
  const res = { status(s) { out.status = s; return this }, json(b) { out.body = b; return this }, cookie() { return this } }
  await auth.login({ body: { identifier, password: 'whatever' }, ip: '10.0.0.1', headers: {}, cookies: {} }, res)
  return out
}

test('login: anything without "@" is looked up as a student number, in either format', async () => {
  lookups.length = 0
  for (const id of ['2023-100-123', '2021104636', ' 2020-100-9 ']) await login(id)
  await login('Student@CvSU.edu.ph')
  assert.deepEqual(lookups, [
    { studentNumber: '2023-100-123' },
    { studentNumber: '2021104636' },
    { studentNumber: '2020-100-9' },
    { email: 'student@cvsu.edu.ph' },
  ])
  // Unknown accounts still get the usual answer.
  assert.equal((await login('2021104636')).status, 401)
})
