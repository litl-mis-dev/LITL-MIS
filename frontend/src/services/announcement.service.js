import api, { cachedGet } from './api'

export const getImportantAnnouncements = () =>
  cachedGet('/announcements/important').then((r) => r.data.announcements)

export const createAnnouncement = (payload) =>
  api.post('/announcements', payload).then((r) => r.data)
export const getAnnouncement = (id) =>
  cachedGet(`/announcements/${encodeURIComponent(id)}`).then((r) => r.data.announcement)
