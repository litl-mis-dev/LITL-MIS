const { PrismaClient } = require('@prisma/client')

// Hostinger's database takes only a few connections per account, but Prisma
// sizes its pool from the server's CPU count, so a burst of queries (a
// notification to everyone) opened more connections than allowed and the
// database refused them ("Can't reach database server"). Queries now wait for
// one of these connections instead. A connection_limit already in
// DATABASE_URL wins.
const DEFAULT_CONNECTION_LIMIT = 5

function withConnectionLimit(url) {
  if (!url || /[?&]connection_limit=/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=${DEFAULT_CONNECTION_LIMIT}`
}

// Errors raised before a query reaches the database: it couldn't connect
// (P1001) or no connection was free in time (P2024). Retrying them can't run
// a query twice. Anything else is passed on unchanged.
const RETRYABLE_CODES = new Set(['P1001', 'P2024'])
const RETRY_DELAYS_MS = [250, 1000]

async function withConnectionRetry(run, delays = RETRY_DELAYS_MS) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (err) {
      const code = err?.code ?? err?.errorCode
      if (!RETRYABLE_CODES.has(code) || attempt >= delays.length) throw err
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]))
    }
  }
}

const url = withConnectionLimit(process.env.DATABASE_URL)
const prisma = new PrismaClient(url ? { datasources: { db: { url } } } : undefined).$extends({
  query: { $allOperations: ({ args, query }) => withConnectionRetry(() => query(args)) },
})

module.exports = prisma
module.exports.helpers = { withConnectionLimit, withConnectionRetry, DEFAULT_CONNECTION_LIMIT }
