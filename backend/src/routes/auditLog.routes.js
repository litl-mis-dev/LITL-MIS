const express = require('express')
const router = express.Router()
const { listAuditLogs, exportAuditLogs } = require('../controllers/auditLog.controller')
const authMiddleware = require('../middleware/auth.middleware')
const requireModule  = require('../middleware/permission.middleware')

router.get('/', authMiddleware, requireModule('ACTIVITY_LOGS', 'VIEW'), listAuditLogs)
// Printable PDF of everything matching the page's filters (logged).
router.get('/export', authMiddleware, requireModule('ACTIVITY_LOGS', 'VIEW'), exportAuditLogs)

module.exports = router