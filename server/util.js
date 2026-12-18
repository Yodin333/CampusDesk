'use strict';

/**
 * Shared server helpers: errors, dates, money, text and small SQL utilities.
 * Everything in this file is pure (no database access) so it is easy to test.
 */

class HttpError extends Error {
  constructor(status, message, fields = undefined) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.fields = fields;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const DATETIME_LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const pad = (n) => String(n).padStart(2, '0');

/** ISO date (YYYY-MM-DD) in the server's local timezone. */
function localDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** ISO timestamp in UTC. Used for created_at / updated_at. */
function nowIso() {
  return new Date().toISOString();
}

/** Today's month (YYYY-MM) in the server's local timezone. */
function currentMonth() {
  return localDate().slice(0, 7);
}

/**
 * Strictly validate a calendar date. Unlike Date.parse, this rejects
 * 2026-02-31, 2026-13-01 and similar impossible values.
 */
function isDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 2200) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isMonth(value) {
  if (typeof value !== 'string' || !MONTH_RE.test(value)) return false;
  const [y, m] = value.split('-').map(Number);
  return y >= 1900 && y <= 2200 && m >= 1 && m <= 12;
}

function isDateTimeLocal(value) {
  if (typeof value !== 'string' || !DATETIME_LOCAL_RE.test(value)) return false;
  return isDate(value.slice(0, 10));
}

/** Days in a given month, e.g. daysInMonth(2024, 2) === 29. */
function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

/** Add whole days to an ISO date, returning an ISO date. */
function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return localDate(dt);
}

/**
 * Next occurrence of a task/transaction date.
 * frequency: daily | weekdays | weekly | monthly | yearly
 */
function nextOccurrence(iso, frequency) {
  if (!isDate(iso)) return null;
  if (frequency === 'daily') return addDays(iso, 1);
  if (frequency === 'weekdays') {
    let next = addDays(iso, 1);
    let guard = 0;
    while (guard++ < 7) {
      const [y, m, d] = next.split('-').map(Number);
      const dow = new Date(y, m - 1, d).getDay();
      if (dow !== 0 && dow !== 6) return next;
      next = addDays(next, 1);
    }
    return next;
  }
  if (frequency === 'weekly') return addDays(iso, 7);
  if (frequency === 'monthly' || frequency === 'yearly') {
    const [y, m, d] = iso.split('-').map(Number);
    const months = frequency === 'yearly' ? 12 : 1;
    const target = new Date(y, m - 1 + months, 1);
    const year = target.getFullYear();
    const month = target.getMonth() + 1;
    const day = Math.min(d, daysInMonth(year, month));
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  return null;
}

/**
 * Convert a user-entered amount (number or decimal string) to integer minor
 * units (paisa). Parsing the string directly avoids floating point drift.
 */
function amountToMinor(value, { field = 'amount', allowZero = false, max = 100_000_000 } = {}) {
  let raw = value;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) throw new HttpError(400, `${field} must be a number`);
    raw = String(raw);
  }
  raw = String(raw ?? '').trim().replace(/,/g, '');
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(raw)) {
    throw new HttpError(400, `${field} must be a positive amount with at most 2 decimal places`);
  }
  const [whole, frac = ''] = raw.split('.');
  const minor = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(minor)) throw new HttpError(400, `${field} is too large`);
  if (!allowZero && minor <= 0) throw new HttpError(400, `${field} must be greater than 0`);
  if (minor > max * 100) throw new HttpError(400, `${field} is too large`);
  return minor;
}

function minorToNumber(minor) {
  return Number(minor) / 100;
}

/** Round a minor-unit value safely. */
function roundMinor(value) {
  return Math.round(Number(value) || 0);
}

function parseTags(raw, { max = 12, maxLength = 30 } = {}) {
  if (raw === null || raw === undefined || raw === '') return [];
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = raw.split(',');
    }
  }
  if (!Array.isArray(list)) throw new HttpError(400, 'tags must be a list of text values');
  const seen = new Set();
  const tags = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new HttpError(400, 'tags must be a list of text values');
    const tag = item.trim().replace(/^#/, '').replace(/\s+/g, ' ');
    if (!tag) continue;
    if (tag.length > maxLength) throw new HttpError(400, `each tag must be at most ${maxLength} characters`);
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  if (tags.length > max) throw new HttpError(400, `at most ${max} tags are allowed`);
  return tags;
}

/**
 * Escape a value for a LIKE query and return the pattern. We use `LIKE ? ESCAPE '\'`.
 */
function likePattern(text) {
  return '%' + String(text).replace(/[\\%_]/g, '\\$&') + '%';
}

function parseId(value, field = 'id') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, `${field} is invalid`);
  return id;
}

/** Parse a non-negative integer query param with a default. */
function intParam(value, fallback, { min = 0, max = 1000 } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) return fallback;
  return n;
}

function sqlIn(values) {
  return values.map(() => '?').join(', ');
}

/** Safe JSON.parse for database text columns. */
function parseJson(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function monthBounds(month) {
  const [y, m] = month.split('-').map(Number);
  const last = daysInMonth(y, m);
  return { from: `${month}-01`, to: `${month}-${pad(last)}` };
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

function monthRange(endMonth, count) {
  const months = [];
  for (let i = count - 1; i >= 0; i--) months.push(shiftMonth(endMonth, -i));
  return months;
}

function clampText(value, max) {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max) : text;
}

module.exports = {
  HttpError,
  DATE_RE,
  MONTH_RE,
  pad,
  localDate,
  nowIso,
  currentMonth,
  isDate,
  isMonth,
  isDateTimeLocal,
  daysInMonth,
  addDays,
  nextOccurrence,
  amountToMinor,
  minorToNumber,
  roundMinor,
  parseTags,
  likePattern,
  parseId,
  intParam,
  sqlIn,
  parseJson,
  monthBounds,
  shiftMonth,
  monthRange,
  clampText,
};
