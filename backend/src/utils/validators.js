// Longest text each kind of field takes. One list for the whole system:
// the forms use the same numbers (frontend/src/utils/fieldLimits.js, kept
// equal by tests/audit-round7.test.js) and prisma/schema.prisma sizes each
// column to match.
//   General text (names, titles, places, labels, remarks): 255
//   Long text (descriptions, messages): 1000
//   Fields with a format keep their own limit (email, password, student number…)
const LIMITS = {
  name: 255,
  suffix: 10,
  email: 254,
  password: 72,
  studentNumber: 20,
  eventTitle: 255,
  proponent: 255,
  eventLocation: 255,
  eventDescription: 1000,
  url: 255,
  announcementTitle: 255,
  announcementMessage: 1000,
  disbursementField: 255,
  fundCategory: 255,
  documentName: 255,
  remarks: 255,
  revokeReason: 255,
  membersListLastName: 255,
  contactName: 255,
  contactOrganization: 255,
  contactSubject: 255,
  contactMessage: 1000,
  notificationTitle: 255,
  search: 100,
  certificateId: 64, // the 8-character ID, its 36-character public ID, or its 64-character SHA-256 fingerprint
  schoolYear: 9,
  amount: 10,
  percentage: 3, // whole numbers 0–100
}

// Student numbers. The current format is YYYY-100-N or YYYY-200-N (the third
// part has no fixed length), required from 2022 on. Students who entered in
// 2021 or earlier may instead have the older all-digit number: the year plus
// 4 to 7 digits (8 to 11 digits in all). Numbers are kept exactly as typed.
// Keep in step with frontend/src/utils/studentNumber.js.

const STUDENT_NUMBER_REGEX = /^\d{4}-(100|200)-\d+$/
const OLD_STUDENT_NUMBER_REGEX = /^\d{8,11}$/
const NEW_FORMAT_FROM_YEAR = 2022
const OLDEST_OLD_FORMAT_YEAR = 2000

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const CVSU_EMAIL_REGEX = /^[^\s@]+@cvsu\.edu\.ph$/

const VALID_SEX_VALUES = ['MALE', 'FEMALE']

const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&.#_-])[A-Za-z\d@$!%*?&.#_-]{8,}$/

const NAME_REGEX = /^[A-Za-z\s'-]+$/

const SECTION_REGEX = /^(?:[1-9]|[1-9]\d)$/

const VALID_YEAR_LEVELS = ['1st Year', '2nd Year', '3rd Year', '4th Year']

// Why a student number is rejected, or null when it's valid.
const studentNumberError = (value) => {
  if (typeof value !== 'string') return 'Student number is required.'
  if (value.length > LIMITS.studentNumber) return 'Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.'
  if (STUDENT_NUMBER_REGEX.test(value)) return null
  const year = /^\d{4}/.test(value) ? Number(value.slice(0, 4)) : null
  if (year !== null && year >= NEW_FORMAT_FROM_YEAR) {
    return 'From 2022 onward, use the format 2026-100-1234.'
  }
  if (year !== null && year >= OLDEST_OLD_FORMAT_YEAR) {
    if (OLD_STUDENT_NUMBER_REGEX.test(value)) return null
    return 'Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.'
  }
  return 'Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.'
}

const isValidStudentNumber = (value) => studentNumberError(value) === null

const isValidEmail = (value) => {
  return typeof value === 'string' &&
    value.length <= LIMITS.email &&
    EMAIL_REGEX.test(value)
}

const isCvsuEmail = (value) => {
  return typeof value === 'string' &&
    value.length <= LIMITS.email &&
    CVSU_EMAIL_REGEX.test(value)
}

// bcrypt reads only the first 72 bytes of a password, so a longer one is
// refused rather than silently cut.
const isValidPassword = (value) => {
  return typeof value === 'string' && value.length <= LIMITS.password && PASSWORD_REGEX.test(value)
}

const isValidSex = (value) => {
  return VALID_SEX_VALUES.includes(value)
}

const isValidName = (value) => {
  return typeof value === 'string'
    && value.trim().length >= 2
    && value.trim().length <= LIMITS.name
    && NAME_REGEX.test(value.trim())
}

const isValidSection = (value) => {
  return typeof value === 'string'
    && SECTION_REGEX.test(value.trim())
}

const isValidYearLevel = (value) => {
  return VALID_YEAR_LEVELS.includes(String(value))
}

const VALID_MEMBER_STATUSES = ['ACTIVE', 'INACTIVE', 'GRADUATED', 'ARCHIVED']
const VALID_SUFFIXES = ['Jr.', 'Sr.', 'II', 'III', 'IV']

module.exports = {
  LIMITS,
  isValidStudentNumber,
  studentNumberError,
  isValidEmail,
  isCvsuEmail,
  isValidPassword,
  isValidSex,
  isValidName,
  isValidSection,
  VALID_MEMBER_STATUSES,
  VALID_SUFFIXES,
  VALID_YEAR_LEVELS,
  isValidYearLevel
}