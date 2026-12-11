// Notifying many users at once (announcements, events) must not flood the
// database: on 14 Nov 2026 a full fan-out ran it out of connections and
// notifications were lost, and on 11 Dec 2026 batches of 25 still did. Users
// are notified in small batches, one failure doesn't stop the rest, the
// database client keeps to a few connections and retries a query the
// database briefly refused. In-memory fakes only. Run with: npm test
const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

const backend = path.resolve(__dirname, '..')
const stub = (rel, exports) => { require.cache[require.resolve(path.join(backend, rel))] = { exports } }

// The real client's helpers, taken before the client is replaced by a fake.
// Creating the client doesn't connect to anything.
const { withConnectionLimit, withConnectionRetry, DEFAULT_CONNECTION_LIMIT } = require(path.join(backend, 'src/lib/prisma.js')).helpers
delete require.cache[require.resolve(path.join(backend, 'src/lib/prisma.js'))]

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let inFlight = 0
let maxInFlight = 0
let created = []
let pushed = []
let failFor = new Set()
const track = async (fn) => {
  inFlight += 1
  maxInFlight = Math.max(maxInFlight, inFlight)
  try { await sleep(2); return await fn() } finally { inFlight -= 1 }
}

stub('src/lib/prisma.js', {
  notification: {
    create: ({ data }) => track(async () => {
      if (failFor.has(data.userId)) throw new Error('Database unavailable')
      const row = { id: created.length + 1, isRead: false, ...data }
      created.push(row)
      return row
    }),
  },
})
stub('src/realtime/socket.js', { emitToUser: () => {}, emitToAll: () => {}, emitToOfficers: () => {}, emitToHashChain: () => {} })
stub('src/services/push.service.js', { sendPushToUser: (userId) => track(async () => { pushed.push(userId) }) })

const { createNotificationForUsers } = require(path.join(backend, 'src/services/notification.service'))

const reset = () => { inFlight = 0; maxInFlight = 0; created = []; pushed = []; failFor = new Set() }
const userIds = (n) => Array.from({ length: n }, (_, i) => i + 1)
const data = { type: 'ANNOUNCEMENT', title: 'General Assembly', message: 'Friday, 1 PM', link: '/members' }

test('a large fan-out reaches everyone without running hundreds of queries at once', async () => {
  reset()
  await createNotificationForUsers(userIds(300), data)
  assert.equal(created.length, 300)
  assert.equal(pushed.length, 300, 'every user is pushed')
  assert.ok(maxInFlight <= 10, `at most one batch of 5 writes and pushes at a time (saw ${maxInFlight})`)
})

test('one failed user does not stop the users after them', async () => {
  reset()
  failFor = new Set([3, 40])
  await createNotificationForUsers(userIds(60), data)
  assert.equal(created.length, 58)
  assert.ok(created.some((n) => n.userId === 60), 'the last user still gets it')
})

test('the database client keeps to a few connections unless DATABASE_URL sets its own limit', () => {
  assert.equal(withConnectionLimit('mysql://u:p@127.0.0.1:3306/litl'), `mysql://u:p@127.0.0.1:3306/litl?connection_limit=${DEFAULT_CONNECTION_LIMIT}`)
  assert.equal(withConnectionLimit('mysql://u:p@127.0.0.1:3306/litl?sslmode=x'), `mysql://u:p@127.0.0.1:3306/litl?sslmode=x&connection_limit=${DEFAULT_CONNECTION_LIMIT}`)
  assert.equal(withConnectionLimit('mysql://u:p@127.0.0.1:3306/litl?connection_limit=10'), 'mysql://u:p@127.0.0.1:3306/litl?connection_limit=10')
  assert.equal(withConnectionLimit(undefined), undefined)
})

test('a query the database briefly refused is tried again; other errors are not', async () => {
  const unreachable = Object.assign(new Error("Can't reach database server"), { code: 'P1001' })
  let calls = 0
  const result = await withConnectionRetry(async () => { calls += 1; if (calls < 3) throw unreachable; return 'saved' }, [1, 1])
  assert.equal(result, 'saved')
  assert.equal(calls, 3, 'tried until the database answered')

  calls = 0
  await assert.rejects(withConnectionRetry(async () => { calls += 1; throw unreachable }, [1, 1]), /Can't reach/)
  assert.equal(calls, 3, 'gives up after the last retry')

  calls = 0
  const duplicate = Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
  await assert.rejects(withConnectionRetry(async () => { calls += 1; throw duplicate }, [1, 1]), /Unique constraint/)
  assert.equal(calls, 1, 'a query that reached the database is never run twice')
})
