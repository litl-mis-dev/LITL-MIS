const prisma = require('../lib/prisma')
const { LIMITS } = require('../utils/validators')
const { logError } = require('../utils/logger')
const { writeAuditLog } = require('../utils/auditLog')
const { AUDIT_ACTIONS } = require('../utils/auditActions')
const { OFFICER_ROLES: OFFICER_ROLE_LIST, NON_MEMBER_ROLES, DEVELOPER_ROLE } = require('../utils/roles')
const { ensureEventCertificationFolder } = require('./certification.controller')
const {
  notifyEventCreated, notifyEventStatusChanged,
  notifyEventUpdated, notifyEventAccessGrantedToMembers,
} = require('../services/notification.service')
const { emitToAll, emitToOfficers } = require('../realtime/socket')
const { validateScheduleDate, validateScheduleTime } = require('../utils/schedule')
const { RETURNS_SUMMARY_INCLUDE, summarizeReturns } = require('../services/calculations.service')
const { statusChangeError, applyScheduledStatuses, startsLater } = require('../services/eventStatus.service')
const { diffChanges } = require('../utils/changes')

// What an event edit changed, for its edit history (status changes are logged
// on their own; a new linked disbursement shows as the budget change).
const formatAccess = (v) => { try { return JSON.parse(v).join(', ') } catch { return v } }
const EVENT_FIELDS = {
  title: 'Title', date: 'Date', time: 'Time', location: 'Location', proponent: 'Proponent',
  description: 'Description', access: { label: 'Access', format: formatAccess },
  googleFormUrl: 'Google Form', budget: { label: 'Budget', format: (v) => (v == null ? v : Number(v).toFixed(2)) },
}
const { buildMemberQrText, parseMemberQrText, INVALID_MEMBER_QR_MESSAGE } = require('../utils/memberQr')

// ── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_TO_LABEL = {
  COMING_SOON: 'Coming soon',
  OPEN:        'Open',
  CLOSED:      'Closed',
  CANCELLED:   'Cancelled',
}

const LABEL_TO_STATUS = {
  'Coming soon': 'COMING_SOON',
  'Open':        'OPEN',
  'Closed':      'CLOSED',
  'Cancelled':   'CANCELLED',
}

// The disbursement funding an event, with what is needed for its budget.
const EVENT_INCLUDE = {
  _count: { select: { attendances: true } },
  disbursement: {
    select: { id: true, reference: true, titleOfActivities: true, amount: true, ...RETURNS_SUMMARY_INCLUDE },
  },
}

// An event funded by a disbursement shows that disbursement's amount spent as
// its budget, so recording the amount spent updates it too. Events from
// before budgets were linked keep the amount typed in.
function eventBudget(event) {
  if (event.disbursement) return summarizeReturns(event.disbursement).amountSpent
  return event.budget == null ? null : event.budget.toFixed(2)
}

// Only officers see which disbursement funds an event; members see the budget.
function formatEvent(event, { withDisbursement = false } = {}) {
  return {
    id:           event.id,
    title:        event.title,
    date:         event.date,
    time:         event.time,
    location:     event.location,
    Proponent:    event.proponent,   // capital P — matches frontend field name
    description:  event.description,
    status:       STATUS_TO_LABEL[event.status] ?? event.status,
    access:       JSON.parse(event.access || '[]'),
    hasGoogleForm: event.hasGoogleForm,
    googleFormUrl: event.googleFormUrl ?? '',
    createdAt:    event.createdAt,
    budget:       eventBudget(event),
    attendanceCount: event._count?.attendances ?? 0,
    ...(withDisbursement && {
      disbursementId: event.disbursementId ?? null,
      disbursement: event.disbursement && {
        id:          event.disbursement.id,
        reference:   event.disbursement.reference,
        title:       event.disbursement.titleOfActivities,
        amountSpent: summarizeReturns(event.disbursement).amountSpent,
      },
    }),
  }
}

// Returns { absent: true } when the request leaves the link alone, { value }
// with the disbursement ID or null (no disbursement yet), or { error }.
function parseDisbursementId(raw) {
  if (raw === undefined) return { absent: true }
  if (raw === null || raw === '') return { value: null }
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) return { error: 'Choose a valid disbursement.' }
  return { value: id }
}

// A disbursement funds one event, and only one from the current school year
// can be newly chosen. Returns an error message, or null when it's allowed.
async function disbursementUnavailableReason(disbursementId, eventId = null) {
  const disbursement = await prisma.disbursement.findUnique({
    where: { id: disbursementId },
    include: { semester: { select: { schoolYear: true } }, event: { select: { id: true, title: true } } },
  })
  if (!disbursement || disbursement.isArchived) return 'That disbursement is not available.'
  if (disbursement.event && disbursement.event.id !== eventId) {
    return `That disbursement already funds the event "${disbursement.event.title}".`
  }
  if (disbursement.event) return null // already this event's
  const activeSemester = await prisma.semester.findFirst({ where: { isActive: true }, select: { schoolYear: true } })
  if (!activeSemester || disbursement.semester.schoolYear !== activeSemester.schoolYear) {
    return 'Only disbursements from the current school year can be chosen.'
  }
  return null
}

// A funded event's title is also its disbursement's Title of Activity, so it
// follows the same length rule as on the disbursement form.
// Longest text each event field takes (as on the event form).
const EVENT_TEXT_LIMITS = [
  ['title', 'Event title', LIMITS.eventTitle], ['proponent', 'Proponent', LIMITS.proponent], ['location', 'Location', LIMITS.eventLocation],
  ['description', 'Description', LIMITS.eventDescription], ['googleFormUrl', 'Google Form URL', LIMITS.url],
]
function eventTextError(fields) {
  for (const [key, label, max] of EVENT_TEXT_LIMITS) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim().length > max) return `${label} must not exceed ${max} characters.`
  }
  return null
}

function linkedTitleError(title) {
  const length = title.trim().length
  if (length < 2) return 'Event title must be at least 2 characters.'
  if (length > LIMITS.disbursementField) return `Event title must not exceed ${LIMITS.disbursementField} characters.`
  return null
}

// An event and the disbursement funding it share one title: when they
// differ after a save, the event's title becomes the disbursement's Title of
// Activity. The rename is its own ledger entry, so the hash chain knows it
// came from here and not from a direct database edit.
async function syncDisbursementTitle(event, actorId) {
  const disbursement = event.disbursement
  if (!disbursement || disbursement.titleOfActivities === event.title) return event

  await prisma.disbursement.update({ where: { id: disbursement.id }, data: { titleOfActivities: event.title } })
  await writeAuditLog({
    actorId,
    action: AUDIT_ACTIONS.DISBURSEMENT_TITLE_UPDATED,
    entity: { type: 'disbursement', id: disbursement.id },
    details: {
      disbursementId: disbursement.id,
      reference: disbursement.reference,
      eventId: event.id,
      from: disbursement.titleOfActivities,
      to: event.title,
    },
  })
  emitToOfficers('disbursement:changed', { disbursementId: disbursement.id, action: 'updated' })
  return { ...event, disbursement: { ...disbursement, titleOfActivities: event.title } }
}

const isDisbursementTaken = (err) => err?.code === 'P2002' && String(err.meta?.target ?? '').includes('disbursementId')

// Events are listed by status — Open, Coming soon, Closed, Cancelled — and
// by date and time (soonest first) within the same status.
const STATUS_SORT_ORDER = { OPEN: 0, COMING_SOON: 1, CLOSED: 2, CANCELLED: 3 }

function compareEvents(a, b) {
  return (STATUS_SORT_ORDER[a.status] ?? 99) - (STATUS_SORT_ORDER[b.status] ?? 99)
    || a.date.localeCompare(b.date)
    || a.time.localeCompare(b.time)
    || a.id - b.id
}

const MAX_BUDGET = 99999999.99 // DECIMAL(10, 2)

// Returns { value } with the budget as a 2-decimal string, or { error }.
function parseBudget(raw) {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  if (!/^\d+(\.\d{1,2})?$/.test(text)) {
    return { error: 'Budget must be a number with up to 2 decimal places.' }
  }
  const amount = Number(text)
  if (amount > MAX_BUDGET) return { error: 'Budget is too large.' }
  return { value: amount.toFixed(2) }
}

// Brings statuses up to date before events are shown, so they are right even
// if the scheduled job hasn't run yet (e.g. just after the server started).
function applySchedule() {
  return applyScheduledStatuses().catch((err) => logError('Apply event schedule', err))
}

async function resolveAccessTier(userId, effectiveRole) {
  if (effectiveRole === 'MEMBER') return 'MEMBER'
  if (OFFICER_ROLE_LIST.includes(effectiveRole)) return 'OFFICER'
  return 'NONE'
}


// ── List events ───────────────────────────────────────────────────────────────
// Members see only events that include "Members" in their access list.
// Officers see all events.

const listEvents = async (req, res) => {
  try {
    await applySchedule()
    const tier = await resolveAccessTier(req.user.id, req.user.effectiveRole)

    const events = await prisma.event.findMany({
      where: tier === 'OFFICER'
        ? { isArchived: false }
        : { isArchived: false, access: { contains: '"Members"' } },
      include: EVENT_INCLUDE,
    })

    const withDisbursement = tier === 'OFFICER'
    return res.json({ events: events.sort(compareEvents).map((e) => formatEvent(e, { withDisbursement })) })
  } catch (err) {
    logError('List events', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

const getEvent = async (req, res) => {
  try {
    await applySchedule()
    const id   = Number(req.params.id)
    const tier = await resolveAccessTier(req.user.id, req.user.effectiveRole)

    const event = await prisma.event.findUnique({
      where: { id },
      include: EVENT_INCLUDE
    })

    if (!event || event.isArchived) {
      return res.status(404).json({ message: 'Event not found.' })
    }

    if (tier !== 'OFFICER') {
      const access = JSON.parse(event.access || '[]')
      if (!access.includes('Members')) {
        return res.status(403).json({ message: 'You do not have access to this event.' })
      }
    }

    return res.json({ event: formatEvent(event, { withDisbursement: tier === 'OFFICER' }) })
  } catch (err) {
    logError('Get event', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Create event ──────────────────────────────────────────────────────────────

const createEvent = async (req, res) => {
  try {
    const {
      title, date, time, location,
      Proponent: proponent,
      description, status, access, hasGoogleForm, googleFormUrl, budget, disbursementId
    } = req.body

    if (!title?.trim() || !date || !time || !location?.trim() || !proponent?.trim() || !description?.trim()) {
      return res.status(400).json({ message: 'All required fields must be filled.' })
    }
    const textError = eventTextError({ title, proponent, location, description, googleFormUrl })
    if (textError) return res.status(400).json({ message: textError })

    const scheduleError = validateScheduleDate(date) || validateScheduleTime(time)
    if (scheduleError) return res.status(400).json({ message: scheduleError })

    // The budget comes from the chosen disbursement, or is "Not set" until
    // one is chosen. A typed budget is still accepted from older clients.
    const parsedDisbursement = parseDisbursementId(disbursementId)
    if (parsedDisbursement.error) return res.status(400).json({ message: parsedDisbursement.error })
    const linkedDisbursementId = parsedDisbursement.value ?? null
    if (linkedDisbursementId) {
      const reason = await disbursementUnavailableReason(linkedDisbursementId) || linkedTitleError(title)
      if (reason) return res.status(400).json({ message: reason })
    }
    let parsedBudget = { value: null }
    if (!linkedDisbursementId && budget !== undefined && budget !== null && budget !== '') {
      parsedBudget = parseBudget(budget)
      if (parsedBudget.error) return res.status(400).json({ message: parsedBudget.error })
    }

    if (!Array.isArray(access) || access.length === 0) {
      return res.status(400).json({ message: 'At least one access group must be selected.' })
    }

    // A new event starts Coming soon (it opens on its schedule) or Open.
    const initialStatus = status ? LABEL_TO_STATUS[status] : 'COMING_SOON'
    if (initialStatus !== 'COMING_SOON' && initialStatus !== 'OPEN') {
      return res.status(400).json({ message: 'A new event starts as Coming soon or Open.' })
    }

    const created = await prisma.event.create({
      data: {
        title:        title.trim(),
        date,
        time,
        location:     location.trim(),
        proponent:    proponent.trim(),
        description:  description.trim(),
        status:       initialStatus,
        access:       JSON.stringify(access),
        hasGoogleForm: Boolean(hasGoogleForm),
        googleFormUrl: hasGoogleForm ? (googleFormUrl?.trim() || null) : null,
        budget:        parsedBudget.value,
        disbursementId: linkedDisbursementId,
        createdById:   req.user.id,
      },
      include: EVENT_INCLUDE
    })
    const event = await syncDisbursementTitle(created, req.user.id)

    await writeAuditLog({
      actorId: req.user.id,
      action: AUDIT_ACTIONS.EVENT_CREATED,
      entity: { type: 'event', id: event.id },
      details: { eventId: event.id, title: event.title }
    })

    // Auto-create this event's certification folder under the current
    // academic year's archive — officers never create this by hand. Made
    // before the notifications start, so it isn't competing with them for a
    // database connection; if it still fails, opening Certification makes it.
    await ensureEventCertificationFolder(event, req.user.id).catch((err) => {
      logError('Auto-create event certification folder', err)
    })

    notifyEventCreated(event).catch((err) => logError('Notify event created', err))

    emitToAll('event:changed', { eventId: event.id, action: 'created' })
    applySchedule() // opens it right away if its start time has already come

    return res.status(201).json({ message: 'Event created.', event: formatEvent(event, { withDisbursement: true }) })
  } catch (err) {
    if (isDisbursementTaken(err)) {
      return res.status(409).json({ message: 'That disbursement was just chosen for another event. Choose another.' })
    }
    logError('Create event', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Update event ──────────────────────────────────────────────────────────────
const updateEvent = async (req, res) => {
  try {
    const id = Number(req.params.id)
    const existing = await prisma.event.findUnique({ where: { id } })
    if (!existing || existing.isArchived) {
      return res.status(404).json({ message: 'Event not found.' })
    }

    const {
      title, date, time, location,
      Proponent: proponent,
      description, status, access, hasGoogleForm, googleFormUrl, budget, disbursementId
    } = req.body

    if (Array.isArray(access) && access.length === 0) {
      return res.status(400).json({ message: 'At least one access group must be selected.' })
    }
    const textError = eventTextError({ title, proponent, location, description, googleFormUrl })
    if (textError) return res.status(400).json({ message: textError })

    // Final statuses can't change; the rest can go back (services/eventStatus.service.js).
    let nextStatus = existing.status
    if (status !== undefined && status !== null && status !== '') {
      nextStatus = LABEL_TO_STATUS[status]
      if (!nextStatus) return res.status(400).json({ message: 'Choose a valid status.' })
      const statusError = statusChangeError(existing.status, nextStatus)
      if (statusError) return res.status(400).json({ message: statusError })
    }

    // The schedule decides when an event opens and closes, so it can only be
    // changed while the event is (or goes back to) Coming soon.
    const reschedules = (date && date !== existing.date) || (time && time !== existing.time)
    if (reschedules && existing.status !== 'COMING_SOON' && nextStatus !== 'COMING_SOON') {
      return res.status(400).json({ message: 'The date and time can only be changed while the event is Coming soon.' })
    }
    // Back to Coming soon only with a start that is still ahead; otherwise the
    // schedule would open it again within a minute.
    if (existing.status === 'OPEN' && nextStatus === 'COMING_SOON' && !startsLater(date || existing.date, time || existing.time)) {
      return res.status(400).json({ message: 'To move this event back to Coming soon, set its date or time to later than now.' })
    }

    // Only a changed date/time is checked, so an event whose date has passed
    // can still be edited without being rescheduled.
    if (date && date !== existing.date) {
      const dateError = validateScheduleDate(date)
      if (dateError) return res.status(400).json({ message: dateError })
    }
    if (time && time !== existing.time) {
      const timeError = validateScheduleTime(time)
      if (timeError) return res.status(400).json({ message: timeError })
    }

    let budgetValue
    if (budget !== undefined && budget !== null && budget !== '') {
      const parsedBudget = parseBudget(budget)
      if (parsedBudget.error) return res.status(400).json({ message: parsedBudget.error })
      budgetValue = parsedBudget.value
    } else if (existing.budget != null && budget !== undefined) {
      return res.status(400).json({ message: 'Budget is required.' })
    }

    const parsedDisbursement = parseDisbursementId(disbursementId)
    if (parsedDisbursement.error) return res.status(400).json({ message: parsedDisbursement.error })
    if (parsedDisbursement.value) {
      const reason = await disbursementUnavailableReason(parsedDisbursement.value, id)
      if (reason) return res.status(400).json({ message: reason })
    }
    const staysLinked = parsedDisbursement.absent ? existing.disbursementId : parsedDisbursement.value
    if (staysLinked) {
      const titleError = linkedTitleError(title?.trim() || existing.title)
      if (titleError) return res.status(400).json({ message: titleError })
    }

    const saved = await prisma.event.update({
      where: { id },
      data: {
        ...(title        && { title: title.trim() }),
        ...(date         && { date }),
        ...(time         && { time }),
        ...(location     && { location: location.trim() }),
        ...(proponent    && { proponent: proponent.trim() }),
        ...(description  && { description: description.trim() }),
        ...(nextStatus !== existing.status && { status: nextStatus }),
        ...(access       && { access: JSON.stringify(access) }),
        ...(hasGoogleForm !== undefined && { hasGoogleForm: Boolean(hasGoogleForm) }),
        googleFormUrl: hasGoogleForm ? (googleFormUrl?.trim() || null) : null,
        ...(budgetValue !== undefined && { budget: budgetValue }),
        ...(!parsedDisbursement.absent && { disbursementId: parsedDisbursement.value }),
      },
      include: EVENT_INCLUDE
    })
    const updated = await syncDisbursementTitle(saved, req.user.id)

    await writeAuditLog({
      actorId: req.user.id,
      action: AUDIT_ACTIONS.EVENT_UPDATED,
      entity: { type: 'event', id },
      details: { eventId: id, title: updated.title, changes: diffChanges(existing, updated, EVENT_FIELDS) }
    })

    if (existing.status !== updated.status) {
      await writeAuditLog({
        actorId: req.user.id,
        action: AUDIT_ACTIONS.EVENT_STATUS_CHANGED,
        entity: { type: 'event', id },
        details: {
          eventId: id, title: updated.title, automatic: false,
          from: STATUS_TO_LABEL[existing.status], to: STATUS_TO_LABEL[updated.status],
        }
      })
    }

    // ── Notification diffing — based on the ACTUAL persisted before/after
    // values, never on whether a field happened to be present in the
    // request body. This guarantees no notification fires for a field that
    // didn't really change.
    const statusChanged = existing.status !== updated.status
    if (statusChanged) {
      notifyEventStatusChanged(
        updated,
        STATUS_TO_LABEL[existing.status] ?? existing.status,
        STATUS_TO_LABEL[updated.status] ?? updated.status
      ).catch((err) => logError('Notify event status changed', err))
    }

    const infoChanges = {}
    if (existing.date !== updated.date) infoChanges.date = { from: existing.date, to: updated.date }
    if (existing.time !== updated.time) infoChanges.time = { from: existing.time, to: updated.time }
    if (existing.location !== updated.location) infoChanges.location = { from: existing.location, to: updated.location }

    if (Object.keys(infoChanges).length > 0) {
      notifyEventUpdated(updated, infoChanges).catch((err) => logError('Notify event updated', err))
    }

    // Members newly granted access (event previously wasn't visible to
    // members, now it is) get an "event available" notice. Officers are
    // deliberately NOT re-notified here — they already received the
    // event-created notification regardless of access.
    const previousAccess = JSON.parse(existing.access || '[]')
    const newAccess = JSON.parse(updated.access || '[]')
    const membersNewlyGranted = !previousAccess.includes('Members') && newAccess.includes('Members')

    if (membersNewlyGranted) {
      notifyEventAccessGrantedToMembers(updated).catch((err) => logError('Notify event access granted', err))
    }

    emitToAll('event:changed', { eventId: id, action: 'updated' })
    applySchedule() // a rescheduled event opens right away if its time has come

    return res.json({ message: 'Event updated.', event: formatEvent(updated, { withDisbursement: true }) })
  } catch (err) {
    if (isDisbursementTaken(err)) {
      return res.status(409).json({ message: 'That disbursement was just chosen for another event. Choose another.' })
    }
    logError('Update event', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Disbursements an event can be funded by ──────────────────────────────────
// GET /events/available-disbursements?eventId=… — for the Budget dropdown.
// Needs Event EDIT, not Financial access, so it returns only what the
// dropdown shows: no signatories or other financial details.
const listAvailableDisbursements = async (req, res) => {
  try {
    const eventId = req.query.eventId ? Number(req.query.eventId) : null
    if (eventId !== null && (!Number.isInteger(eventId) || eventId <= 0)) {
      return res.status(400).json({ message: 'Invalid event.' })
    }
    const activeSemester = await prisma.semester.findFirst({ where: { isActive: true }, select: { schoolYear: true } })
    if (!activeSemester) return res.json({ disbursements: [] })

    const disbursements = await prisma.disbursement.findMany({
      where: {
        isArchived: false,
        OR: [
          { semester: { schoolYear: activeSemester.schoolYear }, event: { is: null } },
          ...(eventId ? [{ event: { is: { id: eventId } } }] : []),
        ],
      },
      select: { id: true, reference: true, titleOfActivities: true, amount: true, ...RETURNS_SUMMARY_INCLUDE },
      orderBy: { createdAt: 'desc' },
    })

    return res.json({
      disbursements: disbursements.map((d) => ({
        id:          d.id,
        reference:   d.reference,
        title:       d.titleOfActivities,
        amountSpent: summarizeReturns(d).amountSpent,
      })),
    })
  } catch (err) {
    logError('List available disbursements', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Archive event (soft delete) ───────────────────────────────────────────────

const archiveEvent = async (req, res) => {
  try {
    const id = Number(req.params.id)
    const event = await prisma.event.findUnique({ where: { id } })
    if (!event || event.isArchived) {
      return res.status(404).json({ message: 'Event not found.' })
    }
    // Only an event that hasn't happened can be deleted: an Open event is
    // taking attendance, and a Closed one keeps its record. The Delete button
    // is unavailable for both; this stops a direct request too.
    if (event.status === 'OPEN') {
      return res.status(400).json({ message: 'This event is open, so it can\'t be deleted. Change its status to Cancelled if it won\'t happen.' })
    }
    if (event.status === 'CLOSED') {
      return res.status(400).json({ message: 'This event has ended, so it can\'t be deleted.' })
    }

    // A deleted event lets go of its disbursement, so another event can be
    // funded by it. The Activity Log keeps which one it was.
    await prisma.event.update({ where: { id }, data: { isArchived: true, disbursementId: null } })

    await writeAuditLog({
      actorId: req.user.id,
      action: AUDIT_ACTIONS.EVENT_ARCHIVED,
      details: { eventId: id, title: event.title, ...(event.disbursementId && { disbursementId: event.disbursementId }) }
    })

    emitToAll('event:changed', { eventId: id, action: 'archived' })
    if (event.disbursementId) emitToOfficers('disbursement:changed', { disbursementId: event.disbursementId, action: 'updated' })

    return res.json({ message: 'Event archived.' })
  } catch (err) {
    logError('Archive event', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Record QR attendance ──────────────────────────────────────────────────────

const recordAttendance = async (req, res) => {
  try {
    const eventId = Number(req.params.id)
    const { qrCode } = req.body

    if (!qrCode?.trim()) {
      return res.status(400).json({ message: 'QR code is required.' })
    }

    const event = await prisma.event.findUnique({ where: { id: eventId } })
    if (!event || event.isArchived) {
      return res.status(404).json({ message: 'Event not found.' })
    }

    // Only a QR made by this system checks anyone in: a homemade or edited
    // code fails the signature check (utils/memberQr.js).
    const scanned = parseMemberQrText(qrCode)
    if (scanned.error) {
      return res.status(400).json({ message: INVALID_MEMBER_QR_MESSAGE })
    }
    const member = await prisma.member.findUnique({
      where: { id: scanned.memberId },
      select: {
        id: true, firstName: true, middleName: true, lastName: true, suffix: true,
        yearLevel: true, section: true, avatar: true,
        user: { select: { id: true, role: true, studentNumber: true, password: true } }
      }
    })
    if (!member) {
      return res.status(400).json({ message: INVALID_MEMBER_QR_MESSAGE })
    }
    // Added by the President or VP: check-in waits until they set up the account.
    if (member.user.password === null) {
      return res.status(400).json({ message: 'This member hasn\'t set up their account yet, so they can\'t be checked in.' })
    }
    // Advisers are not members — they can't be checked in as attendees.
    if (NON_MEMBER_ROLES.includes(member.user.role)) {
      return res.status(400).json({ message: 'Advisers are not members and cannot be checked in as attendees.' })
    }
    if (member.user.role === DEVELOPER_ROLE) {
      return res.status(400).json({ message: 'The Developer account is not a member and cannot be checked in.' })
    }

    // One check-in per member: each member has exactly one valid code, so
    // @@unique([eventId, qrCode]) also catches a repeat at DB level. A
    // check-in saved before codes were signed ("Full Name\nStudentNumber")
    // counts too.
    const memberQr = buildMemberQrText(member.id)
    const existing = await prisma.eventAttendance.findFirst({
      where: {
        eventId,
        OR: [{ qrCode: memberQr }, { qrCode: { endsWith: `\n${member.user.studentNumber}` } }]
      }
    })
    if (existing) {
      return res.status(409).json({ message: 'This QR code is already checked in for this event.' })
    }

    const attendance = await prisma.eventAttendance.create({
      data: { eventId, qrCode: memberQr }
    })

    const memberName = [member.firstName, member.middleName, member.lastName, member.suffix].filter(Boolean).join(' ')
    await writeAuditLog({
      actorId: req.user.id,
      action: AUDIT_ACTIONS.ATTENDANCE_RECORDED,
      details: { eventId, eventTitle: event.title, memberId: member.id, memberName, studentNumber: member.user.studentNumber }
    })

    emitToOfficers('attendance:changed', { eventId })

    // Name and photo, so the officer can see the card belongs to the person
    // holding it (a signed QR can still be screenshotted and lent).
    return res.status(201).json({
      message: 'Attendance recorded.',
      attendance,
      member: {
        userId: member.user.id,
        name: memberName,
        studentNumber: member.user.studentNumber,
        yearLevel: member.yearLevel,
        section: member.section,
        avatar: member.avatar
      }
    })
  } catch (err) {
    if (err.code === 'P2002') {
      return res.status(409).json({ message: 'This QR code is already checked in for this event.' })
    }
    logError('Record attendance', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

// ── Get attendance list ───────────────────────────────────────────────────────

const getAttendance = async (req, res) => {
  try {
    const eventId = Number(req.params.id)
    const event = await prisma.event.findUnique({ where: { id: eventId } })
    if (!event || event.isArchived) {
      return res.status(404).json({ message: 'Event not found.' })
    }

    const attendances = await prisma.eventAttendance.findMany({
      where: { eventId },
      orderBy: { checkedInAt: 'desc' }
    })

    // Each qrCode is a signed member code (utils/memberQr.js). Check-ins
    // saved before codes were signed hold "Full Name\nStudentNumber" and are
    // matched by that student number.
    const studentNumberOf = (qrCode) => {
      const lines = qrCode.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean)
      return lines[lines.length - 1] ?? null
    }
    const memberIdOf = (qrCode) => parseMemberQrText(qrCode).memberId ?? null
    const memberIds = [...new Set(attendances.map((a) => memberIdOf(a.qrCode)).filter(Boolean))]
    const studentNumbers = [...new Set(attendances.filter((a) => !memberIdOf(a.qrCode)).map((a) => studentNumberOf(a.qrCode)).filter(Boolean))]

    const MEMBER_FIELDS = { firstName: true, middleName: true, lastName: true, suffix: true, yearLevel: true, section: true }
    const [signedMembers, users] = await Promise.all([
      memberIds.length === 0 ? [] : prisma.member.findMany({
        where: { id: { in: memberIds } },
        select: { id: true, ...MEMBER_FIELDS, user: { select: { studentNumber: true } } }
      }),
      studentNumbers.length === 0 ? [] : prisma.user.findMany({
        where: { studentNumber: { in: studentNumbers } },
        select: { studentNumber: true, member: { select: MEMBER_FIELDS } }
      }),
    ])
    const memberById = new Map(signedMembers.map((m) => [m.id, { studentNumber: m.user.studentNumber, member: m }]))
    const userByStudentNumber = new Map(users.map((u) => [u.studentNumber, u]))

    const enriched = attendances.map((a) => {
      const memberId = memberIdOf(a.qrCode)
      const user = memberId ? memberById.get(memberId) : userByStudentNumber.get(studentNumberOf(a.qrCode))
      let member = null
      if (user?.member) {
        const m = user.member
        member = {
          studentNumber: user.studentNumber,
          name: [m.firstName, m.middleName, m.lastName, m.suffix].filter(Boolean).join(' '),
          yearLevel: m.yearLevel,
          section: m.section
        }
      }
      return { ...a, member }
    })

    // Sort by Year, then Section, then alphabetically by Name. Unresolved
    // scans (no matching member) sort last so the identifiable, ordered
    // attendees are never pushed down by raw QR codes.
    enriched.sort((a, b) => {
      if (!a.member && !b.member) return 0
      if (!a.member) return 1
      if (!b.member) return -1

      const yearCompare = String(a.member.yearLevel || '').localeCompare(String(b.member.yearLevel || ''))
      if (yearCompare !== 0) return yearCompare

      const sectionCompare = String(a.member.section || '').localeCompare(String(b.member.section || ''))
      if (sectionCompare !== 0) return sectionCompare

      return String(a.member.name || '').localeCompare(String(b.member.name || ''))
    })

    return res.json({ attendances: enriched })
  } catch (err) {
    logError('Get attendance', err)
    return res.status(500).json({ message: 'Something went wrong.' })
  }
}

module.exports = { listEvents, getEvent, createEvent, updateEvent, archiveEvent, recordAttendance, getAttendance, listAvailableDisbursements }