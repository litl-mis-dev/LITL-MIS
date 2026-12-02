import api, { cachedGet } from './api'

// Semesters
export const getActiveSemester = () => cachedGet('/financial/semesters/active').then(r => r.data)

export const listSemesters = () => cachedGet('/financial/semesters').then(r => r.data)


// Archive (read-only history of any semester) — Settings ▸ Archive
const archiveParams = (schoolYear, semester) => ({ params: { schoolYear, semester } })

export const getArchiveSummary = (schoolYear, semester) => cachedGet('/financial/archive/summary', archiveParams(schoolYear, semester)).then(r => r.data)

export const getArchiveFundReport = (schoolYear, semester) => cachedGet('/financial/archive/fund-report', archiveParams(schoolYear, semester)).then(r => r.data)

export const listArchiveDisbursements = (schoolYear, semester) => cachedGet('/financial/archive/disbursements', archiveParams(schoolYear, semester)).then(r => r.data)

export const listArchiveReturnFunds = (schoolYear, semester) => cachedGet('/financial/archive/return-funds', archiveParams(schoolYear, semester)).then(r => r.data)

export const getActiveSemesterStats = () => cachedGet('/financial/semesters/active/stats').then(r => r.data)

export const getMemberFundSummary = () => cachedGet('/financial/semesters/active/member-summary').then(r => r.data)

export const advanceSemester = (confirmText) => api.post('/financial/semesters/advance', { confirmText }).then(r => r.data)

export const initFirstSemester = (schoolYear, semester, confirmText) => api.post('/financial/semesters/init', { schoolYear, semester, confirmText }).then(r => r.data)

// Payments
export const previewPayment = (memberId, amount) => api.post('/financial/payments/preview', { memberId, amount }).then(r => r.data)

export const recordPayment = (memberId, amount, expectedSemesterIds) => api.post('/financial/payments', { memberId, amount, expectedSemesterIds }).then(r => r.data)

export const getMemberPaymentHistory = (memberId) => cachedGet(`/financial/members/${memberId}/payment-history`).then(r => r.data)

// Payment reminder emails

// Only the given members are emailed (the server re-checks each one is unpaid and active).
export const sendBulkPaymentReminders = (memberIds) => api.post('/financial/payments/send-reminders', { memberIds }).then(r => r.data)

// Fund Categories
export const listCategories = () => cachedGet('/financial/categories').then(r => r.data)

export const createCategoriesBatch = (categories, confirmText) => api.post('/financial/categories/batch', { categories, confirmText }).then(r => r.data)

export const archiveCategory = (id) => api.delete(`/financial/categories/${id}`).then(r => r.data)
export const updateCategories = (categories, confirmText) => api.put('/financial/categories', { categories, confirmText }).then(r => r.data)

// Disbursements
export const listDisbursements = () => cachedGet('/financial/disbursements').then(r => r.data)

export const createDisbursement = (data) => api.post('/financial/disbursements', data).then(r => r.data)

// Lowers the amount spent; its Return Fund becomes released − spent.
export const recordAmountSpent = (id, amountSpent, confirmText) => api.patch(`/financial/disbursements/${id}/amount-spent`, { amountSpent, confirmText }).then(r => r.data)

// Return Funds
export const listReturnFunds = () => cachedGet('/financial/return-funds').then(r => r.data)

export const getMyPaymentHistory = () => cachedGet('/auth/my-payment-history').then(r => r.data)

// Audit — automated review queue for Disbursements & Return Funds.
export const listAudits = () => cachedGet('/financial/audits').then(r => r.data)
// The disbursement or return fund an audit record is about (for its certificate).
export const getAuditDocument = (id) => cachedGet(`/financial/audits/${id}/document`).then(r => r.data)

export const reviewAudit = (id, status, remarks) => api.patch(`/financial/audits/${id}`, { status, remarks }).then(r => r.data)

