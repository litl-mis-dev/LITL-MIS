// The one place dates are formatted for display, so every screen and PDF shows
// the same style:
//   formatDate             Dec 4, 2026               screens, tables, notifications
//   formatDateTime         Dec 4, 2026, 3:05 PM      when the time of day matters
//   formatDateTimeSeconds  Dec 4, 2026, 3:05:12 PM   Activity Logs, Hash Chain
//   formatFormalDate       December 4, 2026          printed forms and PDF reports
//   formatUpcomingDate     Dec 4 (Jan 8, 2027 when it isn't this year)
//   timeAgo                5 minutes ago, then formatDate after a week
// Timestamps show in Philippine time. A date-only value ("2026-12-04", an event
// date) is a calendar date and shows as that same day on every device.
const ORG_TIMEZONE = 'Asia/Manila'
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const TIME_OF_DAY = /^(\d{1,2}):(\d{2})(:\d{2})?$/

const SHORT_DATE = { month: 'short', day: 'numeric', year: 'numeric' }
const LONG_DATE = { month: 'long', day: 'numeric', year: 'numeric' }
const TIME = { hour: 'numeric', minute: '2-digit' }
const TIME_SECONDS = { hour: 'numeric', minute: '2-digit', second: '2-digit' }

const formatters = new Map()
function format(value, options) {
  if (value === null || value === undefined || value === '') return ''
  const dateOnly = typeof value === 'string' && DATE_ONLY.test(value)
  const date = dateOnly ? new Date(`${value}T00:00:00Z`) : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const timeZone = dateOnly ? 'UTC' : ORG_TIMEZONE
  const key = `${timeZone} ${JSON.stringify(options)}`
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat('en-US', { ...options, timeZone }))
  // Newer browsers put a narrow no-break space before AM/PM; use a plain one.
  return formatters.get(key).format(date).replace(/\u202f/g, ' ')
}

export const formatDate = (value) => format(value, SHORT_DATE)
export const formatFormalDate = (value) => format(value, LONG_DATE)

// "3:05 PM" from a timestamp, or from a time of day stored as "15:05".
export function formatTime(value) {
  const match = typeof value === 'string' && value.match(TIME_OF_DAY)
  if (match) {
    const hours = Number(match[1])
    return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? 'AM' : 'PM'}`
  }
  return format(value, TIME)
}

export function formatDateTime(value) {
  const date = formatDate(value)
  return date && `${date}, ${formatTime(value)}`
}

export function formatDateTimeSeconds(value) {
  const date = formatDate(value)
  return date && `${date}, ${format(value, TIME_SECONDS)}`
}

export function formatFormalDateTime(value) {
  const date = formatFormalDate(value)
  return date && `${date}, ${formatTime(value)}`
}

// Upcoming events: the year only when it isn't this year.
export function formatUpcomingDate(value) {
  const year = format(value, { year: 'numeric' })
  if (!year) return ''
  return year === format(new Date(), { year: 'numeric' }) ? format(value, { month: 'short', day: 'numeric' }) : formatDate(value)
}

export function timeAgo(value) {
  const seconds = Math.floor((Date.now() - new Date(value).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} minute${minutes > 1 ? 's' : ''} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} hour${hours > 1 ? 's' : ''} ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} day${days > 1 ? 's' : ''} ago`
  return formatDate(value)
}
