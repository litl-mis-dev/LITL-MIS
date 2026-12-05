const prisma = require('../lib/prisma')
const { logError } = require('./logger')
const { FINANCIAL_LEDGER_ACTIONS, GENESIS, buildPayload, computeHash } = require('./ledger')
const { emitToHashChain } = require('../realtime/socket')

const LEDGER_LOCK_NAME = 'litl_mis_ledger_chain'
const LEDGER_LOCK_TIMEOUT_SECONDS = 10
const LEDGER_WRITE_ATTEMPTS = 3
const LEDGER_RETRY_DELAY_MS = 250

const writeLedgerAuditLog = async (data) => {
  const log = await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw`SELECT GET_LOCK(${LEDGER_LOCK_NAME}, ${LEDGER_LOCK_TIMEOUT_SECONDS}) AS got`
    if (Number(lock?.got) !== 1) throw new Error('Could not acquire ledger lock')

    try {
      const created = await tx.auditLog.create({ data })

      const last = await tx.auditLog.findFirst({
        where: { action: { in: [...FINANCIAL_LEDGER_ACTIONS] }, id: { lt: created.id }, hash: { not: null } },
        orderBy: { id: 'desc' },
        select: { hash: true },
      })

      const previousHash = last?.hash ?? GENESIS
      const hash = computeHash(previousHash, buildPayload(created))
      await tx.auditLog.update({ where: { id: created.id }, data: { hash, previousHash } })

      return { ...created, hash, previousHash }
    } finally {
      await tx.$queryRaw`SELECT RELEASE_LOCK(${LEDGER_LOCK_NAME})`
    }
  }, { isolationLevel: 'ReadCommitted', maxWait: 15000, timeout: 20000 })

  emitToHashChain('ledger:new', { action: log.action, auditLogId: log.id })
  return log
}

// `entity` ({ type, id }) names the record the entry is about, for that
// record's edit history (controllers/history.controller.js). Edits also put
// `changes: [{ field, label, from, to }]` in details so the history can show
// exactly what changed.
const writeAuditLog = async ({
  actorId = null,
  targetUserId = null,
  action,
  details = null,
  entity = null
}) => {
  const data = {
    actorId,
    targetUserId,
    action,
    ...(entity && { entityType: entity.type, entityId: entity.id }),
    details: details
      ? (typeof details === 'string' ? details : JSON.stringify(details))
      : null
  }

  // A financial entry is only ever linked under the ledger lock (linking it
  // without the lock could fork the chain), so a busy lock is retried. If
  // every try fails the entry is saved unlinked, and verification reports its
  // record as having no ledger entry.
  if (FINANCIAL_LEDGER_ACTIONS.has(action)) {
    for (let attempt = 1; attempt <= LEDGER_WRITE_ATTEMPTS; attempt++) {
      try {
        return await writeLedgerAuditLog(data)
      } catch (err) {
        logError(`Ledger write failed (attempt ${attempt} of ${LEDGER_WRITE_ATTEMPTS})`, err)
        if (attempt < LEDGER_WRITE_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, LEDGER_RETRY_DELAY_MS * attempt))
      }
    }
  }

  try {
    return await prisma.auditLog.create({ data })
  } catch (err) {
    logError('Write audit log failed', err)
  }
}

module.exports = { writeAuditLog }