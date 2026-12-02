import api, { cachedGet } from './api'

export const getPublicOfficers = () => {
  return cachedGet('/officer/public-officers').then(res => res.data)
}

export const getPendingUsers = () => {
  return cachedGet('/officer/pending-users').then(res => res.data)
}

export const approveUser = (userId) => {
  return api.put(`/officer/approve/${userId}`).then(res => res.data)
}

// President and VP only: fix a member's details (logged).
export const updateMemberInfo = (memberId, info) => {
  return api.put(`/officer/members/${memberId}/info`, info).then(res => res.data)
}

// President and VP only: add a student who hasn't registered. They get an
// email link to set their password; until then the account is unclaimed.
export const addMember = (info) => {
  return api.post('/officer/members', info).then(res => res.data)
}

export const resendMemberSetupLink = (memberId) => {
  return api.post(`/officer/members/${memberId}/setup-link`).then(res => res.data)
}

// Only for an unclaimed member with nothing recorded (added by mistake).
export const deleteAddedMember = (memberId) => {
  return api.delete(`/officer/members/${memberId}`).then(res => res.data)
}

// action: 'approve' | 'reject'. Resolves to { done, skipped, message }.
export const bulkReviewUsers = (action, userIds) => {
  return api.post('/officer/pending-users/bulk', { action, userIds }).then(res => res.data)
}

export const rejectUser = (userId) => {
  return api.put(`/officer/reject/${userId}`).then(res => res.data)
}

export const getSignatories = () => {
  return cachedGet('/officer/signatories').then(res => res.data)
}

export const getApprovedMembers = () => {
  return cachedGet('/officer/members').then(res => res.data)
}

// Checks a scanned member QR on the server; resolves to { memberId }.
export const scanMemberQr = (qrCode) => {
  return api.post('/officer/members/scan-qr', { qrCode }).then(res => res.data)
}

// Adviser / Dept. Chair accounts — used by Manage Roles only (not members).
export const getAdvisers = () => {
  return cachedGet('/officer/advisers').then(res => res.data)
}

// ─── Officer assignment ─────────────────────────────────────────────────────

export const assignOfficerRole = (memberId, role) => {
  return api.post('/officer/assign-role', { memberId, role }).then(res => res.data)
}

export const removeOfficerRole = (userId) => {
  return api.put(`/officer/remove-role/${userId}`).then(res => res.data)
}

// ─── Member lifecycle status ─────────────────────────────────────────────────

export const updateMemberStatus = (memberId, status) => {
  return api.put(`/officer/members/${memberId}/status`, { status }).then(res => res.data)
}

// ─── Members List (automatic approval) ──────────────────────────────────────

export const getMembersList = () => {
  return cachedGet('/officer/members-list').then(res => res.data)
}

// rows: [{ row, studentNumber, lastName }]; mode: 'add' | 'replace'
export const previewMembersList = (rows, mode) => {
  return api.post('/officer/members-list/preview', { rows, mode }).then(res => res.data)
}

export const saveMembersList = (rows, mode) => {
  return api.post('/officer/members-list', { rows, mode }).then(res => res.data)
}

export const removeMembersListEntry = (studentNumber) => {
  return api.delete(`/officer/members-list/${encodeURIComponent(studentNumber)}`).then(res => res.data)
}
