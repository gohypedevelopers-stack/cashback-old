'use strict';

/**
 * Tool input validation. Strict tool schemas guarantee shape/types, but ranges
 * (minimum/maximum are not supported in strict schemas) are enforced here.
 */

class ToolInputError extends Error {
  constructor(message, field) {
    super(message);
    this.name = 'ToolInputError';
    this.code = 'INVALID_INPUT';
    this.field = field || null;
  }
}

function parseNumeric(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  const s = String(value).trim().toLowerCase().replace(/[,₹\s]/g, '').replace(/^rs\.?/, '');
  const m = /^(-?\d+(?:\.\d+)?)(k|l|lakh|lakhs|lac|cr|crore|crores)?%?$/.exec(s);
  if (!m) return NaN;
  const mult = { k: 1e3, l: 1e5, lakh: 1e5, lakhs: 1e5, lac: 1e5, cr: 1e7, crore: 1e7, crores: 1e7 }[m[2]] || 1;
  return Number(m[1]) * mult;
}

/**
 * readNumber(input, 'years', { min: 1, max: 50, required: true, integer: false, defaultValue })
 */
function readNumber(input, key, { min = -Infinity, max = Infinity, required = false, integer = false, defaultValue = null, label } = {}) {
  const raw = input ? input[key] : undefined;
  const name = label || key;
  if (raw == null || raw === '') {
    if (required) throw new ToolInputError(`${name} is required`, key);
    return defaultValue;
  }
  let n = parseNumeric(raw);
  if (!Number.isFinite(n)) throw new ToolInputError(`${name} must be a number`, key);
  if (integer) n = Math.round(n);
  if (n < min || n > max) throw new ToolInputError(`${name} must be between ${min} and ${max}`, key);
  return n;
}

function readString(input, key, { required = false, max = 200, defaultValue = null } = {}) {
  const raw = input ? input[key] : undefined;
  if (raw == null || String(raw).trim() === '') {
    if (required) throw new ToolInputError(`${key} is required`, key);
    return defaultValue;
  }
  const s = String(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max).trim() : s;
}

function readEnum(input, key, allowed, { required = false, defaultValue = null } = {}) {
  const raw = input ? input[key] : undefined;
  if (raw == null || raw === '') {
    if (required) throw new ToolInputError(`${key} is required`, key);
    return defaultValue;
  }
  // Strict outputs don't guarantee enum casing - compare case-insensitively.
  const v = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  const hit = allowed.find((a) => a.toLowerCase() === v);
  if (!hit) {
    if (required) throw new ToolInputError(`${key} must be one of: ${allowed.join(', ')}`, key);
    return defaultValue;
  }
  return hit;
}

function ensureObject(input) {
  if (input == null) return {};
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      throw new ToolInputError('tool input is not valid JSON');
    }
  }
  if (typeof input !== 'object' || Array.isArray(input)) throw new ToolInputError('tool input must be an object');
  return input;
}

// AMFI best-practice guidelines for distributors' calculators (circular 109/2023-24, table revised by
// 109-A, 10 Sep 2024): the user may choose an assumed return only between 2% and 13% a year, and the
// rate and its basis must be stated. Applied to the wealth vertical (the financial-planning tenant).
const AMFI_RETURN_RANGE = { min: 2, max: 13 };
const AMFI_NOTE =
  'AMFI best-practice guidelines limit illustrative calculator returns to 2-13% a year, so this was capped';

/**
 * Reads an assumed annual return (%). For wealth tenants the value is clamped into the AMFI range and
 * `{ value, capped, requested, note }` reports it; other tenants get the plain validated number.
 */
function readIllustrativeReturn(input, key, ctx, { required = false, defaultValue = null } = {}) {
  const requested = readNumber(input, key, { required, min: 0, max: 30, defaultValue });
  const isWealth = Boolean(ctx && ctx.tenant && ctx.tenant.vertical === 'wealth');
  if (!isWealth || requested === null) return { value: requested, capped: false, requested, note: null };
  const value = Math.min(AMFI_RETURN_RANGE.max, Math.max(AMFI_RETURN_RANGE.min, requested));
  const capped = value !== requested;
  return { value, capped, requested, note: capped ? `${AMFI_NOTE} (asked ${requested}%, used ${value}%).` : null };
}

module.exports = {
  ToolInputError,
  readNumber,
  readString,
  readEnum,
  ensureObject,
  parseNumeric,
  readIllustrativeReturn,
  AMFI_RETURN_RANGE,
};
