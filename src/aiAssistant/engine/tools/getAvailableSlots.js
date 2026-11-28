'use strict';

const runtime = require('./runtime');
const { createLogger } = require('../../config');
const { readEnum, readString } = require('./validation');
const {
  formatSlotTitle,
  formatTimeLabel,
  startOfIstDay,
  parseIstDate,
  istParts,
  weekdayIndexFromName,
  truncate,
  toDate,
} = require('./helpers');

const log = createLogger('tool:slots');
const name = 'get_available_slots';
const PERIODS = ['morning', 'afternoon', 'evening', 'any'];

const definition = {
  name,
  description:
    "Finds open call slots (IST) with this business's team. Call it as soon as the customer asks for a call or demo, or " +
    'shows they are ready to invest. A tappable WhatsApp list of the returned slots is attached to your reply ' +
    'automatically, so in your text just invite them to pick one (name at most 2-3 options). Pass their preferred day ' +
    'and time of day if they gave one.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      preferred_day: {
        type: 'string',
        description: '"today", "tomorrow", "this_week", a weekday like "monday", or a date "YYYY-MM-DD". Omit for the next available slots.',
      },
      period: {
        type: 'string',
        enum: PERIODS,
        description: 'morning = before 12 pm, afternoon = 12-4 pm, evening = after 4 pm, any = no preference',
      },
    },
    required: [],
    additionalProperties: false,
  },
};

const ensuredTenants = new Set();

async function ensureAdvisors(bookingService, tenantKey) {
  if (ensuredTenants.has(tenantKey) || typeof bookingService.ensureDefaultAdvisors !== 'function') return;
  try {
    await bookingService.ensureDefaultAdvisors(tenantKey);
    ensuredTenants.add(tenantKey);
  } catch (err) {
    log.warn(`ensureDefaultAdvisors(${tenantKey}) failed: ${err && err.message}`);
  }
}

/** Maps a free-form day preference to { from, days, label }. */
function resolveDay(pref, now, daysAhead = 7) {
  const p = String(pref || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!p || p === 'any' || p === 'anytime' || p === 'next available' || p === 'soonest' || p === 'asap') {
    return { from: now, days: daysAhead, label: '' };
  }
  if (p === 'today' || p === 'aaj' || p === 'now') return { from: now, days: 1, label: 'today' };
  if (p === 'tomorrow' || p === 'kal' || p === 'tmrw' || p === 'tmr') return { from: startOfIstDay(now, 1), days: 1, label: 'tomorrow' };
  if (p === 'day after tomorrow' || p === 'parso' || p === 'parson') return { from: startOfIstDay(now, 2), days: 1, label: 'the day after tomorrow' };
  if (p === 'this week' || p === 'week' || p === 'this weekday' || p === 'weekdays') return { from: now, days: daysAhead, label: 'this week' };
  if (p === 'next week') {
    const wd = istParts(now).weekday;
    const toMonday = ((8 - wd) % 7) || 7;
    return { from: startOfIstDay(now, toMonday), days: 7, label: 'next week' };
  }
  if (p === 'weekend' || p === 'this weekend') {
    const wd = istParts(now).weekday;
    const toSat = (6 - wd + 7) % 7;
    return { from: toSat === 0 ? now : startOfIstDay(now, toSat), days: 2, label: 'this weekend' };
  }
  const iso = parseIstDate(p);
  if (iso) {
    const from = iso.getTime() < now.getTime() ? now : iso;
    return { from, days: 1, label: `on ${p}` };
  }
  const wdIdx = weekdayIndexFromName(p.replace(/^(this|next|coming)\s+/, ''));
  if (wdIdx != null) {
    const today = istParts(now).weekday;
    let delta = (wdIdx - today + 7) % 7;
    if (/^next\s/.test(p) && delta === 0) delta = 7;
    return { from: delta === 0 ? now : startOfIstDay(now, delta), days: 1, label: `on ${p.replace(/^(this|next|coming)\s+/, '')}` };
  }
  return { from: now, days: daysAhead, label: '' };
}

/** Normalizes a bookingService Slot into what the composer/metadata need. */
function normalizeSlot(s) {
  const startAt = toDate(s.startAt);
  const endAt = toDate(s.endAt);
  const advisorName = s.advisorName || (s.advisor && s.advisor.name) || 'Advisor';
  const advisorTitle = s.advisorTitle || (s.advisor && s.advisor.title) || '';
  return {
    slotId: s.slotId,
    advisorId: s.advisorId || null,
    advisorName,
    advisorTitle,
    startAt: startAt ? startAt.toISOString() : null,
    endAt: endAt ? endAt.toISOString() : null,
    label: startAt ? formatTimeLabel(startAt) : s.label || '',
    title: startAt ? formatSlotTitle(startAt) : truncate(s.label || s.slotId, 24),
    description: truncate(advisorTitle ? `${advisorName} · ${advisorTitle}` : advisorName, 72),
  };
}

function compactSlot(s) {
  return {
    slotId: s.slotId,
    title: s.title,
    description: s.description,
    label: s.label,
    advisorName: s.advisorName,
    advisorTitle: s.advisorTitle,
    startAt: s.startAt,
  };
}

async function fetchSlots(ctx, { from, days, period = 'any', limit = 8 }) {
  const bookingService = runtime.getBookingService();
  if (!bookingService || typeof bookingService.getAvailableSlots !== 'function') return null;
  await ensureAdvisors(bookingService, ctx.tenant.key);
  const now = ctx.now || runtime.now();
  const slots = await bookingService.getAvailableSlots({ tenantKey: ctx.tenant.key, from, days, period, limit, now });
  return (Array.isArray(slots) ? slots : []).filter((s) => s && s.slotId).slice(0, limit).map(normalizeSlot);
}

function offerSlots(ctx, slots) {
  if (!ctx.turnState) return;
  ctx.turnState.offeredSlots = slots;
  ctx.turnState.patchMetadata({
    lastSlots: slots.map(compactSlot),
    lastSlotsAt: (ctx.now || runtime.now()).toISOString(),
  });
}

async function handler(input, ctx) {
  const now = ctx.now || runtime.now();
  const preferredDay = readString(input, 'preferred_day', { max: 40 });
  const period = readEnum(input, 'period', PERIODS, { defaultValue: 'any' });
  const daysAhead = (ctx.tenant.booking && ctx.tenant.booking.daysAhead) || 7;
  const { from, days, label } = resolveDay(preferredDay, now, daysAhead);

  let slots = await fetchSlots(ctx, { from, days, period, limit: 8 });
  if (slots === null) {
    return {
      slots: [],
      note: 'Booking is unavailable right now. Offer to have the team call back instead (escalate_to_human).',
    };
  }
  let note = '';
  if (!slots.length && (label || period !== 'any')) {
    slots = await fetchSlots(ctx, { from: now, days: daysAhead, period: 'any', limit: 8 });
    note = `No open slots ${[label, period !== 'any' ? `in the ${period}` : ''].filter(Boolean).join(' ')}; these are the next available ones. `;
  }
  if (!slots.length) {
    return {
      slots: [],
      note: `No open slots in the next ${daysAhead} days. Offer to have the team call back (escalate_to_human).`,
    };
  }
  offerSlots(ctx, slots);
  return {
    slots: slots.map((s) => ({ slot_id: s.slotId, label: `${s.title} with ${s.advisorName}${s.advisorTitle ? ` (${s.advisorTitle})` : ''}` })),
    note: `${note}A tappable list of these slots is attached to your reply automatically - just invite the customer to pick one.`,
  };
}

module.exports = {
  name,
  label: 'Slot finder',
  definition,
  handler,
  resolveDay,
  normalizeSlot,
  compactSlot,
  fetchSlots,
  offerSlots,
  __resetForTests: () => ensuredTenants.clear(),
};
