const crypto = require('crypto')
const prisma = require('../lib/prisma')
const { logError } = require('../utils/logger')
const { LIMITS } = require('../utils/validators')
const { isValidDateString, ORG_TIMEZONE } = require('../utils/schedule')
const { writeAuditLog } = require('../utils/auditLog')
const {
  AUDIT_ACTION_LABELS,
  AUDIT_ACTION_MODULE,
  FINANCIAL_ACTIONS,
  DEDUCT_ACTIONS,
  ADD_ACTIONS,
  AUDIT_ACTIONS
} = require('../utils/auditActions')
const { ROLE_POSITION_LABELS, DEVELOPER_ROLE, ADVISER_ROLE, ADVISER_TITLE_LABELS, positionLabel } = require('../utils/roles')

const STATUS_LABELS = {
  PENDING: 'Pending',
  REVIEW: 'Review',
  FOR_CLARIFICATION: 'For Clarification',
  CLEARED: 'Cleared',
}

// The filters of the Activity Logs page — search (q), action, module
// (one, or several separated by commas), dateFrom and dateTo — as a Prisma
// where clause. Shared by the list and the PDF download, so a download holds
// exactly what the page shows. Dates are whole days in Philippine time.
// Returns { where } or { error }.
function buildAuditLogWhere(query) {
  // Repeated query params arrive as arrays — treat anything that isn't a
  // plain string as absent instead of letting it reach Prisma.
  const str = (value) => (typeof value === 'string' ? value : '')
  const q            = str(query.q).trim().slice(0, LIMITS.search)
  const action       = str(query.action)
  const moduleFilter = str(query.module)
  const dateFrom     = str(query.dateFrom)
  const dateTo       = str(query.dateTo)

  const where = {}

  if (action) {
    where.action = action
  }

  if (dateFrom || dateTo) {
    where.createdAt = {}
    if (dateFrom) {
      if (!isValidDateString(dateFrom)) return { error: 'Invalid start date.' }
      where.createdAt.gte = new Date(`${dateFrom}T00:00:00.000+08:00`)
    }
    if (dateTo) {
      if (!isValidDateString(dateTo)) return { error: 'Invalid end date.' }
      where.createdAt.lte = new Date(`${dateTo}T23:59:59.999+08:00`)
    }
  }

  // Text search runs in the database so it covers every page, not just the
  // rows already fetched. Matches the same things the old in-memory filter
  // did: actor name, actor position, action label, module, and details.
  if (q) {
    const queryText = q.toLowerCase()
    const includesQuery = (text) => String(text).toLowerCase().includes(queryText)

    const matchingActions = Object.keys(AUDIT_ACTION_LABELS).filter((key) =>
      includesQuery(AUDIT_ACTION_LABELS[key]) || includesQuery(AUDIT_ACTION_MODULE[key] ?? '') || includesQuery(key)
    )
    const matchingRoles = Object.keys(ROLE_POSITION_LABELS).filter((role) =>
      includesQuery(ROLE_POSITION_LABELS[role]) || includesQuery(role) ||
      (role === ADVISER_ROLE && Object.values(ADVISER_TITLE_LABELS).some(includesQuery))
    )
    // Every word must appear in some part of the actor's name, so
    // "juan cruz" finds "Juan Dela Cruz".
    const nameWords = q.split(/\s+/).filter(Boolean)
    const nameField = (word) => ({
      OR: ['firstName', 'middleName', 'lastName', 'suffix'].map((field) => ({ [field]: { contains: word } }))
    })

    where.OR = [
      { details: { contains: q } },
      { actor: { member: { AND: nameWords.map(nameField) } } },
      ...(matchingActions.length ? [{ action: { in: matchingActions } }] : []),
      ...(matchingRoles.length ? [{ actor: { role: { in: matchingRoles } } }] : []),
    ]
  }

  // Module filter maps to a set of action keys
  // One module, or several separated by commas ("Events,Financial"), so a
  // multi-module filter is applied before paging, not to one page of rows.
  const modules = moduleFilter.split(',').map((m) => m.trim()).filter(Boolean)
  if (modules.length) {
    const actionsInModules = Object.entries(AUDIT_ACTION_MODULE)
      .filter(([, mod]) => modules.includes(mod))
      .map(([key]) => key)
    where.action = { in: actionsInModules }
  }

  return { where, filters: { q, modules, dateFrom, dateTo } }
}

const AUDIT_LOG_INCLUDE = {
  actor: {
    select: {
      id: true,
      role: true,
      adviserTitle: true,
      member: { select: { firstName: true, middleName: true, lastName: true, suffix: true } }
    }
  },
  targetUser: {
    select: {
      id: true,
      role: true,
      member: { select: { firstName: true, lastName: true } }
    }
  }
}

// One log entry as the page (and the PDF) shows it.
function shapeLog(log) {
  const actorName  = log.actor?.role === DEVELOPER_ROLE
    ? 'Developer'
    : buildFullName(log.actor?.member) ?? 'System'
  const actorRole  = log.actor?.role ?? null
  const details    = safeParseDetails(log.details)
  const amount = details?.amount ?? details?.snapshot?.amount ?? details?.carriedBalance ?? null

  return {
    id:          log.id,
    date:        formatDate(log.createdAt),
    time:        formatTime(log.createdAt),
    account:     actorName,
    role:        actorRole === DEVELOPER_ROLE ? 'Developer' : actorRole ? positionLabel(log.actor) : '—',
    action:      AUDIT_ACTION_LABELS[log.action] ?? log.action,
    actionKey:   log.action,
    module:      AUDIT_ACTION_MODULE[log.action] ?? 'System',
    fundAmount:  FINANCIAL_ACTIONS.has(log.action) && amount ? formatAmount(amount) : null,
    fundChange:  DEDUCT_ACTIONS.has(log.action) ? 'deduct' : ADD_ACTIONS.has(log.action) ? 'add' : null,
    details:     details,
    description: buildDescription(log.action, details, log.targetUser ? buildFullName(log.targetUser.member) : null),
    targetUser:  log.targetUser ? buildFullName(log.targetUser.member) ?? 'User' : null,
    createdAt:   log.createdAt,
  }
}

// GET /api/audit-logs
// Supports: search (q), action, module, dateFrom, dateTo, page, limit
const listAuditLogs = async (req, res) => {
  try {
    const built = buildAuditLogWhere(req.query)
    if (built.error) return res.status(400).json({ message: built.error })
    const { where } = built

    const str = (value) => (typeof value === 'string' ? value : '')
    const pageNum  = Math.max(1, parseInt(str(req.query.page),  10) || 1)
    const pageSize = Math.min(100, Math.max(1, parseInt(str(req.query.limit), 10) || 50))
    const skip     = (pageNum - 1) * pageSize

    const [rawLogs, total] = await prisma.$transaction([
      prisma.auditLog.findMany({
        where,
        include: AUDIT_LOG_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize
      }),
      prisma.auditLog.count({ where })
    ])

    const logs = rawLogs.map(shapeLog)

    return res.json({
      logs,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total,
        totalPages: Math.ceil(total / pageSize)
      },
      // Available filter options computed from the canonical maps
      availableModules: [...new Set(Object.values(AUDIT_ACTION_MODULE))].sort(),
      availableRoles:   Object.values(ROLE_POSITION_LABELS).filter(r => r !== 'Member')
    })
  } catch (err) {
    logError('List audit logs', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// GET /api/audit-logs/export — every entry matching the page's filters, for
// the printable PDF (built in the browser from these rows only). Anyone who
// can view Activity Logs may download. Each download is itself logged with a
// reference number (printed on every page), the filters, the number of rows
// and a SHA-256 fingerprint of the exported rows, so a printout can be
// checked against the log later. Refused if the download can't be logged.
const MAX_EXPORT_ROWS = 2000

const exportAuditLogs = async (req, res) => {
  try {
    const built = buildAuditLogWhere(req.query)
    if (built.error) return res.status(400).json({ message: built.error })
    const { where, filters } = built

    const total = await prisma.auditLog.count({ where })
    if (total > MAX_EXPORT_ROWS) {
      return res.status(400).json({
        message: `${total.toLocaleString('en-PH')} records match. Narrow the dates or filters to ${MAX_EXPORT_ROWS.toLocaleString('en-PH')} or fewer to download a PDF.`,
      })
    }

    const rawLogs = await prisma.auditLog.findMany({ where, include: AUDIT_LOG_INCLUDE, orderBy: { createdAt: 'desc' } })
    const logs = rawLogs.map((log) => {
      const { details: _details, actionKey: _actionKey, createdAt: _createdAt, ...row } = shapeLog(log)
      return row
    })

    const generatedAt = new Date()
    const datePart = new Intl.DateTimeFormat('en-CA', { timeZone: ORG_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(generatedAt).replace(/-/g, '')
    const reference = `AL-${datePart}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify(logs)).digest('hex')

    const entry = await writeAuditLog({
      actorId: req.user.id,
      action: AUDIT_ACTIONS.ACTIVITY_LOGS_EXPORTED,
      details: { reference, format: 'PDF', count: logs.length, fingerprint, filters },
    })
    if (!entry) return res.status(500).json({ message: 'The download could not be recorded, so it was stopped. Please try again.' })

    // Printed on the report: who downloaded it, from the account itself.
    const actor = await prisma.user.findUnique({ where: { id: req.user.id }, select: AUDIT_LOG_INCLUDE.actor.select })
    const generatedBy = actor?.role === DEVELOPER_ROLE
      ? 'Developer'
      : [buildFullName(actor?.member), actor?.role ? positionLabel(actor) : null].filter(Boolean).join(', ')

    return res.json({
      logs,
      generatedBy,
      reference,
      fingerprint,
      generatedAt,
      generatedDate: formatDate(generatedAt),
      generatedTime: formatTime(generatedAt),
      filters,
    })
  } catch (err) {
    logError('Export audit logs', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function buildFullName(member) {
  if (!member) return null
  return [member.firstName, member.middleName, member.lastName, member.suffix]
    .filter(Boolean).join(' ')
}

function safeParseDetails(raw) {
  if (!raw) return null
  try { return typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return { raw } }
}

function formatAmount(value) {
  const n = parseFloat(value)
  if (!isFinite(n)) return null
  return n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatDate(date) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: '2-digit', year: 'numeric', timeZone: ORG_TIMEZONE
  }).format(new Date(date))
}

function formatTime(date) {
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true, timeZone: ORG_TIMEZONE
  }).format(new Date(date))
}

// Generates a human-readable, audit-friendly description from an action key
// and its stored details. Called at read-time so labels can be improved without
// re-writing existing log rows. Falls back to AUDIT_ACTION_LABELS if no match.
function buildDescription(action, details, targetName) {
  const d = details || {}
  const fmt = (v) => {
    const n = parseFloat(v)
    return isFinite(n)
      ? `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : null
  }

  switch (action) {
    case 'PAYMENT_RECORDED':
      return `Recorded ${fmt(d.amount) ?? '₱100.00'} membership payment${d.memberName ? ` for ${d.memberName}` : ''}.`

    case 'PAYMENT_ARCHIVED':
      return `Archived membership payment record${d.memberName ? ` for ${d.memberName}` : ''}.`

    case 'CATEGORY_CREATED': {
      if (Array.isArray(d.names) && d.names.length > 0) {
        const list = d.names.map((n, i) => {
          const pct = d.percentages?.[i]
          return pct !== undefined ? `${n} (${pct}%)` : n
        }).join(', ')
        return `Added fund ${d.names.length > 1 ? 'categories' : 'category'}: ${list}.`
      }
      return 'Added new fund category.'
    }

    case 'CATEGORY_UPDATED': {
      const nameChanged = d.previousName && d.name && d.previousName !== d.name
      const pctChanged = d.previousPercentage !== undefined && d.percentage !== undefined && d.previousPercentage !== d.percentage
      if (nameChanged && pctChanged)
        return `Updated fund category from "${d.previousName}" (${d.previousPercentage}%) to "${d.name}" (${d.percentage}%).`
      if (nameChanged)
        return `Renamed fund category from "${d.previousName}" to "${d.name}".`
      if (pctChanged)
        return `Updated "${d.name || 'category'}" allocation from ${d.previousPercentage}% to ${d.percentage}%.`
      return `Updated fund category "${d.name || ''}".`
    }

    case 'CATEGORY_ARCHIVED':
      return `Archived fund category: ${d.name || 'N/A'}.`

    case 'DISBURSEMENT_CREATED':
      return `Created a disbursement of ${fmt(d.snapshot?.amount) ?? 'N/A'} for ${d.snapshot?.name || 'N/A'}${d.categoryName ? ` — ${d.categoryName}` : ''}.`

    case 'DISBURSEMENT_UPDATED': {
      if (d.previousAmount && d.newAmount && d.previousAmount !== d.newAmount) {
        return `Updated disbursement ${d.reference ?? ''} amount from ${fmt(d.previousAmount)} to ${fmt(d.newAmount)}.`
      }
      return `Updated disbursement record ${d.reference ?? ''}.`
    }

    case 'ACTIVITY_LOGS_EXPORTED':
      return `Downloaded ${d.count ?? 0} activity log record${d.count === 1 ? '' : 's'} as a PDF (reference ${d.reference ?? 'N/A'}).`

    case 'MEMBER_ADDED':
      return `Added ${d.memberName ?? targetName ?? 'a member'} (${d.studentNumber ?? 'no student number'}) and emailed a link to set up the account.`
    case 'MEMBER_SETUP_LINK_SENT':
      return `Sent a new account setup link to ${d.memberName ?? targetName ?? 'a member'}${d.email ? ` at ${d.email}` : ''}.`
    case 'MEMBER_ACCOUNT_CLAIMED':
      return `${d.memberName ?? targetName ?? 'A member'} set up the account an officer added.`
    case 'MEMBER_ADD_UNDONE':
      return `Deleted ${d.memberName ?? 'a member'} (${d.studentNumber ?? 'no student number'}), who was added by an officer and hadn't set up the account.`

    case 'MEMBER_INFO_UPDATED':
      return `Updated ${d.memberName ?? targetName ?? 'a member'}'s details: ${(d.changes ?? []).map((c) => c.label).join(', ') || 'no changes'}.`

    case 'EVENT_STATUS_CHANGED':
      return d.automatic
        ? `"${d.title ?? 'An event'}" changed from ${d.from ?? 'N/A'} to ${d.to ?? 'N/A'} automatically, on its schedule.`
        : `Changed the status of "${d.title ?? 'an event'}" from ${d.from ?? 'N/A'} to ${d.to ?? 'N/A'}.`

    case 'DISBURSEMENT_TITLE_UPDATED':
      return `Renamed disbursement ${d.reference ?? ''} from "${d.from ?? 'N/A'}" to "${d.to ?? 'N/A'}" to match its event.`

    case 'DISBURSEMENT_ARCHIVED':
      return `Archived disbursement record ${d.reference ?? ''}.`

    case 'RETURN_FUND_CREATED':
      // Created automatically with its disbursement, at ₱0.
      if (Number(d.snapshot?.amount) === 0) {
        return `Opened return fund ${d.reference ?? ''}${d.disbursementReference ? ` for ${d.disbursementReference}` : ''}. Nothing returned yet.`
      }
      return `Returned ${fmt(d.snapshot?.amount) ?? 'N/A'} to the organization fund${d.disbursementReference ? ` (ref: ${d.disbursementReference})` : ''}.`

    case 'RETURN_FUND_UPDATED': {
      if (d.amountSpent && d.disbursementReference) {
        return `Recorded ${fmt(d.amountSpent)} spent on ${d.disbursementReference}; return fund ${d.reference ?? ''} updated from ${fmt(d.previousAmount)} to ${fmt(d.newAmount)}.`
      }
      if (d.previousAmount && d.newAmount && d.previousAmount !== d.newAmount) {
        return `Updated return fund ${d.reference ?? ''} amount from ${fmt(d.previousAmount)} to ${fmt(d.newAmount)}.`
      }
      return `Updated return fund record ${d.reference ?? ''}.`
    } 

    case 'RETURN_FUND_ARCHIVED':
      return `Archived return fund record ${d.reference ?? ''}.`
    
    case 'AUDIT_STATUS_UPDATED': {
      const from = STATUS_LABELS[d.previousStatus] ?? d.previousStatus ?? 'Pending'
      const to = STATUS_LABELS[d.newStatus] ?? d.newStatus ?? 'Pending'
      return `Audit status for ${d.displayId ?? d.reference ?? 'record'} updated from ${from} to ${to}.`
    }

    case 'AUDIT_CLEARED': {
      const from = STATUS_LABELS[d.previousStatus] ?? d.previousStatus ?? 'Pending'
      return `Audit status for ${d.displayId ?? d.reference ?? 'record'} updated from ${from} to Cleared. Marked as legitimate and correct.`
    }

    case 'USER_APPROVED':
      return `Approved member registration${d.memberName ? ` for ${d.memberName}` : targetName ? ` for ${targetName}` : ''}${d.via === 'MEMBERS_LIST' ? ' automatically (on the Members List)' : ''}.`

    case 'MEMBERS_LIST_UPDATED': {
      if (d.mode === 'remove') return 'Removed a student from the Members List.'
      const parts = [
        d.added ? `${d.added} added` : null,
        d.updated ? `${d.updated} updated` : null,
        d.removed ? `${d.removed} removed` : null,
      ].filter(Boolean).join(', ')
      return `${d.mode === 'replace' ? 'Replaced' : 'Updated'} the Members List${parts ? ` (${parts})` : ''}; ${d.approvedCount ?? 0} pending member${d.approvedCount === 1 ? '' : 's'} approved automatically.`
    }

    case 'USER_REJECTED':
      return `Rejected member registration${d.memberName ? ` for ${d.memberName}` : targetName ? ` for ${targetName}` : ''}.`

    case 'USER_REGISTERED':
      return 'New member registration submitted.'

    case 'EMAIL_VERIFIED':
      return 'Email address verified.'

    case 'OFFICER_ASSIGNED':
      return `Assigned ${d.roleName ?? d.role ?? 'officer'} role to ${d.memberName ?? targetName ?? 'member'}.`

    case 'OFFICER_REMOVED':
      return `Removed ${d.previousRoleName ?? d.previousRole ?? 'officer'} role from ${d.memberName ?? targetName ?? 'member'}.`

    case 'MEMBER_STATUS_CHANGED': {
      const from = d.previousStatus ?? '?'
      const to = d.newStatus ?? '?'
      const name = d.memberName ?? targetName
      return `Changed member status from ${from} to ${to}${name ? ` for ${name}` : ''}.${d.officerRoleRevoked ? ' Officer role automatically revoked.' : ''}`
    }

    case 'MEMBER_STATUS_AUTO_DEACTIVATED': {
      // Bulk case (semester advancement): details has a count + list of memberIds.
      if (d.count) {
        return `${d.count} member${d.count !== 1 ? 's' : ''} automatically set to Inactive due to unpaid dues for the last 2 semesters${d.triggeredBySemester ? ` (triggered by activating ${d.triggeredBySemester})` : ''}.`
      }
      // Single-member case (triggered by a payment action, if ever applicable).
      const name = d.memberName ?? targetName
      return `Member${name ? ` ${name}` : ''} automatically set to Inactive due to unpaid dues for the last 2 semesters.`
    }

    case 'MEMBER_STATUS_AUTO_REACTIVATED': {
      if (d.count) {
        return `${d.count} member${d.count !== 1 ? 's' : ''} automatically set back to Active after settling unpaid dues${d.triggeredBySemester ? ` (triggered by activating ${d.triggeredBySemester})` : ''}.`
      }
      const name = d.memberName ?? targetName
      return `Member${name ? ` ${name}` : ''} automatically set back to Active after settling unpaid dues${d.triggeredByPaymentId ? ` (payment #${d.triggeredByPaymentId})` : ''}.`
    }

    case 'NEXT_SEMESTER_ACTIVATED': {
      const balance = fmt(d.carriedBalance)
      return `Activated ${d.nextSemester ?? 'next semester'}.${balance && parseFloat(d.carriedBalance) > 0 ? ` Carried over ${balance} as beginning balance.` : ''}`
    }

    case 'SCHOOL_YEAR_ADVANCED': {
      const balance = fmt(d.carriedBalance)
      const parts = [`Activated ${d.nextSemester ?? 'new school year'}.`]
      if (d.membersPromoted) parts.push(`${d.membersPromoted} member${d.membersPromoted !== 1 ? 's' : ''} promoted.`)
      if (d.membersGraduated) parts.push(`${d.membersGraduated} member${d.membersGraduated !== 1 ? 's' : ''} graduated.`)
      if (balance && parseFloat(d.carriedBalance) > 0) parts.push(`Carried over ${balance} as beginning balance.`)
      return parts.join(' ')
    }

    case 'ADVISER_INVITED':
      return `Invited ${d.name ?? d.email ?? 'someone'} to join as ${d.title ?? 'Adviser'}.`
    case 'ADVISER_INVITE_RESENT':
      return `Resent the ${d.title ?? 'Adviser'} invitation to ${d.email ?? 'the invitee'}.`
    case 'ADVISER_INVITE_REVOKED':
      return `Revoked the ${d.title ?? 'Adviser'} invitation for ${d.email ?? 'the invitee'}.`
    case 'ADVISER_JOINED':
      return `${d.name ?? 'An adviser'} accepted the invitation and joined as ${d.title ?? 'Adviser'}.`
    case 'ADVISER_DEACTIVATED':
      return `Deactivated ${d.title ?? 'Adviser'} ${d.name ?? targetName ?? ''}.`.replace(/s+./, '.')
    case 'ADVISER_REACTIVATED':
      return `Reactivated ${d.title ?? 'Adviser'} ${d.name ?? targetName ?? ''}.`.replace(/s+./, '.')
    case 'ADVISER_TITLE_CHANGED':
      return `Changed ${d.name ?? targetName ?? 'an adviser'} from ${d.from ?? '?'} to ${d.to ?? '?'}.`

    case 'LOGIN_SUCCESS':  return 'Logged in successfully.'
    case 'LOGOUT':         return 'Logged out.'
    case 'LOGIN_FAILED':   return `Failed login attempt${d.attempt ? ` (attempt ${d.attempt})` : ''}.`
    case 'ACCOUNT_LOCKED': return 'Account temporarily locked due to multiple failed login attempts.'
    case 'PASSWORD_RESET': return 'Password reset successfully.'

    default:
      return AUDIT_ACTION_LABELS[action] ?? action
  }
}

module.exports = { listAuditLogs, exportAuditLogs, buildDescription, MAX_EXPORT_ROWS }