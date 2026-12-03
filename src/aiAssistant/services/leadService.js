'use strict';

/**
 * Lead scoring + stage machine (ARCHITECTURE §8.2).
 *
 *   upsertLeadProfile({ conversation, fields, signals? }) -> Lead
 *   setStage({ leadId, stage }) -> Lead
 *   computeScore(lead, { messageCount, hasBooking, intentSignal }) -> { score, stage }
 *   onBookingCreated({ conversationId, leadId?, booking }) -> Lead
 *
 * Score 0-100: +4 per known field (name, city, age, occupation/company, goals, amount,
 * horizon, risk; education: name, city, age, occupation = current education, goals, interests)
 * up to 32; amount quality (+15 high / +8 otherwise; education: a budget is always +8); intent signal
 * (exploring +5, comparing +10, ready_to_invest +25, wants_call +25, not_interested -20);
 * engagement (>=6 messages +8, >=12 +12); booking +25. Stage: <15 new, <45 engaged,
 * else qualified; a confirmed booking -> booked. booked/converted/lost are never
 * auto-downgraded (a booking may still lift a lost lead to booked).
 */

const runtime = require('../engine/tools/runtime');

const STAGES = ['new', 'engaged', 'qualified', 'booked', 'converted', 'lost'];
const STICKY_STAGES = new Set(['booked', 'converted', 'lost']);
const INTENT_POINTS = { exploring: 5, comparing: 10, ready_to_invest: 25, wants_call: 25, not_interested: -20 };
const INTENT_SIGNALS = Object.keys(INTENT_POINTS);
const FREQUENCIES = ['monthly_sip', 'lumpsum', 'both'];
const RISK_PROFILES = ['conservative', 'moderate', 'aggressive'];
const GENERIC_NAMES = new Set([
  'customer', 'user', 'guest', 'visitor', 'you', 'me', 'unknown', 'anonymous', 'test', 'demo', 'demo user',
  'na', 'n/a', 'none', 'null', 'client', 'sir', 'madam', 'friend', 'whatsapp user', 'simulator',
]);

// ------------------------------------------------------------------ per-conversation lock

const locks = new Map();

function withLock(key, fn) {
  const k = String(key || 'none');
  const prev = locks.get(k) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(k, tail);
  tail.then(() => {
    if (locks.get(k) === tail) locks.delete(k);
  });
  return run;
}

// ------------------------------------------------------------------ helpers

function num(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'object' && typeof value.toNumber === 'function') return value.toNumber();
  const n = Number(String(value).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function cleanString(value, max = 120) {
  if (value == null) return null;
  const s = String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  return s.length > max ? s.slice(0, max).trim() : s;
}

function isUsableName(name) {
  const s = cleanString(name, 60);
  if (!s || s.length < 2) return false;
  if (GENERIC_NAMES.has(s.toLowerCase())) return false;
  return /\p{L}/u.test(s);
}

function cleanList(value, maxItems = 10, maxLen = 60) {
  let arr = value;
  if (typeof arr === 'string') arr = arr.split(/[,;\n]|\band\b/);
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const s = cleanString(item, maxLen);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch (_) {
      return [value];
    }
  }
  return [];
}

function getTenantVertical(tenantKey) {
  try {
    // eslint-disable-next-line global-require
    const tenant = require('../tenants').getTenant(tenantKey);
    return tenant ? tenant.vertical : 'wealth';
  } catch (_) {
    return 'wealth';
  }
}

/**
 * Normalizes lead fields from tool input (snake_case) or service callers (camelCase).
 * Invalid values are dropped silently; returns { fields, rejected }.
 */
function sanitizeFields(input = {}) {
  const src = input || {};
  const pick = (...keys) => {
    for (const k of keys) if (src[k] !== undefined && src[k] !== null && src[k] !== '') return src[k];
    return undefined;
  };
  const fields = {};
  const rejected = [];

  const name = pick('name');
  if (name !== undefined) {
    if (isUsableName(name)) fields.name = cleanString(name, 60);
    else rejected.push('name');
  }
  const city = pick('city');
  if (city !== undefined) {
    const c = cleanString(city, 60);
    if (c && /\p{L}/u.test(c)) fields.city = c;
    else rejected.push('city');
  }
  const age = pick('age');
  if (age !== undefined) {
    const a = Math.round(num(age));
    if (Number.isFinite(a) && a >= 10 && a <= 100) fields.age = a;
    else rejected.push('age');
  }
  for (const [key, col] of [['occupation', 'occupation'], ['company', 'company']]) {
    const v = pick(key);
    if (v !== undefined) {
      const c = cleanString(v, 80);
      if (c) fields[col] = c;
      else rejected.push(key);
    }
  }
  const email = pick('email');
  if (email !== undefined) {
    const e = cleanString(email, 120);
    if (e && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) fields.email = e.toLowerCase();
    else rejected.push('email');
  }
  const income = pick('monthly_income', 'monthlyIncome');
  if (income !== undefined) {
    const n = num(income);
    if (n != null && n > 0 && n < 1e10) fields.monthlyIncome = Math.round(n);
    else rejected.push('monthly_income');
  }
  const amount = pick('investment_amount', 'investmentAmount');
  if (amount !== undefined) {
    const n = num(amount);
    if (n != null && n > 0 && n < 1e11) fields.investmentAmount = Math.round(n);
    else rejected.push('investment_amount');
  }
  const freq = pick('investment_frequency', 'investmentFrequency');
  if (freq !== undefined) {
    const f = String(freq).toLowerCase().trim();
    if (FREQUENCIES.includes(f)) fields.investmentFrequency = f;
    else rejected.push('investment_frequency');
  }
  const horizon = pick('investment_horizon_years', 'investmentHorizonYears');
  if (horizon !== undefined) {
    const h = Math.round(num(horizon));
    if (Number.isFinite(h) && h >= 0 && h <= 60) fields.investmentHorizonYears = h;
    else rejected.push('investment_horizon_years');
  }
  const goals = pick('goals');
  if (goals !== undefined) {
    const g = cleanList(goals);
    if (g.length) fields.goals = g;
  }
  const interests = pick('interests');
  if (interests !== undefined) {
    const i = cleanList(interests);
    if (i.length) fields.interests = i;
  }
  const risk = pick('risk_profile', 'riskProfile');
  if (risk !== undefined) {
    const r = String(risk).toLowerCase().trim();
    if (RISK_PROFILES.includes(r)) fields.riskProfile = r;
  }
  const riskScore = pick('risk_score', 'riskScore');
  if (riskScore !== undefined) {
    const r = Math.round(num(riskScore));
    if (Number.isFinite(r) && r >= 0 && r <= 100) fields.riskScore = r;
  }
  const notes = pick('notes');
  if (notes !== undefined) {
    const n = cleanString(notes, 500);
    if (n) fields.notes = n;
  }
  const phone = pick('phone');
  if (phone !== undefined) {
    const p = cleanString(phone, 20);
    if (p && /\d{6,}/.test(p.replace(/\D/g, ''))) fields.phone = p;
  }
  const source = pick('source');
  if (source !== undefined) fields.source = cleanString(source, 30);
  return { fields, rejected };
}

function mergeFields(existing, incoming) {
  const out = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (key === 'goals' || key === 'interests') {
      const merged = cleanList([...asArray(existing && existing[key]), ...value], 12);
      const before = JSON.stringify(cleanList(asArray(existing && existing[key]), 12));
      if (JSON.stringify(merged) !== before) out[key] = merged;
    } else if (key === 'notes') {
      const prev = existing && existing.notes ? String(existing.notes) : '';
      if (!prev.includes(value)) out.notes = (prev ? `${prev}\n• ${value}` : `• ${value}`).slice(-1500);
    } else if (existing == null || existing[key] !== value) {
      const prev = existing ? existing[key] : undefined;
      if (prev == null || num(prev) !== num(value) || String(prev) !== String(value)) out[key] = value;
    }
  }
  return out;
}

function isHighValueAmount(lead, vertical) {
  const amount = num(lead.investmentAmount);
  if (!amount) return false;
  if (vertical === 'rewards') return amount >= 100000;
  // A course budget is not an investment ticket size - the wealth thresholds don't apply.
  if (vertical === 'education') return false;
  const freq = lead.investmentFrequency;
  if (freq === 'lumpsum') return amount >= 500000;
  if (freq === 'monthly_sip' || freq === 'both') return amount >= 10000;
  return amount >= 10000;
}

/**
 * @returns {{ score: number, stage: string }} stage is the score-implied stage (no stickiness applied)
 */
function computeScore(lead = {}, { messageCount = 0, hasBooking = false, intentSignal = null } = {}) {
  const l = lead || {};
  const vertical = getTenantVertical(l.tenantKey);
  const goals = asArray(l.goals);
  const interests = asArray(l.interests);
  const fields =
    vertical === 'education'
      ? [l.name, l.city, l.age, l.occupation || l.company, goals.length ? goals : null, interests.length ? interests : null]
      : [
          l.name,
          l.city,
          l.age,
          l.occupation || l.company,
          goals.length ? goals : null,
          num(l.investmentAmount),
          l.investmentHorizonYears != null ? String(l.investmentHorizonYears) : null,
          l.riskProfile,
        ];
  const known = fields.filter((v) => v != null && v !== '' && !(Array.isArray(v) && !v.length)).length;
  let score = Math.min(32, known * 4);
  if (num(l.investmentAmount)) score += isHighValueAmount(l, vertical) ? 15 : 8;
  if (intentSignal && Object.prototype.hasOwnProperty.call(INTENT_POINTS, intentSignal)) score += INTENT_POINTS[intentSignal];
  const mc = Number(messageCount) || 0;
  if (mc >= 12) score += 12;
  else if (mc >= 6) score += 8;
  if (hasBooking) score += 25;
  score = Math.max(0, Math.min(100, Math.round(score)));
  let stage;
  if (hasBooking) stage = 'booked';
  else if (score < 15) stage = 'new';
  else if (score < 45) stage = 'engaged';
  else stage = 'qualified';
  return { score, stage };
}

function resolveStage(current, computed, hasBooking) {
  if (current === 'converted') return 'converted';
  if (current === 'booked') return 'booked';
  if (current === 'lost') return hasBooking ? 'booked' : 'lost';
  return hasBooking ? 'booked' : computed;
}

function missingFieldsFor(lead, vertical) {
  const l = lead || {};
  if (vertical === 'education') {
    // occupation = current education level or job ("12th Commerce (2026)", "B.Com graduate").
    const checks = [['name', l.name], ['city', l.city], ['occupation', l.occupation], ['interests', asArray(l.interests).length], ['goals', asArray(l.goals).length]];
    return checks.filter(([, v]) => v == null || v === '' || v === 0).map(([k]) => k);
  }
  const checks =
    vertical === 'rewards'
      ? [['name', l.name], ['company', l.company], ['city', l.city], ['interests', asArray(l.interests).length || asArray(l.goals).length]]
      : [
          ['name', l.name],
          ['age', l.age],
          ['city', l.city],
          ['goals', asArray(l.goals).length],
          ['investment_amount', num(l.investmentAmount)],
          ['investment_horizon_years', l.investmentHorizonYears],
          ['risk_profile', l.riskProfile],
        ];
  return checks.filter(([, v]) => v == null || v === '' || v === 0).map(([k]) => k);
}

// ------------------------------------------------------------------ public API

/**
 * Merges non-empty fields, recomputes score + stage; never downgrades booked/converted/lost.
 * signals: { intentSignal?, messageCount?, hasBooking? }
 */
async function upsertLeadProfile({ conversation, fields = {}, signals = {} } = {}) {
  if (!conversation || !conversation.id) throw new Error('upsertLeadProfile: conversation is required');
  return withLock(conversation.id, async () => {
    const store = await runtime.getStore();
    const existing = await store.leads.getByConversation(conversation.id);
    const { fields: clean } = sanitizeFields(fields);
    const changes = mergeFields(existing, clean);
    const metadata = conversation.metadata || {};
    const intentSignal = INTENT_SIGNALS.includes(signals.intentSignal)
      ? signals.intentSignal
      : INTENT_SIGNALS.includes(metadata.intentSignal)
        ? metadata.intentSignal
        : null;
    const messageCount = signals.messageCount != null ? signals.messageCount : conversation.messageCount || 0;
    const hasBooking =
      signals.hasBooking != null
        ? Boolean(signals.hasBooking)
        : Boolean(existing && ['booked', 'converted'].includes(existing.intentStage));
    const candidate = { ...(existing || {}), ...changes, tenantKey: conversation.tenantKey };
    const { score, stage } = computeScore(candidate, { messageCount, hasBooking, intentSignal });
    const intentStage = resolveStage(existing ? existing.intentStage : null, stage, hasBooking);
    const now = runtime.now();

    if (!existing) {
      const create = {
        tenantKey: conversation.tenantKey,
        ...changes,
        score,
        intentStage,
        source: changes.source || conversation.channel || null,
        lastActivityAt: now,
      };
      if (!create.phone && conversation.contactPhone) create.phone = conversation.contactPhone;
      return store.leads.upsertForConversation(conversation.id, create);
    }
    const patch = { ...changes };
    if (existing.score !== score) patch.score = score;
    if (existing.intentStage !== intentStage) patch.intentStage = intentStage;
    if (!existing.phone && conversation.contactPhone) patch.phone = conversation.contactPhone;
    patch.lastActivityAt = now;
    return store.leads.update(existing.id, patch);
  });
}

async function setStage({ leadId, stage } = {}) {
  if (!leadId) throw new Error('setStage: leadId is required');
  if (!STAGES.includes(stage)) {
    const err = new Error(`Invalid stage "${stage}"`);
    err.code = 'INVALID_STAGE';
    throw err;
  }
  const store = await runtime.getStore();
  const lead = await store.leads.getById(leadId);
  if (!lead) {
    const err = new Error('Lead not found');
    err.code = 'NOT_FOUND';
    throw err;
  }
  return withLock(lead.conversationId || leadId, () => store.leads.update(leadId, { intentStage: stage, lastActivityAt: runtime.now() }));
}

async function onBookingCreated({ conversationId, leadId, booking } = {}) {
  const store = await runtime.getStore();
  const convId = conversationId || (booking && booking.conversationId) || null;
  return withLock(convId || leadId || 'booking', async () => {
    let lead = leadId ? await store.leads.getById(leadId) : null;
    if (!lead && convId) lead = await store.leads.getByConversation(convId);
    const conversation = convId ? await store.conversations.getById(convId) : null;
    if (!lead) {
      if (!convId) return null;
      const tenantKey = (booking && booking.tenantKey) || (conversation && conversation.tenantKey);
      const seed = sanitizeFields({
        name: booking && booking.customerName,
        phone: booking && booking.customerPhone,
        source: (booking && booking.source) || (conversation && conversation.channel),
      }).fields;
      lead = await store.leads.upsertForConversation(convId, { tenantKey, ...seed, intentStage: 'new', score: 0 });
    }
    const intentSignal = conversation && conversation.metadata ? conversation.metadata.intentSignal : null;
    const { score } = computeScore(lead, {
      messageCount: conversation ? conversation.messageCount : 0,
      hasBooking: true,
      intentSignal,
    });
    const patch = {
      intentStage: lead.intentStage === 'converted' ? 'converted' : 'booked',
      score,
      lastActivityAt: runtime.now(),
    };
    if (!lead.name && booking && isUsableName(booking.customerName)) patch.name = cleanString(booking.customerName, 60);
    return store.leads.update(lead.id, patch);
  });
}

module.exports = {
  upsertLeadProfile,
  setStage,
  computeScore,
  onBookingCreated,
  sanitizeFields,
  missingFieldsFor,
  isUsableName,
  STAGES,
  INTENT_SIGNALS,
};
