const express = require('express')
const router = express.Router()
const { validateIdParams } = require('../middleware/request.middleware')
validateIdParams(router, ['id', 'userId'])

const {
  getPendingUsers, getApprovedMembers, getAdvisers, approveUser, rejectUser, getSignatories,
  assignOfficerRole, removeOfficerRole, getOfficerAssignments, updateMemberStatus, getPublicOfficers,
  scanMemberQr, bulkReviewUsers, updateMemberInfo, addMember, resendMemberSetupLink, deleteAddedMember,
} = require('../controllers/officer.controller')
const { getMembersListEntries, previewMembersList, applyMembersList, removeMembersListEntry } = require('../controllers/membersList.controller')
const authMiddleware = require('../middleware/auth.middleware')
const roleGuard      = require('../middleware/role.middleware')
const requireModule  = require('../middleware/permission.middleware')
const { OFFICER_ROLES, OFFICER_MANAGERS } = require('../utils/roles')
const { memberSetupSendLimiter } = require('../middleware/rateLimit.middleware')

// Public — no authMiddleware. Powers the landing page's "Current Leadership"
// section for anonymous visitors.
router.get('/public-officers', getPublicOfficers)

// Used internally across several modules (signatory blocks on documents,
// financial records, etc.) — any officer may read it, regardless of their
// per-module permissions.
router.get('/signatories', authMiddleware, roleGuard(OFFICER_ROLES), getSignatories)

// Member List module
router.get('/members', authMiddleware, requireModule('MEMBER_LIST', 'VIEW'), getApprovedMembers)
// Member details (names, sex, etc.) are President and VP only, whatever the
// permission matrix says — like member status below.
router.put('/members/:id/info', authMiddleware, roleGuard(OFFICER_MANAGERS), updateMemberInfo)
// Adding a student who hasn't registered, and undoing that by mistake: President and VP only.
router.post('/members', authMiddleware, roleGuard(OFFICER_MANAGERS), memberSetupSendLimiter, addMember)
router.post('/members/:id/setup-link', authMiddleware, roleGuard(OFFICER_MANAGERS), memberSetupSendLimiter, resendMemberSetupLink)
router.delete('/members/:id', authMiddleware, roleGuard(OFFICER_MANAGERS), deleteAddedMember)
router.post('/members/scan-qr', authMiddleware, requireModule('MEMBER_LIST', 'VIEW'), scanMemberQr)

// Advisers are not members, so they are not in /members. Manage Roles reads
// them from here so their officer-side permissions stay configurable.
router.get('/advisers', authMiddleware, requireModule('SETTINGS_ROLES', 'VIEW'), getAdvisers)

// Members Approval module — viewing the pending list only requires VIEW;
// acting on it (approve/reject) requires EDIT. This must stay independent
// from the MEMBER_LIST permission — each module gates only its own access.
router.get('/pending-users',   authMiddleware, requireModule('MEMBERS_APPROVAL', 'VIEW'), getPendingUsers)
router.put('/approve/:userId', authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), approveUser)
router.post('/pending-users/bulk', authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), bulkReviewUsers)
router.put('/reject/:userId',  authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), rejectUser)

// Members List (automatic approval). It holds students' personal data and
// approves accounts, so every route needs Members Approval EDIT — viewing too.
router.get('/members-list',                  authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), getMembersListEntries)
router.post('/members-list/preview',         authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), previewMembersList)
router.post('/members-list',                 authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), applyMembersList)
router.delete('/members-list/:studentNumber', authMiddleware, requireModule('MEMBERS_APPROVAL', 'EDIT'), removeMembersListEntry)

// Officer assignment — history is visible to anyone who can see the Member
// List; making the actual assignment is a standing power reserved for
// President + Vice President and isn't part of the per-module permission
// matrix.
router.get('/assignments', authMiddleware, requireModule('MEMBER_LIST', 'VIEW'), getOfficerAssignments)
router.post('/assign-role',        authMiddleware, roleGuard(OFFICER_MANAGERS), assignOfficerRole)
router.put('/remove-role/:userId', authMiddleware, roleGuard(OFFICER_MANAGERS), removeOfficerRole)

// Member lifecycle status — only active members are eligible for officer positions
router.put('/members/:id/status', authMiddleware, roleGuard(OFFICER_MANAGERS), updateMemberStatus)

module.exports = router