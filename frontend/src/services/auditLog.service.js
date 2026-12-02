import api from './api'

const toQuery = (params) => {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value))
    }
  })
  const qs = query.toString()
  return qs ? `?${qs}` : ''
}

// GET /api/audit-logs
// Params: q, action, module, dateFrom, dateTo, page, limit
export const listAuditLogs = (params = {}) => {
  return api.get(`/audit-logs${toQuery(params)}`).then(r => r.data)
}

// GET /api/audit-logs/export — every entry matching the same filters, for
// the PDF. The server logs each download with a reference number.
export const exportAuditLogs = (params = {}) => {
  return api.get(`/audit-logs/export${toQuery(params)}`).then(r => r.data)
}