'use strict';

/**
 * Pure helpers shared by the tools, the fallback engine and the reply composer:
 * Indian number formatting, IST date formatting, phone variants, truncation.
 */

const IST_OFFSET_MS = 330 * 60 * 1000;
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------------------------------------------------------------- numbers

function roundTo(n, decimals = 0) {
  const f = 10 ** decimals;
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}

/** Indian digit grouping: 1234567.8 -> "12,34,568" (decimals 0) */
function groupIndian(n, decimals = 0) {
  const value = Number(n);
  if (!Number.isFinite(value)) return '0';
  const negative = value < 0;
  const fixed = Math.abs(value).toFixed(decimals);
  const [intPart, decPart] = fixed.split('.');
  let grouped;
  if (intPart.length <= 3) {
    grouped = intPart;
  } else {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }
  return `${negative ? '-' : ''}${grouped}${decPart ? `.${decPart}` : ''}`;
}

/** "₹1,50,000" (paise shown only when meaningful and decimals requested) */
function formatINR(n, { decimals } = {}) {
  const value = Number(n) || 0;
  let d = decimals;
  if (d == null) d = Math.abs(value - Math.round(value)) >= 0.005 && Math.abs(value) < 100000 ? 2 : 0;
  return `₹${groupIndian(value, d)}`;
}

function trimNumber(n, maxDecimals = 2) {
  return String(roundTo(n, maxDecimals));
}

/** "₹49.96 lakh", "₹2.3 crore", "₹45,000" */
function formatINRShort(n) {
  const value = Number(n) || 0;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${trimNumber(abs / 1e7, 2)} crore`;
  if (abs >= 1e5) return `${sign}₹${trimNumber(abs / 1e5, 2)} lakh`;
  return formatINR(value, { decimals: 0 });
}

function clampNumber(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function toNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'object' && typeof value.toNumber === 'function') {
    const n = value.toNumber();
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(String(value).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------- IST dates

function toDate(value) {
  if (value instanceof Date) return value;
  if (value == null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Calendar parts of a moment in IST. */
function istParts(value) {
  const d = toDate(value) || new Date();
  const shifted = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(), // 0-based
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

/** UTC instant of IST midnight for the IST calendar day containing `value`, plus `addDays`. */
function startOfIstDay(value, addDays = 0) {
  const p = istParts(value);
  return new Date(Date.UTC(p.year, p.month, p.day + addDays, 0, 0, 0) - IST_OFFSET_MS);
}

function istDateString(value) {
  const p = istParts(value);
  return `${p.year}-${String(p.month + 1).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Parses "YYYY-MM-DD" as an IST calendar day -> UTC instant of its IST midnight. */
function parseIstDate(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (month < 0 || month > 11 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month, day) - IST_OFFSET_MS);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatClock(value) {
  const p = istParts(value);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${String(p.minute).padStart(2, '0')} ${p.hour < 12 ? 'am' : 'pm'}`;
}

/** "Tue 1 Dec · 11:00 am" (<= 24 chars; WhatsApp list row title) */
function formatSlotTitle(value) {
  const p = istParts(value);
  return `${WEEKDAYS_SHORT[p.weekday]} ${p.day} ${MONTHS_SHORT[p.month]} · ${formatClock(value)}`;
}

/** "Tue, 1 Dec · 11:00 am IST" */
function formatTimeLabel(value) {
  const p = istParts(value);
  return `${WEEKDAYS_SHORT[p.weekday]}, ${p.day} ${MONTHS_SHORT[p.month]} · ${formatClock(value)} IST`;
}

/** "Saturday, 28 November 2026, 3:42 pm IST" */
function formatNowLong(value) {
  const p = istParts(value);
  return `${WEEKDAYS_LONG[p.weekday]}, ${p.day} ${MONTHS_LONG[p.month]} ${p.year}, ${formatClock(value)} IST`;
}

function formatShortDate(value) {
  const p = istParts(value);
  return `${p.day} ${MONTHS_SHORT[p.month]} ${p.year}`;
}

function weekdayIndexFromName(name) {
  const s = String(name || '').toLowerCase().slice(0, 3);
  const map = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  return Object.prototype.hasOwnProperty.call(map, s) ? map[s] : null;
}

// ---------------------------------------------------------------- strings

function truncate(value, max, ellipsis = '…') {
  const s = String(value == null ? '' : value);
  if (s.length <= max) return s;
  if (max <= ellipsis.length) return s.slice(0, max);
  const cut = s.slice(0, max - ellipsis.length);
  const lastSpace = cut.lastIndexOf(' ');
  const base = lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,;:.\-–—·]+$/, '')}${ellipsis}`;
}

/** Truncates at a sentence boundary when possible. */
function truncateAtSentence(value, max) {
  const s = String(value == null ? '' : value).trim();
  if (s.length <= max) return s;
  const slice = s.slice(0, max);
  const lastStop = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('.\n'), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastStop > max * 0.5) return slice.slice(0, lastStop + 1);
  return truncate(s, max);
}

function cleanInline(value, max = 120) {
  const s = String(value == null ? '' : value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>`{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncate(s, max);
}

function safeJsonStringify(value) {
  try {
    return JSON.stringify(value);
  } catch (_) {
    return '{}';
  }
}

function preview(value, max = 160) {
  const s = typeof value === 'string' ? value : safeJsonStringify(value);
  return truncate(s, max);
}

// ---------------------------------------------------------------- phones

function digitsOnly(value) {
  return String(value || '').replace(/\D+/g, '');
}

/** Phone variants used to match User.phoneNumber (stored in mixed formats). */
function phoneVariants(phone) {
  const raw = String(phone || '').trim();
  const digits = digitsOnly(raw);
  if (digits.length < 10) return [];
  const last10 = digits.slice(-10);
  const variants = new Set([last10, `91${last10}`, `+91${last10}`, `0${last10}`, `+91 ${last10}`, digits, `+${digits}`]);
  if (raw) variants.add(raw);
  return Array.from(variants);
}

function maskPhone(phone) {
  const digits = digitsOnly(phone);
  if (!digits) return phone ? '***' : '';
  if (digits.length <= 4) return '****';
  return `${digits.slice(0, Math.min(2, digits.length - 4))}${'*'.repeat(Math.max(3, digits.length - 6))}${digits.slice(-4)}`;
}

// ---------------------------------------------------------------- async

function withTimeout(promise, ms, label = 'operation') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${ms}ms`);
      err.code = 'TIMEOUT';
      reject(err);
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function shortId(id) {
  return String(id || '').replace(/-/g, '').slice(0, 8).toUpperCase();
}

module.exports = {
  IST_OFFSET_MS,
  WEEKDAYS_SHORT,
  MONTHS_SHORT,
  roundTo,
  groupIndian,
  formatINR,
  formatINRShort,
  clampNumber,
  toNumber,
  toDate,
  istParts,
  startOfIstDay,
  istDateString,
  parseIstDate,
  formatClock,
  formatSlotTitle,
  formatTimeLabel,
  formatNowLong,
  formatShortDate,
  weekdayIndexFromName,
  truncate,
  truncateAtSentence,
  cleanInline,
  safeJsonStringify,
  preview,
  digitsOnly,
  phoneVariants,
  maskPhone,
  withTimeout,
  shortId,
};
