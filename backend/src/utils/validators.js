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
    EMAIL_REGEX.test(value)
}

const isCvsuEmail = (value) => {
  return typeof value === 'string' &&
    CVSU_EMAIL_REGEX.test(value)
}

const isValidPassword = (value) => {
  return typeof value === 'string' && PASSWORD_REGEX.test(value)
}

const isValidSex = (value) => {
  return VALID_SEX_VALUES.includes(value)
}

const isValidName = (value) => {
  return typeof value === 'string'
    && value.trim().length >= 2
    && value.trim().length <= 50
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