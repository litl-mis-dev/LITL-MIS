const crypto = require('crypto')
const prisma = require('../lib/prisma')
const { logError } = require('../utils/logger')
const { writeAuditLog } = require('../utils/auditLog')
const { AUDIT_ACTIONS } = require('../utils/auditActions')
const { notifyRegistrationApproved, notifyRegistrationRejected } = require('./notification.service')
const { sendRegistrationStatusEmail, sendMemberSetupEmail } = require('../utils/email')

// Approves one registration that is waiting for officer approval. Used by the
// officers' Approve button and by the Members List, so both give the member
// exactly the same result: approved account, notification, email and an
// activity log entry. `actorId` is null when the system approves from the
// Members List at registration time.
//
// Returns { approved: true, memberName } — or { approved: false } when the
// account isn't (or is no longer) pending, e.g. another officer just acted.
// Callers refresh the officers' pending-approval notification themselves
// (syncMemberApprovalNotifications), once per batch.
//
// `waitForEmail: false` (bulk actions) sends the email in the background, so
// approving many accounts doesn't wait for every email.
async function approvePendingUser(userId, { actorId = null, via = 'MANUAL', waitForEmail = true } = {}) {
  // Only flips a still-pending account, so two approvals can't both run.
  const { count } = await prisma.user.updateMany({
    where: { id: userId, status: 'PENDING_OFFICER_APPROVAL' },
    data: { status: 'APPROVED' },
  })
  if (count === 0) return { approved: false }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, member: { select: { id: true, firstName: true, lastName: true } } },
  })
  const memberName = user?.member ? `${user.member.firstName} ${user.member.lastName}` : null

  await writeAuditLog({
    actorId,
    targetUserId: userId,
    action: AUDIT_ACTIONS.USER_APPROVED,
    ...(user?.member && { entity: { type: 'member', id: user.member.id } }),
    details: via === 'MEMBERS_LIST' ? { memberName, via } : { memberName },
  })

  await notifyRegistrationApproved(userId, memberName)
  // Best-effort: a failed email must never block the approval itself.
  if (user?.email) {
    const sending = sendRegistrationStatusEmail(user.email, user.member?.firstName, true)
      .catch((err) => logError('Approval email failed', err))
    if (waitForEmail) await sending
  }

  return { approved: true, memberName }
}

// Rejects one registration that is waiting for officer approval: the account
// is marked rejected (the student can register again), and they get a
// notification and an email. Same return shape and options as approve.
async function rejectPendingUser(userId, { actorId, waitForEmail = true } = {}) {
  const { count } = await prisma.user.updateMany({
    where: { id: userId, status: 'PENDING_OFFICER_APPROVAL' },
    data: { status: 'REJECTED' },
  })
  if (count === 0) return { rejected: false }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, member: { select: { firstName: true, lastName: true } } },
  })
  const memberName = user?.member ? `${user.member.firstName} ${user.member.lastName}` : null

  await writeAuditLog({ actorId, targetUserId: userId, action: AUDIT_ACTIONS.USER_REJECTED, details: { memberName } })
  await notifyRegistrationRejected(userId, memberName)
  if (user?.email) {
    const sending = sendRegistrationStatusEmail(user.email, user.member?.firstName, false)
      .catch((err) => logError('Rejection email failed', err))
    if (waitForEmail) await sending
  }

  return { rejected: true, memberName }
}

// ── Members added by the President or VP ─────────────────────────────────────
// Such an account is approved at once but has no password until the student
// opens the emailed setup link, so "unclaimed" means password is null. The
// link works for 7 days; only a SHA-256 hash of its token is stored, and each
// new link replaces the last one.
const SETUP_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000
const UNCLAIMED = { password: null }
const hashSetupToken = (token) => crypto.createHash('sha256').update(token).digest('hex')
const setupLink = (token) => `${(process.env.FRONTEND_URL || '').replace(/\/$/, '')}/set-up-account#token=${token}`

// Makes a new setup link for an unclaimed account and emails it. Returns
// { sent: false } when the account is already set up (or gone). A failed
// email throws, after the new link is saved.
async function sendMemberSetupLink(userId) {
  const token = crypto.randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SETUP_LINK_TTL_MS)
  const { count } = await prisma.user.updateMany({
    where: { id: userId, ...UNCLAIMED },
    data: { claimTokenHash: hashSetupToken(token), claimExpiresAt: expiresAt },
  })
  if (count === 0) return { sent: false }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, member: { select: { firstName: true } } },
  })
  await sendMemberSetupEmail({ toEmail: user.email, firstName: user.member?.firstName, link: setupLink(token), expiresAt })
  return { sent: true, email: user.email, expiresAt }
}

module.exports = { approvePendingUser, rejectPendingUser, SETUP_LINK_TTL_MS, UNCLAIMED, hashSetupToken, sendMemberSetupLink }
