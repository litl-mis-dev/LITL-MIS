import api, { cachedGet } from './api'

export const listEvents      = ()           => cachedGet('/events').then(r => r.data)
export const getEvent        = (id)         => cachedGet(`/events/${id}`).then(r => r.data)
export const createEvent     = (data)       => api.post('/events', data).then(r => r.data)
export const updateEvent     = (id, data)   => api.put(`/events/${id}`, data).then(r => r.data)
export const archiveEvent    = (id)         => api.delete(`/events/${id}`).then(r => r.data)
export const recordAttendance = (eventId, qrCode) => api.post(`/events/${eventId}/attendance`, { qrCode }).then(r => r.data)
export const getEventAttendance = (id) => cachedGet(`/events/${id}/attendance`).then(r => r.data)
// Disbursements the Budget dropdown can offer (plus this event's own one).
export const listAvailableDisbursements = (eventId) => cachedGet('/events/available-disbursements', { params: eventId ? { eventId } : {} }).then(r => r.data)