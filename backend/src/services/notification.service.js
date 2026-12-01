const prisma = require('../lib/prisma')
const { logError } = require('../utils/logger')
const { emitToUser } = require('../realtime/socket')
const { sendPushToUser } = require('./push.service')
const { loadPermissions } = require('./permissions.service')
const { OFFICER_ROLES } = require('../utils/roles')
const { todayInOrgTimezone, nextDateString, hourInOrgTimezone } = require('../utils/schedule')
const { LIMITS } = require('../utils/validators')

// ── Low-level helpers ───────────────────────────────────────────────────────

// Identifies a notification's popup on the device: one per notification, or
// one per group for grouped ones, so a repeat replaces it instead of stacking.
function pushTag(notification) {
  return notification.groupKey ? `group:${notification.groupKey}` : `notification:${notification.id}`
}

// A title fits its column: titles built around an event or announcement
// title ("Reminder: … is tomorrow") are shortened with "…" when needed.
function fitTitle(title) {
  const text = String(title ?? '')
  return text.length <= LIMITS.notificationTitle ? text : `${text.slice(0, LIMITS.notificationTitle - 1).trimEnd()}…`
}

// `awaitPush` waits for the push to be sent, so a batch of users finishes
// (database work included) before the next one starts.
async function createNotification({ userId, type, title: rawTitle, message, link = null, groupKey = null }, { awaitPush = false } = {}) {
  const title = fitTitle(rawTitle)
  const notification = await prisma.notification.create({
    data: { userId, type, title, message, link, groupKey },
  })

  emitToUser(userId, 'notification:new', notification)
  const push = sendPushToUser(userId, { title, message, link, tag: pushTag(notification) }).catch((err) =>
    logError('Push dispatch', err)
  )
  if (awaitPush) await push

  return notification
}

// Users are notified this many at a time. Notifying everyone at once (a write
// and a push lookup per user, all in parallel) ran the database out of
// connections and lost notifications for the rest.
const NOTIFY_BATCH_SIZE = 25

async function createNotificationForUsers(userIds, data) {
  for (let i = 0; i < userIds.length; i += NOTIFY_BATCH_SIZE) {
    const batch = userIds.slice(i, i + NOTIFY_BATCH_SIZE)
    const results = await Promise.allSettled(
      batch.map((userId) => createNotification({ ...data, userId }, { awaitPush: true }))
    )
    // One user's failure must not stop everyone after them.
    results.forEach((result, j) => {
      if (result.status === 'rejected') logError('Create notification', result.reason, { userId: batch[j] })
    })
  }
}

async function getUserIdsWithModuleAccess(module, level = 'EDIT') {
  const map = await loadPermissions()
  const RANK = { NONE: 0, VIEW: 1, EDIT: 2 }
  const eligibleRoles = Object.keys(map).filter(
    (role) => RANK[map[role]?.[module] ?? 'NONE'] >= RANK[level]
  )
  if (eligibleRoles.length === 0) return []

  const users = await prisma.user.findMany({
    where: { role: { in: eligibleRoles }, status: 'APPROVED' },
    select: { id: true },
  })
  return users.map((u) => u.id)
}

// ── Member notifications ────────────────────────────────────────────────────

async function notifyRegistrationApproved(userId, memberName) {
  return createNotification({
    userId,
    type: 'REGISTRATION_APPROVED',
    title: 'Registration Approved',
    message: memberName
      ? `Congratulations, ${memberName}. Your membership registration has been approved, and your account is now active.`
      : 'Your membership registration has been approved, and your account is now active.',
    link: '/members',
  })
}

async function notifyRegistrationRejected(userId, memberName) {
  return createNotification({
    userId,
    type: 'REGISTRATION_REJECTED',
    title: 'Registration Not Approved',
    message: 'Your membership registration was not approved. Please contact an officer for further assistance.',
    link: '/',
  })
}

// ── Shared audience helpers ─────────────────────────────────────────────────

function parseAccess(access) {
  return typeof access === 'string' ? JSON.parse(access || '[]') : (access || [])
}

// "Officer" here means the same broad definition used everywhere else in the
// app (utils/roles.js) — every role except MEMBER. Event notifications go to
// ALL officers unconditionally; this is intentionally separate from the
// RBAC/access checks used for view permissions.
async function getApprovedOfficerIds() {
  const officers = await prisma.user.findMany({
    where: { role: { in: OFFICER_ROLES }, status: 'APPROVED' },
    select: { id: true },
  })
  return officers.map((o) => o.id)
}

async function getApprovedMemberIds() {
  const members = await prisma.user.findMany({
    where: { role: 'MEMBER', status: 'APPROVED' },
    select: { id: true },
  })
  return members.map((m) => m.id)
}

function formatDateLabel(dateStr) {
  if (!dateStr) return dateStr
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  return new Date(y, m - 1, d).toLocaleDateString('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  })
}

function formatTimeLabel(timeStr) {
  if (!timeStr) return timeStr
  const [h, min] = timeStr.split(':').map(Number)
  if (Number.isNaN(h)) return timeStr
  const period = h >= 12 ? 'PM' : 'AM'
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${String(min ?? 0).padStart(2, '0')} ${period}`
}

function joinParts(parts) {
  if (parts.length === 1) return parts[0]
  if (parts.length === 2) return parts.join(' and ')
  return `${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1)
}

// ── Event notifications ─────────────────────────────────────────────────────
// Officers ALWAYS receive event notifications, regardless of the event's
// `access` setting — `access` only controls who can VIEW the event, never
// who gets notified. Members are only included when `access` includes
// "Members", since a member notification is meaningless if they can't open
// the event.

// "November 20, 2026, 9:00 AM at Gym" — when and where, for messages.
function eventSchedule(event) {
  return `${formatDateLabel(event.date)}, ${formatTimeLabel(event.time)} at ${event.location}`
}

async function notifyEventCreated(event) {
  const access = parseAccess(event.access)

  const officerIds = await getApprovedOfficerIds()
  if (officerIds.length) {
    await createNotificationForUsers(officerIds, {
      type: 'EVENT_CREATED',
      title: 'New Event Added',
      message: `"${event.title}" has been added to Events. It is scheduled for ${eventSchedule(event)}.`,
      link: '/officers/events',
    })
  }

  if (access.includes('Members')) {
    const memberIds = await getApprovedMemberIds()
    if (memberIds.length) {
      await createNotificationForUsers(memberIds, {
        type: 'EVENT_CREATED',
        title: 'New Event Announced',
        message: `"${event.title}" is scheduled for ${eventSchedule(event)}. Open Events for the full details.`,
        link: '/members/events',
      })
    }
  }
}

// Called when an edit newly adds "Members" to an event's access that didn't
// have it before. Only members are notified here — officers were already
// notified at creation regardless of access, so they must NOT be re-notified.
async function notifyEventAccessGrantedToMembers(event) {
  const memberIds = await getApprovedMemberIds()
  if (!memberIds.length) return

  await createNotificationForUsers(memberIds, {
    type: 'EVENT_CREATED',
    title: 'Event Now Available',
    message: `"${event.title}" is now open to members. It is scheduled for ${eventSchedule(event)}.`,
    link: '/members/events',
  })
}

// Formal, announcement-style wording based on the event's new status —
// mirrors how an official MIS would phrase a status change. `audience` only
// changes the verb used for the "Open" case; every other status uses
// identical wording for both members and officers.
function buildStatusAnnouncement(eventTitle, previousLabel, newLabel, audience) {
  switch (newLabel) {
    case 'Open':
      return {
        title: `${eventTitle} Is Now Open`,
        message: audience === 'officer'
          ? `${eventTitle} is now open. Members and officers may now proceed with the event.`
          : `${eventTitle} is now open. Members may now participate in the event.`,
      }
    case 'Closed':
      return {
        title: `${eventTitle} Is Now Closed`,
        message: `${eventTitle} is now closed. No further participation will be accepted.`,
      }
    case 'Cancelled':
      return {
        title: `${eventTitle} Has Been Cancelled`,
        message: `${eventTitle} has been cancelled. Please disregard any previously announced schedule for this event.`,
      }
    case 'Coming soon':
      return {
        title: `${eventTitle} Is Coming Soon`,
        message: `${eventTitle} is coming soon. Further details will be announced at a later time.`,
      }
    default:
      return {
        title: `${eventTitle} Status Updated`,
        message: `The status of "${eventTitle}" has been updated from ${previousLabel} to ${newLabel}.`,
      }
  }
}

async function notifyEventStatusChanged(event, previousLabel, newLabel) {
  if (previousLabel === newLabel) return // nothing actually changed

  const access = parseAccess(event.access)

  const officerAnnouncement = buildStatusAnnouncement(event.title, previousLabel, newLabel, 'officer')
  const officerIds = await getApprovedOfficerIds()
  if (officerIds.length) {
    await createNotificationForUsers(officerIds, {
      type: 'EVENT_STATUS_CHANGED',
      title: officerAnnouncement.title,
      message: officerAnnouncement.message,
      link: '/officers/events',
    })
  }

  if (access.includes('Members')) {
    const memberAnnouncement = buildStatusAnnouncement(event.title, previousLabel, newLabel, 'member')
    const memberIds = await getApprovedMemberIds()
    if (memberIds.length) {
      await createNotificationForUsers(memberIds, {
        type: 'EVENT_STATUS_CHANGED',
        title: memberAnnouncement.title,
        message: memberAnnouncement.message,
        link: '/members/events',
      })
    }
  }
}

// `changes` is an object built by the controller from an actual before/after
// diff — e.g. { date: {from, to}, time: {from, to}, location: {from, to} }.
// Only keys that are present (i.e. actually changed) generate message parts,
// and if nothing changed this is a no-op — avoids unnecessary notifications.
async function notifyEventUpdated(event, changes) {
  const parts = []
  if (changes.date) {
    parts.push(`the event date has been changed from ${formatDateLabel(changes.date.from)} to ${formatDateLabel(changes.date.to)}`)
  }
  if (changes.time) {
    parts.push(`the event time has been changed from ${formatTimeLabel(changes.time.from)} to ${formatTimeLabel(changes.time.to)}`)
  }
  if (changes.location) {
    parts.push(`the event location has been changed from "${changes.location.from}" to "${changes.location.to}"`)
  }
  if (parts.length === 0) return // nothing meaningful changed — don't notify

  const message = `The details of "${event.title}" have been updated. ${capitalize(joinParts(parts))}.`
  const access = parseAccess(event.access)

  const officerIds = await getApprovedOfficerIds()
  if (officerIds.length) {
    await createNotificationForUsers(officerIds, {
      type: 'EVENT_UPDATED',
      title: 'Event Details Updated',
      message,
      link: '/officers/events',
    })
  }

  if (access.includes('Members')) {
    const memberIds = await getApprovedMemberIds()
    if (memberIds.length) {
      await createNotificationForUsers(memberIds, {
        type: 'EVENT_UPDATED',
        title: 'Event Details Updated',
        message,
        link: '/members/events',
      })
    }
  }
}

// ── Officer notification: grouped member-approval requests ─────────────────
// Instead of one notification per pending user, every officer with EDIT on
// MEMBERS_APPROVAL gets a single notification row (identified by groupKey)
// that is updated in place to reflect the current pending count. Call this
// any time the pending list changes (new registration, approve, reject).
async function syncMemberApprovalNotifications() {
  const GROUP_KEY = 'member-approval-pending'

  const pending = await prisma.user.findMany({
    where: { status: 'PENDING_OFFICER_APPROVAL' },
    select: {
      id: true,
      member: { select: { firstName: true, lastName: true } },
    },
    orderBy: { createdAt: 'asc' },
  })

  const officerIds = await getUserIdsWithModuleAccess('MEMBERS_APPROVAL', 'EDIT')
  if (officerIds.length === 0) return

  if (pending.length === 0) {
    await prisma.notification.deleteMany({ where: { groupKey: GROUP_KEY, userId: { in: officerIds } } })
    return
  }

  const firstName = pending[0].member
    ? `${pending[0].member.firstName} ${pending[0].member.lastName}`
    : 'A member'

  const message =
    pending.length === 1
      ? `${firstName} has submitted a registration request awaiting your approval.`
      : `${firstName} and ${pending.length - 1} other${pending.length - 1 > 1 ? 's' : ''} have submitted registration requests awaiting your approval.`

  await Promise.all(
    officerIds.map(async (userId) => {
      const existing = await prisma.notification.findFirst({
        where: { userId, groupKey: GROUP_KEY },
      })

      let notification
      if (existing) {
        notification = await prisma.notification.update({
          where: { id: existing.id },
          data: { message, isRead: false, updatedAt: new Date() },
        })
      } else {
        notification = await prisma.notification.create({
          data: {
            userId,
            type: 'MEMBER_APPROVAL_REQUEST',
            title: 'Pending Member Approval Requests',
            message,
            link: '/officers/members-list',
            groupKey: GROUP_KEY,
          },
        })
      }

      emitToUser(userId, 'notification:new', notification)
      sendPushToUser(userId, { title: notification.title, message, link: notification.link, tag: pushTag(notification) }).catch(
        (err) => logError('Push dispatch (member approval)', err)
      )
    })
  )
}

// ── Audit notifications ──────────────────────────────────────────────────
const AUDIT_STATUS_LABELS = {
  PENDING: 'Pending',
  REVIEW: 'For Review',
  FOR_CLARIFICATION: 'For Clarification',
  CLEARED: 'Cleared',
}

async function notifyAuditStatusChanged(subjectLabel, previousStatus, newStatus, link = '/officers/audit') {
  if (previousStatus === newStatus) return

  const previousLabel = AUDIT_STATUS_LABELS[previousStatus] ?? previousStatus
  const newLabel = AUDIT_STATUS_LABELS[newStatus] ?? newStatus

  const officerIds = await getUserIdsWithModuleAccess('AUDIT', 'VIEW')
  if (officerIds.length === 0) return

  await createNotificationForUsers(officerIds, {
    type: 'AUDIT_STATUS_CHANGED',
    title: 'Audit Status Updated',
    message: `The audit status of "${subjectLabel}" changed from ${previousLabel} to ${newLabel}.`,
    link,
  })
}

// ── Membership payment reminders ────────────────────────────────────────────
// Sent alongside the reminder email, to that member's own account only. Its
// link is what marks it as the member's own reminder (pinned with the
// Important Announcements — announcement.controller.js); the officer's
// "Payment reminders sent" notice below has the same type but another link.
const MEMBER_PAYMENT_REMINDER_LINK = '/members/membership'
async function notifyPaymentReminder(userId, semesterLabel) {
  return createNotification({
    userId,
    type: 'PAYMENT_REMINDER',
    title: 'Membership Fee Not Yet Paid',
    message: `Your membership fee for the ${semesterLabel} is still unpaid. Please pay it to an LITL officer to keep your membership active.`,
    link: MEMBER_PAYMENT_REMINDER_LINK,
  })
}

// The officer who sent payment reminders, once every email has been tried.
async function notifyPaymentRemindersDone(userId, { sentCount, failedCount, semesterLabel }) {
  return createNotification({
    userId,
    type: 'PAYMENT_REMINDER',
    title: 'Payment reminders sent',
    message: `${sentCount} member${sentCount === 1 ? '' : 's'} reminded about the ${semesterLabel} membership fee.`
      + (failedCount ? ` ${failedCount} email${failedCount === 1 ? '' : 's'} could not be sent.` : ''),
    link: '/officers/members-list',
  })
}

// ── Event reminders ─────────────────────────────────────────────────────────
// The day before an event that is still Coming soon or Open, everyone who
// would get its other notifications is reminded once: officers always,
// members when they can view it. The groupKey holds the event's date, so
// each person gets one reminder per date — a rescheduled event reminds
// again for its new date. Sent only between 8 AM and 9 PM (Philippine time)
// so phones aren't buzzed overnight.
const EVENT_REMINDER_START_HOUR = 8
const EVENT_REMINDER_END_HOUR = 21

async function notifyEventReminders(now = new Date()) {
  const hour = hourInOrgTimezone(now)
  if (hour < EVENT_REMINDER_START_HOUR || hour >= EVENT_REMINDER_END_HOUR) return 0

  const tomorrow = nextDateString(todayInOrgTimezone(now))
  const events = await prisma.event.findMany({
    where: { isArchived: false, date: tomorrow, status: { in: ['COMING_SOON', 'OPEN'] } },
  })
  if (!events.length) return 0

  const [officerIds, memberIds] = await Promise.all([getApprovedOfficerIds(), getApprovedMemberIds()])
  let sent = 0
  for (const event of events) {
    const groupKey = `event-reminder:${event.id}:${event.date}`
    const alreadyReminded = new Set((await prisma.notification.findMany({
      where: { groupKey },
      select: { userId: true },
    })).map((n) => n.userId))

    const when = `${formatDateLabel(event.date)} at ${formatTimeLabel(event.time)}`
    const audiences = [
      { ids: officerIds, link: '/officers/events' },
      ...(parseAccess(event.access).includes('Members') ? [{ ids: memberIds, link: '/members/events' }] : []),
    ]
    for (const { ids, link } of audiences) {
      const recipients = ids.filter((id) => !alreadyReminded.has(id))
      if (!recipients.length) continue
      await createNotificationForUsers(recipients, {
        type: 'EVENT_REMINDER',
        title: `Reminder: ${event.title} is tomorrow`,
        message: `${event.title} is tomorrow, ${when}, at ${event.location}.`,
        link,
        groupKey,
      })
      recipients.forEach((id) => alreadyReminded.add(id))
      sent += recipients.length
    }
  }
  return sent
}

// ── Custom announcements ────────────────────────────────────────────────────
// Only the selected recipient group is notified (and pushed to). The link
// opens the announcement's details on that group's own dashboard.
async function notifyAnnouncement(announcement) {
  const { id, recipients, title, message } = announcement

  if (recipients === 'MEMBERS' || recipients === 'BOTH') {
    const memberIds = await getApprovedMemberIds()
    if (memberIds.length) {
      await createNotificationForUsers(memberIds, {
        type: 'ANNOUNCEMENT',
        title,
        message,
        link: `/members?announcement=${id}`,
      })
    }
  }
  if (recipients === 'OFFICERS' || recipients === 'BOTH') {
    const officerIds = await getApprovedOfficerIds()
    if (officerIds.length) {
      await createNotificationForUsers(officerIds, {
        type: 'ANNOUNCEMENT',
        title,
        message,
        link: `/officers/dashboard?announcement=${id}`,
      })
    }
  }
}

module.exports = {
  fitTitle,
  createNotification,
  createNotificationForUsers,
  getUserIdsWithModuleAccess,
  notifyRegistrationApproved,
  notifyRegistrationRejected,
  notifyEventCreated,
  notifyEventAccessGrantedToMembers,
  notifyEventStatusChanged,
  notifyEventUpdated,
  notifyEventReminders,
  notifyAuditStatusChanged,
  syncMemberApprovalNotifications,
  notifyAnnouncement,
  notifyPaymentRemindersDone,
  MEMBER_PAYMENT_REMINDER_LINK,
  notifyPaymentReminder,
}