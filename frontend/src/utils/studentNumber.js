// Student numbers. The current format is YYYY-100-N or YYYY-200-N (the third
// part has no fixed length), required from 2022 on. Students who entered in
// 2021 or earlier may instead have the older all-digit number: the year plus
// 4 to 7 digits (8 to 11 digits in all). The server applies the same rule
// (backend/src/utils/validators.js); keep the two in step.
import { LIMITS } from "./fieldLimits.js";

const STUDENT_NUMBER_REGEX = /^\d{4}-(100|200)-\d+$/;
const OLD_STUDENT_NUMBER_REGEX = /^\d{8,11}$/;
const NEW_FORMAT_FROM_YEAR = 2022;
const OLDEST_OLD_FORMAT_YEAR = 2000;

// Why a student number is rejected, or null when it's valid.
export function studentNumberError(value) {
  if (value.length > LIMITS.studentNumber) return "Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.";
  if (STUDENT_NUMBER_REGEX.test(value)) return null;
  const year = /^\d{4}/.test(value) ? Number(value.slice(0, 4)) : null;
  if (year !== null && year >= NEW_FORMAT_FROM_YEAR) {
    return "From 2022 onward, use the format 2026-100-1234.";
  }
  if (year !== null && year >= OLDEST_OLD_FORMAT_YEAR) {
    if (OLD_STUDENT_NUMBER_REGEX.test(value)) return null;
    return "Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.";
  }
  return "Use your student number as printed on your ID, e.g. 2026-100-1234 or 202101234.";
}
