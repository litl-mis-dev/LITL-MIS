// Shared rules for form inputs, used by every form that takes a schedule or a
// person's name. The backend enforces the same date/time rules
// (backend/src/utils/schedule.js) — these only keep the inputs in line.

import { studentNumberError } from "./studentNumber.js";

// Class hours: the only times a schedule may be set to.
export const CLASS_HOURS_START = "07:00";
export const CLASS_HOURS_END = "22:00";
export const CLASS_HOURS_MESSAGE = "Choose a time within class hours (7:00 AM to 10:00 PM).";
export const PAST_DATE_MESSAGE = "Choose today or a future date.";

// Today as "YYYY-MM-DD" in the user's own timezone. (toISOString() is UTC,
// which is still "yesterday" before 8 AM in the Philippines.)
export function todayDateString() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function isPastDate(dateString) {
  return Boolean(dateString) && dateString < todayDateString();
}

export function isWithinClassHours(timeString) {
  if (!/^\d{2}:\d{2}/.test(timeString || "")) return false;
  const time = timeString.slice(0, 5);
  return time >= CLASS_HOURS_START && time <= CLASS_HOURS_END;
}

// Smallest date a schedule's date input may show. A record being edited can
// keep a date that has since passed, but can't be moved to another past date.
export function minScheduleDate(originalDate) {
  const today = todayDateString();
  return originalDate && originalDate < today ? originalDate : today;
}

// Events can be scheduled in the current year and the next one only, so the
// range moves forward by itself every New Year (the server checks the same).
export function maxScheduleDate() {
  return `${Number(todayDateString().slice(0, 4)) + 1}-12-31`;
}

export function isBeyondScheduleYears(dateString) {
  return Boolean(dateString) && dateString > maxScheduleDate();
}

export function scheduleYearsMessage() {
  const year = Number(todayDateString().slice(0, 4));
  return `Choose a date in ${year} or ${year + 1}.`;
}

// Title Case: capitalizes the first letter of every word and leaves the rest
// as typed, so "juan dela cruz" → "Juan Dela Cruz" while "McDonald" and
// "BSIT" stay as they are. Names also start a word after ' and - ("o'neil"
// → "O'Neil", "mary-jane" → "Mary-Jane"); other text only after spaces,
// ( and /, so "don't" stays "Don't".
export function toTitleCase(value, { name = false } = {}) {
  const wordStart = name ? /(^|[\s'(/-])(\p{Ll})/gu : /(^|[\s(/])(\p{Ll})/gu;
  return String(value ?? "").replace(wordStart, (_, separator, letter) => separator + letter.toUpperCase());
}

// The name suffixes the server accepts (backend/src/utils/validators.js
// VALID_SUFFIXES), offered as a dropdown wherever a name is entered.
export const SUFFIX_OPTIONS = ["Jr.", "Sr.", "II", "III", "IV"];

// A person's name, capitalized as it is typed (see toTitleCase).
export function formatPersonName(value) {
  return toTitleCase(value, { name: true });
}

// onBlur for any text field that should be in Title Case: rewrites the
// field's text and sends it through the field's own onChange, so it works
// with whatever state the form keeps. Add data-name to treat it as a name.
export function titleCaseOnBlur(event) {
  const field = event.target;
  const next = toTitleCase(field.value, { name: "name" in field.dataset });
  if (next === field.value) return;
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(field, next);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

// ── A member's details: Registration's rules ─────────────────────────────────
// Registration and Add Member (Members List) check the same fields with these,
// so both accept exactly the same input and show the same messages. The
// server checks them again (backend/src/utils/validators.js).

// What may be typed at all: other characters are ignored as they are typed.
export const NAME_TYPING = /^[A-Za-z\s'-]*$/;
export const STUDENT_NUMBER_TYPING = /^[0-9-]*$/;
export const SECTION_TYPING = /^\d*$/;

const NAME_PATTERN = /^[A-Za-z\s'-]+$/;
// At least 2 letters, like the server (isValidName).
const isName = (value) => value.trim().length >= 2 && NAME_PATTERN.test(value.trim());

// Each returns the message to show, or "" when the value is fine.
export const memberDetailRules = {
  firstName: (value) => (!value.trim() ? "First name is required." : !isName(value) ? "Invalid first name." : ""),
  lastName: (value) => (!value.trim() ? "Last name is required." : !isName(value) ? "Invalid last name." : ""),
  middleName: (value) => (value.trim() && !isName(value) ? "Invalid middle name." : ""),
  sex: (value) => (!value ? "Please select a sex." : ""),
  studentNumber: (value) => (!value.trim() ? "Student number is required." : studentNumberError(value.trim()) || ""),
  yearLevel: (value) => (!value ? "Please select a year level." : ""),
  section: (value) => {
    const number = Number(value);
    if (!value.trim()) return "Section is required.";
    return !Number.isInteger(number) || number < 1 || number > 99 ? "Section must be between 1 and 99." : "";
  },
  // A CvSU email unless the student has none, then any valid email.
  email: (value, hasCvsuEmail) => {
    if (hasCvsuEmail) return !value.trim() ? "CvSU email is required." : !value.endsWith("@cvsu.edu.ph") ? "Must be a valid @cvsu.edu.ph email." : "";
    return !value.trim() ? "Email address is required." : !/\S+@\S+\.\S+/.test(value) ? "Enter a valid email address." : "";
  },
};

// Registration's password rule (the server checks the same: validators.js
// isValidPassword). Used by Registration and the account setup page.
export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&.#_-])[A-Za-z\d@$!%*?&.#_-]{8,}$/;

// { password?, confirmPassword? } messages; empty when both are fine.
export function passwordErrors({ password, confirmPassword }) {
  const errors = {};
  if (!password) errors.password = "Password is required.";
  else if (!PASSWORD_PATTERN.test(password)) {
    errors.password = "Password must contain uppercase, lowercase, number, special character, and be at least 8 characters.";
  }
  if (!confirmPassword) errors.confirmPassword = "Please confirm your password.";
  else if (password !== confirmPassword) errors.confirmPassword = "Passwords do not match.";
  return errors;
}
