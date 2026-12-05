// Activity Logs: choosing several modules filters on the server, before
// paging, so every page holds up to 10 matching rows. Dates are Philippine
// days, and the PDF download uses the same filters and is always logged.
// Prisma is faked. Run with: npm test
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const test = require('node:test')

const backend = path.resolve(__dirname, '..')
const stub = (rel, exports) => { require.cache[require.resolve(path.join(backend, rel))] = { exports } }

let lastFindMany
let rows = []
let matching = 0
stub('src/lib/prisma.js', {
  auditLog: {
    findMany: (args) => { lastFindMany = args; return rows },
    count: () => matching,
  },
  user: {
    findMany: async () => [],
    findUnique: async () => ({ id: 1, role: 'SEN_AUDIT', adviserTitle: null, member: { firstName: 'Lea', lastName: 'Cruz' } }),
  },
  $transaction: async (queries) => Promise.all(queries),
})
const written = []
let failLogWrite = false
stub('src/utils/auditLog.js', { writeAuditLog: async (entry) => { if (failLogWrite) return undefined; written.push(entry); return { id: 99, ...entry } } })

const { listAuditLogs, exportAuditLogs, MAX_EXPORT_ROWS } = require(path.join(backend, 'src/controllers/auditLog.controller'))
const { AUDIT_ACTION_MODULE } = require(path.join(backend, 'src/utils/auditActions'))

const list = async (query) => {
  const res = { statusCode: 200 }
  res.status = (code) => { res.statusCode = code; return res }
  res.json = (body) => { res.body = body; return res }
  await listAuditLogs({ query, user: { id: 1 } }, res)
  return res
}
const actionsOf = (...modules) => Object.entries(AUDIT_ACTION_MODULE).filter(([, m]) => modules.includes(m)).map(([a]) => a).sort()

test('several modules are filtered on the server, before paging', async () => {
  await list({ module: 'Events,Financial', page: '2', limit: '10' })
  assert.deepEqual([...lastFindMany.where.action.in].sort(), actionsOf('Events', 'Financial'))
  assert.equal(lastFindMany.take, 10)
  assert.equal(lastFindMany.skip, 10)
})

test('one module still works as before', async () => {
  await list({ module: 'Events' })
  assert.deepEqual([...lastFindMany.where.action.in].sort(), actionsOf('Events'))
})

const download = async (query) => {
  const res = { statusCode: 200 }
  res.status = (code) => { res.statusCode = code; return res }
  res.json = (body) => { res.body = body; return res }
  await exportAuditLogs({ query, user: { id: 1, role: 'SEN_AUDIT' } }, res)
  return res
}
const entry = (id, action, createdAt) => ({ id, action, createdAt: new Date(createdAt), details: null, actor: null, targetUser: null })

test('date filters are whole days in Philippine time, whatever the server clock', async () => {
  rows = []; matching = 0
  await list({ dateFrom: '2026-12-01', dateTo: '2026-12-01' })
  assert.equal(lastFindMany.where.createdAt.gte.toISOString(), '2026-11-30T16:00:00.000Z')
  assert.equal(lastFindMany.where.createdAt.lte.toISOString(), '2026-12-01T15:59:59.999Z')
  assert.equal((await list({ dateFrom: '2026-02-30' })).statusCode, 400)
})

test('times are shown in Philippine time', async () => {
  rows = [entry(7, 'LOGIN_SUCCESS', '2026-11-30T17:30:00Z')]; matching = 1
  const res = await list({})
  assert.equal(res.body.logs[0].date, 'Dec 1, 2026')
  assert.equal(res.body.logs[0].time, '1:30:00 AM')
})

test('dates use the one system style: "Dec 4, 2026", with Philippine time for timestamps', () => {
  const { formatDate, formatDateTime, formatTimeWithSeconds } = require(path.join(backend, 'src/utils/schedule'))
  assert.equal(formatDate('2026-12-04'), 'Dec 4, 2026', 'a date-only value is that calendar day')
  assert.equal(formatDate(new Date('2026-12-03T17:30:00Z')), 'Dec 4, 2026', 'already Dec 4 in Manila')
  assert.equal(formatDateTime('2026-12-04T07:05:00Z'), 'Dec 4, 2026, 3:05 PM')
  assert.equal(formatTimeWithSeconds('2026-12-04T07:05:12Z'), '3:05:12 PM')
  for (const empty of [null, undefined, '', 'not a date']) assert.equal(formatDate(empty), '')
})

test('PDF download: same filters as the page, every matching row, and the download is logged', async () => {
  written.length = 0
  rows = [entry(12, 'LOGIN_SUCCESS', '2026-12-01T02:00:00Z'), entry(11, 'EVENT_CREATED', '2026-12-01T01:00:00Z')]; matching = 2
  const query = { q: 'login', module: 'Authentication,Events', dateFrom: '2026-12-01', dateTo: '2026-12-01' }
  await list(query)
  const pageWhere = lastFindMany.where
  const res = await download(query)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(lastFindMany.where, pageWhere, 'exactly the filters the page uses')
  assert.equal(lastFindMany.take, undefined, 'all matching rows, not one page')
  assert.deepEqual(res.body.logs.map((l) => l.id), [12, 11])
  assert.equal(res.body.generatedBy, 'Lea Cruz, Senator for Audit')
  assert.match(res.body.reference, /^AL-\d{8}-[0-9A-F]{6}$/)

  const [log] = written
  assert.equal(log.action, 'ACTIVITY_LOGS_EXPORTED')
  assert.equal(log.actorId, 1)
  assert.equal(log.details.reference, res.body.reference)
  assert.equal(log.details.count, 2)
  assert.deepEqual(log.details.filters, { q: 'login', modules: ['Authentication', 'Events'], dateFrom: '2026-12-01', dateTo: '2026-12-01' })
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(res.body.logs)).digest('hex')
  assert.equal(log.details.fingerprint, fingerprint, 'the logged fingerprint matches the exported rows')
})

test('PDF download: too many rows asks to narrow the filters; no download without a log entry', async () => {
  written.length = 0
  matching = MAX_EXPORT_ROWS + 1
  const tooMany = await download({})
  assert.equal(tooMany.statusCode, 400)
  assert.match(tooMany.body.message, /Narrow the dates or filters/)
  assert.equal(written.length, 0)

  matching = 1; rows = [entry(3, 'LOGIN_SUCCESS', '2026-12-01T02:00:00Z')]
  failLogWrite = true
  const unlogged = await download({})
  failLogWrite = false
  assert.equal(unlogged.statusCode, 500)
  assert.equal(unlogged.body.logs, undefined, 'no rows are sent when the download could not be logged')
})

test('downloading needs the same Activity Logs View access as the page', () => {
  const router = require(path.join(backend, 'src/routes/auditLog.routes'))
  const handlers = (p) => router.stack.find((l) => l.route?.path === p && l.route.methods.get).route.stack.map((s) => s.handle)
  assert.equal(handlers('/export').length, handlers('/').length)
  assert.equal(String(handlers('/export')[1]), String(handlers('/')[1]), 'same permission check')
})
