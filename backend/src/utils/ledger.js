const crypto  = require('crypto')
const prisma  = require('../lib/prisma')
const { logError } = require('./logger')
const { AUDIT_ACTION_LABELS } = require('./auditActions')
const { formatDateTime } = require('./schedule')

// ─── Which actions participate in the hash-chain ledger ───────────────────────
const FINANCIAL_LEDGER_ACTIONS = new Set([
  'PAYMENT_RECORDED',
  'PAYMENT_ARCHIVED',
  'CATEGORY_CREATED',
  'CATEGORY_UPDATED',
  'CATEGORY_ARCHIVED',
  'DISBURSEMENT_CREATED',
  'DISBURSEMENT_TITLE_UPDATED',
  'DISBURSEMENT_ARCHIVED',
  'RETURN_FUND_CREATED',
  'RETURN_FUND_UPDATED',
  'RETURN_FUND_ARCHIVED',
  'NEXT_SEMESTER_ACTIVATED',
  'SCHOOL_YEAR_ADVANCED',
  'CERTIFICATE_ISSUED',
  'CERTIFICATE_REVOKED',
  'MEMBERSHIP_CERTIFICATE_ISSUED',
])

const GENESIS = 'GENESIS'

// ─── Hashing ──────────────────────────────────────────────────────────────────

// Only immutable, DB-sourced fields go here — no display-name fields that
// could change when a member is renamed. This makes the payload deterministic.
function buildPayload(log) {
  return JSON.stringify({
    id:          log.id,
    action:      log.action,
    actorId:     log.actorId     ?? null,
    targetUserId:log.targetUserId ?? null,
    details:     log.details     ?? null,
    createdAt:   log.createdAt instanceof Date
                   ? log.createdAt.toISOString()
                   : log.createdAt,
  })
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex')
}

function computeHash(previousHash, payload) {
  return sha256(`${previousHash}|${payload}`)
}

function safeParseDetails(raw) {
  if (!raw) return null
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return null }
}

function peso(value) {
  const n = parseFloat(value)
  return isFinite(n) ? `₱${n.toFixed(2)}` : `₱${value}`
}

// ─── Cross-reference checks ───────────────────────────────────────────────────
// Each function receives the parsed `details` object from the AuditLog row and
// returns { ok: true } when the underlying record matches the snapshot, or
// { ok: false, reasons: string[] } describing every specific field mismatch.

const CHECKS = {

  async PAYMENT_RECORDED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.id) return { ok: true, skipped: true }

    const record = await prisma.payment.findUnique({
      where:   { id: snap.id },
      include: {
        member: {
          select: { firstName: true, middleName: true, lastName: true, suffix: true }
        }
      }
    })

    const memberName = details.memberName ?? 'Unknown member'
    const semLabel   = details.semesterLabel ?? '—'

    if (!record) {
      return {
        ok: false,
        reasons: [`Payment record for ${memberName} (${semLabel}) was deleted directly from the database.`]
      }
    }

    const reasons = []

    const loggedAmount  = parseFloat(snap.amount)
    const currentAmount = parseFloat(record.amount.toString())
    if (Math.abs(loggedAmount - currentAmount) > 0.001) {
      reasons.push(`Payment amount for ${memberName} was changed from ${peso(snap.amount)} to ${peso(record.amount)} directly in the database.`)
    }

    if (snap.memberId !== record.memberId) {
      reasons.push(`Payment was re-assigned from member ID ${snap.memberId} to member ID ${record.memberId} directly in the database.`)
    }

    if (snap.semesterId !== record.semesterId) {
      reasons.push(`Payment's receiving semester was changed (ID ${snap.semesterId} → ${record.semesterId}) directly in the database.`)
    }

    if ((snap.obligationSemesterId ?? null) !== (record.obligationSemesterId ?? null)) {
      reasons.push(`Payment's obligation semester was changed (ID ${snap.obligationSemesterId} → ${record.obligationSemesterId}) directly in the database.`)
    }

    // A PAYMENT_RECORDED log should correspond to a non-archived payment.
    // If it's now archived AND there's no matching PAYMENT_ARCHIVED audit log,
    // it was silently soft-deleted in the database.
    if (record.isArchived && !snap.isArchived) {
      const hasArchiveLog = lookup.find('PAYMENT_ARCHIVED', `"paymentId":${snap.id}`)
      if (!hasArchiveLog) {
        reasons.push(`Payment for ${memberName} (${semLabel}) was archived directly in the database without a corresponding audit log entry.`)
      }
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async PAYMENT_ARCHIVED(details) {
    const snap = details?.snapshot
    if (!snap?.id) return { ok: true, skipped: true }

    const record = await prisma.payment.findUnique({ where: { id: snap.id } })
    const name   = details.memberName ?? `Payment #${snap.id}`
    const sem    = details.semesterLabel ?? '—'

    if (!record) {
      // Hard-deleted — this is worse than archived; it means the row is gone entirely
      return {
        ok: false,
        reasons: [`Payment for ${name} (${sem}) was permanently deleted from the database. Financial records must not be hard-deleted.`]
      }
    }

    const reasons = []
    if (!record.isArchived) {
      reasons.push(`Payment for ${name} (${sem}) was re-activated in the database (isArchived was reset to false) without a corresponding audit log entry.`)
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async DISBURSEMENT_CREATED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.reference) return { ok: true, skipped: true }

    const record = await prisma.disbursement.findUnique({
      where:   { reference: snap.reference },
      include: { fundCategory: { select: { name: true } } }
    })

    if (!record) {
      return {
        ok: false,
        reasons: [`Disbursement ${snap.reference} (${peso(snap.amount)} for "${snap.titleOfActivities ?? snap.purposeOfFund}") was deleted directly from the database.`]
      }
    }

    const reasons = []

    const loggedAmt  = parseFloat(snap.amount)
    const currentAmt = parseFloat(record.amount.toString())
    if (Math.abs(loggedAmt - currentAmt) > 0.001) {
      reasons.push(`Disbursement ${snap.reference} amount was changed from ${peso(snap.amount)} to ${peso(record.amount)} directly in the database.`)
    }

    if (snap.name && snap.name !== record.name) {
      reasons.push(`Disbursement ${snap.reference} recipient was changed from "${snap.name}" to "${record.name}" directly in the database.`)
    }

    if (snap.purposeOfFund && snap.purposeOfFund !== record.purposeOfFund) {
      reasons.push(`Disbursement ${snap.reference} purpose was changed from "${snap.purposeOfFund}" to "${record.purposeOfFund}" directly in the database.`)
    }

    // A title renamed to match its event is checked by that rename's own
    // entry (DISBURSEMENT_TITLE_UPDATED) instead.
    const renamed = lookup.find('DISBURSEMENT_TITLE_UPDATED', `"disbursementId":${record.id},`)
    if (!renamed && snap.titleOfActivities && snap.titleOfActivities !== record.titleOfActivities) {
      reasons.push(`Disbursement ${snap.reference} title was changed from "${snap.titleOfActivities}" to "${record.titleOfActivities}" directly in the database.`)
    }

    if (snap.fundCategoryId && snap.fundCategoryId !== record.fundCategoryId) {
      reasons.push(`Disbursement ${snap.reference} fund category was changed (ID ${snap.fundCategoryId} → ${record.fundCategoryId}) directly in the database.`)
    }

    if (snap.disbursedBy && snap.disbursedBy !== record.disbursedBy) {
      reasons.push(`Disbursement ${snap.reference} "Disbursed By" signatory was changed from "${snap.disbursedBy}" to "${record.disbursedBy}" directly in the database.`)
    }

    if (snap.approvedBy && snap.approvedBy !== record.approvedBy) {
      reasons.push(`Disbursement ${snap.reference} "Approved By" signatory was changed from "${snap.approvedBy}" to "${record.approvedBy}" directly in the database.`)
    }

    if (snap.receivedBy && snap.receivedBy !== record.receivedBy) {
      reasons.push(`Disbursement ${snap.reference} "Received By" signatory was changed from "${snap.receivedBy}" to "${record.receivedBy}" directly in the database.`)
    }

    // Disbursement is archived but no DISBURSEMENT_ARCHIVED log exists
    if (record.isArchived && !snap.isArchived) {
      const hasArchiveLog = lookup.find('DISBURSEMENT_ARCHIVED', `"reference":"${snap.reference}"`)
      if (!hasArchiveLog) {
        reasons.push(`Disbursement ${snap.reference} was archived directly in the database without a corresponding audit log entry.`)
      }
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async DISBURSEMENT_ARCHIVED(details) {
    const snap = details?.snapshot
    if (!snap?.reference) return { ok: true, skipped: true }

    const record = await prisma.disbursement.findUnique({ where: { reference: snap.reference } })

    if (!record) {
      return {
        ok: false,
        reasons: [`Disbursement ${snap.reference} was permanently deleted from the database. Financial records must not be hard-deleted.`]
      }
    }

    const reasons = []
    if (!record.isArchived) {
      reasons.push(`Disbursement ${snap.reference} was re-activated (isArchived reset to false) in the database without a corresponding audit log entry.`)
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async RETURN_FUND_CREATED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.reference) return { ok: true, skipped: true }

    const record = await prisma.returnFund.findUnique({ where: { reference: snap.reference } })

    if (!record) {
      return {
        ok: false,
        reasons: [`Return Fund ${snap.reference} (${peso(snap.amount)} from "${snap.receivedFrom ?? '—'}") was deleted directly from the database.`]
      }
    }

    const reasons = []

    // Recording the amount spent changes an automatic Return Fund's amount
    // through the app; its newest RETURN_FUND_UPDATED entry checks it then.
    const updatedLater = lookup.find('RETURN_FUND_UPDATED', `"returnFundId":${record.id},`)

    const loggedAmt  = parseFloat(snap.amount)
    const currentAmt = parseFloat(record.amount.toString())
    if (!updatedLater && Math.abs(loggedAmt - currentAmt) > 0.001) {
      reasons.push(`Return Fund ${snap.reference} amount was changed from ${peso(snap.amount)} to ${peso(record.amount)} directly in the database.`)
    }

    if (snap.receivedFrom && snap.receivedFrom !== record.receivedFrom) {
      reasons.push(`Return Fund ${snap.reference} "Received From" was changed from "${snap.receivedFrom}" to "${record.receivedFrom}" directly in the database.`)
    }

    if (snap.disbursementId && snap.disbursementId !== record.disbursementId) {
      reasons.push(`Return Fund ${snap.reference} was re-linked to a different disbursement (ID ${snap.disbursementId} → ${record.disbursementId}) directly in the database.`)
    }

    if (record.isArchived && !snap.isArchived) {
      const hasArchiveLog = lookup.find('RETURN_FUND_ARCHIVED', `"reference":"${snap.reference}"`)
      if (!hasArchiveLog) {
        reasons.push(`Return Fund ${snap.reference} was archived directly in the database without a corresponding audit log entry.`)
      }
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async RETURN_FUND_UPDATED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.id) return { ok: true, skipped: true }

    const record = await prisma.returnFund.findUnique({
      where:   { id: snap.id },
      include: { disbursement: { select: { amount: true } } }
    })
    if (!record) {
      return {
        ok: false,
        reasons: [`Return Fund ${snap.reference} was permanently deleted from the database. Financial records must not be hard-deleted.`]
      }
    }

    // Only the newest update of a Return Fund says what it should be now.
    const laterUpdate = lookup.find('RETURN_FUND_UPDATED', `"returnFundId":${snap.id},`, { afterId: log.id })
    if (laterUpdate) return { ok: true }

    const reasons = []
    if (Math.abs(parseFloat(snap.amount) - parseFloat(record.amount.toString())) > 0.001) {
      reasons.push(`Return Fund ${snap.reference} amount was changed from ${peso(snap.amount)} to ${peso(record.amount)} directly in the database.`)
    }
    // The disbursement never changes: released = spent + returned.
    if (snap.released && Math.abs(parseFloat(snap.released) - parseFloat(record.disbursement.amount.toString())) > 0.001) {
      reasons.push(`The disbursement behind Return Fund ${snap.reference} was changed from ${peso(snap.released)} to ${peso(record.disbursement.amount)} directly in the database.`)
    }
    if (snap.disbursementId && snap.disbursementId !== record.disbursementId) {
      reasons.push(`Return Fund ${snap.reference} was re-linked to a different disbursement (ID ${snap.disbursementId} → ${record.disbursementId}) directly in the database.`)
    }
    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async RETURN_FUND_ARCHIVED(details) {
    const snap = details?.snapshot
    if (!snap?.reference) return { ok: true, skipped: true }

    const record = await prisma.returnFund.findUnique({ where: { reference: snap.reference } })

    if (!record) {
      return {
        ok: false,
        reasons: [`Return Fund ${snap.reference} was permanently deleted from the database. Financial records must not be hard-deleted.`]
      }
    }

    const reasons = []
    if (!record.isArchived) {
      reasons.push(`Return Fund ${snap.reference} was re-activated (isArchived reset to false) in the database without a corresponding audit log entry.`)
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async CATEGORY_CREATED(details, log, lookup) {
    if (!details?.names?.length) return { ok: true, skipped: true }

    const found = await prisma.fundCategory.findMany({
      where: {
        name:       { in: details.names },
        semesterId: details.semesterId ?? undefined,
      },
      select: { name: true }
    })
    const foundNames = new Set(found.map(c => c.name))

    // A category renamed through the app has a CATEGORY_UPDATED entry with
    // its old name — that entry's own check covers the category from there.
    const missingNames = []
    for (const name of details.names) {
      if (foundNames.has(name)) continue
      const renamed = lookup.find('CATEGORY_UPDATED', `"previousName":${JSON.stringify(name)},`)
      if (!renamed) missingNames.push(name)
    }

    if (missingNames.length > 0) {
      const missing = missingNames.length
      return {
        ok: false,
        reasons: [`${missing} fund categor${missing === 1 ? 'y' : 'ies'} (${missingNames.join(', ')}) ${missing === 1 ? 'was' : 'were'} deleted directly from the database.`]
      }
    }
    return { ok: true }
  },

  async DISBURSEMENT_TITLE_UPDATED(details, log, lookup) {
    if (!details?.disbursementId) return { ok: true, skipped: true }

    // A deleted disbursement is reported by its DISBURSEMENT_CREATED entry.
    const record = await prisma.disbursement.findUnique({ where: { id: details.disbursementId } })
    if (!record) return { ok: true, skipped: true }

    // Only the newest rename says what the title should be now.
    const laterRename = lookup.find('DISBURSEMENT_TITLE_UPDATED', `"disbursementId":${details.disbursementId},`, { afterId: log.id })
    if (laterRename) return { ok: true }

    if (record.titleOfActivities !== details.to) {
      return {
        ok: false,
        reasons: [`Disbursement ${record.reference} title was changed from "${details.to}" to "${record.titleOfActivities}" directly in the database.`]
      }
    }
    return { ok: true }
  },

  async CATEGORY_UPDATED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.id) return { ok: true, skipped: true }

    const record = await prisma.fundCategory.findUnique({ where: { id: snap.id } })
    if (!record) {
      return {
        ok: false,
        reasons: [`Fund category "${snap.name}" was permanently deleted from the database.`]
      }
    }

    // Only the newest edit of a category says what it should look like now.
    const laterEdit = lookup.find('CATEGORY_UPDATED', `"categoryId":${snap.id},`, { afterId: log.id })
    if (laterEdit) return { ok: true }

    const reasons = []
    if (record.name !== snap.name) {
      reasons.push(`Fund category "${snap.name}" was renamed to "${record.name}" directly in the database.`)
    }
    if (Math.abs(parseFloat(record.percentage) - parseFloat(snap.percentage)) > 0.001) {
      reasons.push(`Fund category "${record.name}" percentage was changed (${snap.percentage}% → ${parseFloat(record.percentage).toFixed(2)}%) directly in the database.`)
    }
    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async CATEGORY_ARCHIVED(details) {
    if (!details?.categoryId) return { ok: true, skipped: true }

    const record = await prisma.fundCategory.findUnique({ where: { id: details.categoryId } })
    if (!record) {
      return {
        ok: false,
        reasons: [`Fund category "${details.name ?? `#${details.categoryId}`}" was permanently deleted from the database.`]
      }
    }

    if (!record.isArchived) {
      return {
        ok: false,
        reasons: [`Fund category "${record.name}" was re-activated (isArchived reset to false) in the database without a corresponding audit log entry.`]
      }
    }

    return { ok: true }
  },

  async CERTIFICATE_ISSUED(details, log, lookup) {
    const snap = details?.snapshot
    if (!snap?.publicId) return { ok: true, skipped: true }

    const record = await prisma.certificate.findUnique({ where: { publicId: snap.publicId } })
    const label = snap.certificateNumber ?? snap.publicId

    if (!record) {
      return {
        ok: false,
        reasons: [`Certificate ${label} was deleted directly from the database.`]
      }
    }

    const reasons = []

    if (snap.certificateHash && snap.certificateHash !== record.certificateHash) {
      reasons.push(`Certificate ${label}'s stored hash was changed directly in the database — the file on record no longer matches what was issued.`)
    }

    if (snap.storagePath && snap.storagePath !== record.storagePath) {
      reasons.push(`Certificate ${label} was re-pointed to a different stored file (${snap.storagePath} → ${record.storagePath}) directly in the database.`)
    }

    if (snap.eventId !== record.eventId) {
      reasons.push(`Certificate ${label} was re-assigned from event ID ${snap.eventId} to event ID ${record.eventId} directly in the database.`)
    }

    if (record.status === 'REVOKED') {
      const hasRevokeLog = lookup.find('CERTIFICATE_REVOKED', `"publicId":"${snap.publicId}"`)
      if (!hasRevokeLog) {
        reasons.push(`Certificate ${label} was marked REVOKED directly in the database without a corresponding audit log entry.`)
      }
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

  async CERTIFICATE_REVOKED(details) {
    const snap = details?.snapshot
    if (!snap?.publicId) return { ok: true, skipped: true }

    const record = await prisma.certificate.findUnique({ where: { publicId: snap.publicId } })
    const label = snap.certificateNumber ?? snap.publicId

    if (!record) {
      return {
        ok: false,
        reasons: [`Certificate ${label} was permanently deleted from the database. Certificates must not be hard-deleted.`]
      }
    }

    const reasons = []
    if (record.status !== 'REVOKED') {
      reasons.push(`Certificate ${label} was reinstated (status reset to ACTIVE) in the database without a corresponding audit log entry.`)
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },

    async MEMBERSHIP_CERTIFICATE_ISSUED(details) {
    const snap = details?.snapshot
    if (!snap?.certificateNumber) return { ok: true, skipped: true }

    const record = await prisma.membershipCertificate.findUnique({ where: { certificateNumber: snap.certificateNumber } })
    const label = snap.certificateNumber

    if (!record) {
      return {
        ok: false,
        reasons: [`Membership certificate ${label} was deleted directly from the database.`]
      }
    }

    const reasons = []

    if (snap.certificateHash && snap.certificateHash !== record.certificateHash) {
      reasons.push(`Membership certificate ${label}'s stored hash was changed directly in the database.`)
    }
    if (snap.paymentId !== record.paymentId) {
      reasons.push(`Membership certificate ${label} was re-linked to a different payment directly in the database.`)
    }
    if (snap.memberId !== record.memberId) {
      reasons.push(`Membership certificate ${label} was re-assigned to a different member directly in the database.`)
    }
    if (snap.semesterId !== record.semesterId) {
      reasons.push(`Membership certificate ${label} was re-assigned to a different semester directly in the database.`)
    }

    return reasons.length ? { ok: false, reasons } : { ok: true }
  },
}

// ─── Main verify function ─────────────────────────────────────────────────────

// Cross-checks ask "is there an entry for this record?" (an archive, a later
// update, a rename). Those entries are loaded once here and searched in
// memory, instead of one full-table text search per chain link, so verifying
// stays fast as the Activity Log grows. Matching is case-insensitive, like
// the database's text search was.
const LOOKUP_ACTIONS = ['CATEGORY_UPDATED', 'CERTIFICATE_REVOKED', 'DISBURSEMENT_ARCHIVED', 'DISBURSEMENT_TITLE_UPDATED', 'PAYMENT_ARCHIVED', 'RETURN_FUND_ARCHIVED', 'RETURN_FUND_UPDATED']

async function buildLogLookup() {
  const rows = await prisma.auditLog.findMany({
    where:   { action: { in: LOOKUP_ACTIONS } },
    select:  { id: true, action: true, details: true },
    orderBy: { id: 'asc' },
  })
  const byAction = new Map(LOOKUP_ACTIONS.map((action) => [action, []]))
  for (const row of rows) byAction.get(row.action).push({ id: row.id, text: (row.details ?? '').toLowerCase() })
  return {
    // The first entry of `action` whose details contain `needle` (and that
    // comes after entry `afterId`, when given), or null.
    find(action, needle, { afterId } = {}) {
      const wanted = needle.toLowerCase()
      return (byAction.get(action) ?? []).find((row) => (afterId == null || row.id > afterId) && row.text.includes(wanted)) ?? null
    },
  }
}

// ─── Records with no ledger entry ─────────────────────────────────────────────
// The chain check walks from each entry to its record; this walks the other
// way, so a payment, disbursement, return fund, fund category or certificate
// added straight to the database (or whose entry was never linked) is found.
// Only records created after the chain's first entry are expected to have one.
async function findUnlinkedRecords(financialLogs) {
  if (financialLogs.length === 0) return []

  const linked = {
    payments: new Set(), disbursements: new Set(), returnFunds: new Set(),
    certificates: new Set(), membershipCertificates: new Set(),
    categoryIds: new Set(), categoryNames: new Set(), turnoverAmounts: new Set(),
  }
  for (const log of financialLogs) {
    const details = safeParseDetails(log.details) ?? {}
    const snap = details.snapshot ?? {}
    if (log.action === 'PAYMENT_RECORDED') linked.payments.add(Number(snap.id ?? details.paymentId))
    if (log.action === 'DISBURSEMENT_CREATED') linked.disbursements.add(snap.reference ?? details.reference)
    if (log.action === 'RETURN_FUND_CREATED') linked.returnFunds.add(snap.reference ?? details.reference)
    if (log.action === 'CERTIFICATE_ISSUED') linked.certificates.add(snap.publicId)
    if (log.action === 'MEMBERSHIP_CERTIFICATE_ISSUED') linked.membershipCertificates.add(snap.certificateNumber ?? details.certificateNumber)
    if (log.action === 'CATEGORY_UPDATED' && snap.id) linked.categoryIds.add(Number(snap.id))
    if (log.action === 'CATEGORY_CREATED') {
      for (const name of details.names ?? []) linked.categoryNames.add(`${details.semesterId ?? ''}|${name}`)
    }
    // Advancing the semester creates the Turnover Fund with the balance it carries.
    if ((log.action === 'NEXT_SEMESTER_ACTIVATED' || log.action === 'SCHOOL_YEAR_ADVANCED') && details.carriedBalance != null) {
      linked.turnoverAmounts.add(Number(details.carriedBalance).toFixed(2))
    }
  }

  const since = { createdAt: { gte: financialLogs[0].createdAt } }
  const [payments, disbursements, returnFunds, categories, certificates, membershipCertificates] = await Promise.all([
    prisma.payment.findMany({ where: since, select: { id: true } }),
    prisma.disbursement.findMany({ where: since, select: { reference: true } }),
    prisma.returnFund.findMany({ where: since, select: { reference: true } }),
    prisma.fundCategory.findMany({ where: since, select: { id: true, name: true, semesterId: true, isTurnoverFund: true, fixedAllocationAmount: true } }),
    prisma.certificate.findMany({ where: since, select: { publicId: true, certificateNumber: true } }),
    prisma.membershipCertificate.findMany({ where: since, select: { certificateNumber: true } }),
  ])

  const unlinked = []
  const add = (type, label) => unlinked.push({ type, label, reason: `${label} has no entry in the hash-linked ledger: it was added directly in the database, or its entry was never linked.` })
  for (const p of payments) if (!linked.payments.has(p.id)) add('PAYMENT', `Payment #${p.id}`)
  for (const d of disbursements) if (!linked.disbursements.has(d.reference)) add('DISBURSEMENT', `Disbursement ${d.reference}`)
  for (const r of returnFunds) if (!linked.returnFunds.has(r.reference)) add('RETURN_FUND', `Return Fund ${r.reference}`)
  for (const c of categories) {
    const known = c.isTurnoverFund
      ? linked.turnoverAmounts.has(Number(c.fixedAllocationAmount ?? 0).toFixed(2))
      : linked.categoryIds.has(c.id) || linked.categoryNames.has(`${c.semesterId}|${c.name}`) || linked.categoryNames.has(`|${c.name}`)
    if (!known) add('FUND_CATEGORY', `Fund category "${c.name}"`)
  }
  for (const c of certificates) if (!linked.certificates.has(c.publicId)) add('CERTIFICATE', `Certificate ${c.certificateNumber ?? c.publicId}`)
  for (const c of membershipCertificates) if (!linked.membershipCertificates.has(c.certificateNumber)) add('MEMBERSHIP_CERTIFICATE', `Membership certificate ${c.certificateNumber}`)
  return unlinked
}

// ─── A copy of the chain's end, kept outside the database ─────────────────────
// Someone with database access could delete the newest entries or rebuild the
// whole chain, and every link would still check out. So the latest entry's id
// and hash, and how many entries there were, are saved to Cloudflare R2 every
// 15 minutes the chain grows; verification compares the chain against that copy.
// Entries newer than the last copy are not covered by it, so keep this short.
const ANCHOR_PATH = 'ledger-anchors/latest.json'
const ANCHOR_INTERVAL_MS = 15 * 60 * 1000

const anchorStorageReady = () => Boolean(process.env.R2_BUCKET && process.env.R2_ACCOUNT_ID)

// null when no copy has been saved yet; throws when R2 can't be read.
async function readLedgerAnchor() {
  try {
    const buffer = await require('../services/storage.service').downloadFile(ANCHOR_PATH)
    return JSON.parse(buffer.toString('utf8'))
  } catch (err) {
    if (/NoSuchKey|does not exist|not found/i.test(err.message)) return null
    throw err
  }
}

// What the chain looks like against a saved copy: [] when it still extends it.
function anchorMismatches(anchor, financialLogs) {
  const savedOn = formatDateTime(anchor.savedAt)
  const last = financialLogs.find((log) => log.id === anchor.lastId)
  const upToAnchor = financialLogs.filter((log) => log.id <= anchor.lastId).length
  const reasons = []
  if (!last || last.hash !== anchor.lastHash) {
    reasons.push(`The ledger no longer matches the copy saved outside the database on ${savedOn}: its history up to then was changed, cut short or rebuilt.`)
  }
  if (upToAnchor !== anchor.entries) {
    reasons.push(`${anchor.entries} ledger entries existed on ${savedOn}; ${upToAnchor} of them remain.`)
  }
  return reasons
}

async function checkLedgerAnchor(financialLogs) {
  if (!anchorStorageReady()) return { status: 'NOT_CONFIGURED', reasons: [] }
  let anchor
  try {
    anchor = await readLedgerAnchor()
  } catch (err) {
    logError('Read ledger anchor', err)
    return { status: 'UNAVAILABLE', reasons: [] }
  }
  if (!anchor) return { status: 'NONE', reasons: [] }
  const reasons = anchorMismatches(anchor, financialLogs)
  return { status: reasons.length ? 'MISMATCH' : 'MATCHED', savedAt: anchor.savedAt, entries: anchor.entries, reasons }
}

// Saves a new copy when the chain has grown, but never over a copy the chain
// no longer matches: that copy is the evidence.
async function saveLedgerAnchor() {
  if (!anchorStorageReady()) return null
  const financialLogs = await prisma.auditLog.findMany({
    where:   { action: { in: [...FINANCIAL_LEDGER_ACTIONS] }, hash: { not: null } },
    orderBy: { id: 'asc' },
    select:  { id: true, hash: true },
  })
  const last = financialLogs.at(-1)
  if (!last) return null

  const previous = await readLedgerAnchor()
  if (previous) {
    if (previous.lastId === last.id && previous.lastHash === last.hash) return previous
    const reasons = anchorMismatches(previous, financialLogs)
    if (reasons.length) {
      logError('Ledger anchor not updated: the chain no longer matches the saved copy', new Error(reasons.join(' ')))
      return null
    }
  }

  const anchor = { savedAt: new Date().toISOString(), entries: financialLogs.length, lastId: last.id, lastHash: last.hash }
  const body = Buffer.from(JSON.stringify(anchor))
  const { uploadFile } = require('../services/storage.service')
  await uploadFile(ANCHOR_PATH, body, 'application/json')
  await uploadFile(`ledger-anchors/${anchor.savedAt.slice(0, 10)}.json`, body, 'application/json')
  return anchor
}

let anchorRunning = false
const runLedgerAnchor = async () => {
  if (anchorRunning) return
  anchorRunning = true
  try {
    await saveLedgerAnchor()
  } catch (err) {
    logError('Save ledger anchor failed', err)
  } finally {
    anchorRunning = false
  }
}

const startLedgerAnchorJob = () => {
  if (!anchorStorageReady()) return
  runLedgerAnchor()
  setInterval(runLedgerAnchor, ANCHOR_INTERVAL_MS)
}

async function verifyLedger() {
  const lookup = await buildLogLookup()
  const financialLogs = await prisma.auditLog.findMany({
    where: {
      action: { in: [...FINANCIAL_LEDGER_ACTIONS] },
      hash:   { not: null },
    },
    orderBy: { id: 'asc' },
    include: {
      actor: {
        select: {
          role:   true,
          member: { select: { firstName: true, middleName: true, lastName: true } }
        }
      }
    }
  })

  if (financialLogs.length === 0) {
    // An empty chain is only fine if no copy says entries once existed.
    const anchor = await checkLedgerAnchor(financialLogs)
    return { status: anchor.status === 'MISMATCH' ? 'TAMPERED' : 'INTACT', totalLinks: 0, tamperedLinks: [], links: [], unlinkedRecords: [], anchor }
  }

  let expectedPreviousHash = GENESIS
  const links   = []
  let hasTampered = false

  for (const log of financialLogs) {
    const payload           = buildPayload(log)
    const derivedHash       = computeHash(expectedPreviousHash, payload)
    const hashMatch         = derivedHash === log.hash
    const prevHashMatch     = log.previousHash === expectedPreviousHash

    // ── Cross-reference / snapshot check ─────────────────────────────────
    const details       = safeParseDetails(log.details)
    const checkFn       = CHECKS[log.action]
    let crossRefResult  = { ok: true, skipped: false }
    if (checkFn) {
      try { crossRefResult = await checkFn(details, log, lookup) } catch (e) {
        logError(`Cross-ref check failed for ${log.action} #${log.id}`, e)
      }
    }

    const intact = hashMatch && prevHashMatch && (crossRefResult.ok || crossRefResult.skipped)
    if (!intact) hasTampered = true

    // Build the list of human-readable reasons for display
    const reasons = []
    if (!hashMatch) {
      reasons.push('The audit log entry itself was altered directly in the database (hash mismatch).')
    }
    if (!prevHashMatch) {
      reasons.push('The chain link is broken — a preceding financial record was deleted or modified.')
    }
    if (!crossRefResult.ok && !crossRefResult.skipped && crossRefResult.reasons?.length) {
      reasons.push(...crossRefResult.reasons)
    }

    const actorMember = log.actor?.member
    const actorName = actorMember
      ? [actorMember.firstName, actorMember.middleName, actorMember.lastName].filter(Boolean).join(' ')
      : 'System'

    links.push({
      id:             log.id,
      action:         log.action,
      actionLabel:    AUDIT_ACTION_LABELS[log.action] ?? log.action,
      actorName,
      actorRole:      log.actor?.role ?? null,
      createdAt:      log.createdAt,
      storedHash:     log.hash,
      storedPrevHash: log.previousHash,
      derivedHash,
      status:         intact ? 'VERIFIED' : 'TAMPERED',
      hashMatch,
      prevHashMatch,
      crossRefOk:     crossRefResult.ok || crossRefResult.skipped,
      reasons,        // always present — empty array when VERIFIED
    })

    // Always advance with the DERIVED hash so a broken link doesn't
    // cascade false positives to every subsequent record
    expectedPreviousHash = derivedHash
  }

  const unlinkedRecords = await findUnlinkedRecords(financialLogs)
  const anchor = await checkLedgerAnchor(financialLogs)

  return {
    status:        hasTampered || unlinkedRecords.length > 0 || anchor.status === 'MISMATCH' ? 'TAMPERED' : 'INTACT',
    totalLinks:    links.length,
    tamperedLinks: links.filter(l => l.status === 'TAMPERED'),
    links,
    unlinkedRecords,
    anchor,
  }
}

module.exports = {
  verifyLedger,
  saveLedgerAnchor,
  startLedgerAnchorJob,
  buildLogLookup,
  FINANCIAL_LEDGER_ACTIONS,
  GENESIS,
  buildPayload,
  computeHash,
  sha256,
}