// Date/time rules for anything users schedule (events). Mirrors
// frontend/src/utils/formInputs.js — the frontend limits the inputs, this
// is the check that actually holds. Also how dates are shown to people.

const ORG_TIMEZONE = 'Asia/Manila'
const CLASS_HOURS_START = '07:00'
const CLASS_HOURS_END = '22:00'

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/

// Today as "YYYY-MM-DD" in the organization's timezone. The server clock is
// UTC, which would still be "yesterday" before 8 AM in the Philippines.
function todayInOrgTimezone(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ORG_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now)
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !DATE_REGEX.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function isWithinClassHours(value) {
  return typeof value === 'string' && TIME_REGEX.test(value)
    && value >= CLASS_HOURS_START && value <= CLASS_HOURS_END
}

// Events can be scheduled in the current year and the next one only (in
// Philippine time), so the range moves forward by itself every New Year.
function scheduleYears(now = new Date()) {
  const year = Number(todayInOrgTimezone(now).slice(0, 4))
  return { first: year, last: year + 1, lastDate: `${year + 1}-12-31` }
}

// Returns an error message, or null when the date/time may be used.
function validateScheduleDate(value, now = new Date()) {
  if (!isValidDateString(value)) return 'Enter a valid date.'
  if (value < todayInOrgTimezone(now)) return 'The date must be today or a future date.'
  const { first, last, lastDate } = scheduleYears(now)
  if (value > lastDate) return `The date must be in ${first} or ${last}.`
  return null
}

function validateScheduleTime(value) {
  if (!isWithinClassHours(value)) return 'The time must be within class hours (7:00 AM to 10:00 PM).'
  return null
}

// The calendar day after `date` ("YYYY-MM-DD").
function nextDateString(date) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
}

// The time as "HH:MM" (24-hour) in the organization's timezone.
function timeInOrgTimezone(now = new Date()) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ORG_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(now)
}

// The hour (0–23) in the organization's timezone.
function hourInOrgTimezone(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', {
    timeZone: ORG_TIMEZONE, hour: 'numeric', hourCycle: 'h23',
  }).format(now))
}

// Dates people read, in the system's one style (same as
// frontend/src/utils/dates.js): "Dec 4, 2026", "Dec 4, 2026, 3:05 PM",
// "3:05:12 PM". Timestamps show in Philippine time; a date-only value
// ("2026-12-04") is a calendar date and shows as that day.
const displayFormatters = new Map()
function formatForDisplay(value, options) {
  if (value === null || value === undefined || value === '') return ''
  const dateOnly = typeof value === 'string' && DATE_REGEX.test(value)
  const date = dateOnly ? new Date(`${value}T00:00:00Z`) : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const timeZone = dateOnly ? 'UTC' : ORG_TIMEZONE
  const key = `${timeZone} ${JSON.stringify(options)}`
  if (!displayFormatters.has(key)) displayFormatters.set(key, new Intl.DateTimeFormat('en-US', { ...options, timeZone }))
  // Newer ICU puts a narrow no-break space before AM/PM; use a plain one.
  return displayFormatters.get(key).format(date).replace(/\u202f/g, ' ')
}

const formatDate = (value) => formatForDisplay(value, { month: 'short', day: 'numeric', year: 'numeric' })
const formatTimeWithSeconds = (value) => formatForDisplay(value, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
function formatDateTime(value) {
  const date = formatDate(value)
  return date && `${date}, ${formatForDisplay(value, { hour: 'numeric', minute: '2-digit' })}`
}

module.exports = {
  ORG_TIMEZONE, CLASS_HOURS_START, CLASS_HOURS_END,
  todayInOrgTimezone, timeInOrgTimezone, nextDateString, hourInOrgTimezone, isValidDateString, isWithinClassHours,
  scheduleYears, validateScheduleDate, validateScheduleTime,
  formatDate, formatDateTime, formatTimeWithSeconds,
}
