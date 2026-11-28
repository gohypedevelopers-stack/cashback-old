'use strict';

/**
 * Advisor slots and bookings (ARCHITECTURE.md §8.1).
 *
 * All calendar maths happens in India Standard Time with an explicit fixed offset
 * (UTC+05:30, no DST). Nothing here depends on the server's local time zone, so a
 * server running in UTC produces exactly the same slots as one running in IST.
 */

const crypto = require('node:crypto');
const { getStore } = require('../store');

const IST_OFFSET_MINUTES = 330;
const IST_OFFSET_MS = IST_OFFSET_MINUTES * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LEAD_TIME_MS = 60 * MINUTE_MS;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WEEKDAY_ALIASES = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const BOOKING_STATUSES = ['confirmed', 'cancelled', 'completed', 'no_show'];
const DEFAULT_MODES = ['phone', 'video'];

/** Mon–Sat 10:00–19:00 IST with a 13:30–14:30 lunch break; Sunday closed. */
const DEFAULT_WORKING_HOURS = Object.freeze({
  mon: [['10:00', '13:30'], ['14:30', '19:00']],
  tue: [['10:00', '13:30'], ['14:30', '19:00']],
  wed: [['10:00', '13:30'], ['14:30', '19:00']],
  thu: [['10:00', '13:30'], ['14:30', '19:00']],
  fri: [['10:00', '13:30'], ['14:30', '19:00']],
  sat: [['10:00', '13:30'], ['14:30', '19:00']],
  sun: [],
});

const codeError = (code, message, status = 400) => {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
};

// ---------------------------------------------------------------------------
// Tenants (engine module, lazily required)
// ---------------------------------------------------------------------------

const getTenantSafe = (tenantKey) => {
  if (!tenantKey) return null;
  try {
    const tenants = require('../tenants');
    return typeof tenants.getTenant === 'function' ? tenants.getTenant(tenantKey) || null : null;
  } catch {
    return null;
  }
};

const requireTenant = (tenantKey) => {
  const tenant = getTenantSafe(tenantKey);
  if (!tenant) throw codeError('TENANT_NOT_FOUND', `Unknown tenant "${tenantKey}"`, 404);
  return tenant;
};

// ---------------------------------------------------------------------------
// IST calendar helpers (explicit offset; never the process time zone)
// ---------------------------------------------------------------------------

/** IST wall-clock parts of an instant. */
const istParts = (instant) => {
  const shifted = new Date((instant instanceof Date ? instant.getTime() : Number(instant)) + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    seconds: shifted.getUTCSeconds(),
    ms: shifted.getUTCMilliseconds(),
  };
};

/** Epoch ms of 00:00 IST on the IST calendar day containing `instant`. */
const istDayStartMs = (instant) => {
  const p = istParts(instant);
  return Date.UTC(p.year, p.month - 1, p.day) - IST_OFFSET_MS;
};

/** Epoch ms for an IST wall-clock date + minutes after midnight. */
const istDateTimeMs = (year, month, day, minutes = 0) => Date.UTC(year, month - 1, day, 0, minutes) - IST_OFFSET_MS;

const pad2 = (n) => String(n).padStart(2, '0');

/** "YYYY-MM-DD" of the IST calendar day. */
const istDayKey = (instant) => {
  const p = istParts(instant);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
};

const parseDayKey = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const ms = istDateTimeMs(year, month, day, 0);
  const check = istParts(ms);
  if (check.year !== year || check.month !== month || check.day !== day) return null;
  return ms;
};

const parseHHMM = (value) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes !== 0)) return null;
  return hours * 60 + minutes;
};

/** Validated, sorted [[startMin, endMin], ...] for one weekday. */
const intervalsFor = (workingHours, dayKey) => {
  const source =
    workingHours && typeof workingHours === 'object' && !Array.isArray(workingHours) && Object.keys(workingHours).length
      ? workingHours
      : DEFAULT_WORKING_HOURS;
  const raw = Array.isArray(source[dayKey]) ? source[dayKey] : [];
  return raw
    .map((pair) => (Array.isArray(pair) && pair.length === 2 ? [parseHHMM(pair[0]), parseHHMM(pair[1])] : [null, null]))
    .filter(([start, end]) => start !== null && end !== null && end > start)
    .sort((a, b) => a[0] - b[0]);
};

/** Throws INVALID_INPUT when a workingHours object is malformed; returns a normalised copy. */
const normalizeWorkingHours = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw codeError('INVALID_INPUT', 'workingHours must be an object like { mon: [["10:00","13:30"]], ... }');
  }
  const out = {};
  for (const key of DAY_KEYS) {
    const day = value[key];
    if (day === undefined || day === null) {
      out[key] = [];
      continue;
    }
    if (!Array.isArray(day)) throw codeError('INVALID_INPUT', `workingHours.${key} must be an array of ["HH:MM","HH:MM"] pairs`);
    out[key] = day.map((pair) => {
      const start = Array.isArray(pair) ? parseHHMM(pair[0]) : null;
      const end = Array.isArray(pair) ? parseHHMM(pair[1]) : null;
      if (start === null || end === null || end <= start) {
        throw codeError('INVALID_INPUT', `workingHours.${key} has an invalid interval (use "HH:MM" and start < end)`);
      }
      return [String(pair[0]).trim().padStart(5, '0'), String(pair[1]).trim().padStart(5, '0')];
    });
  }
  return out;
};

const periodOfMinutes = (minutes) => (minutes < 12 * 60 ? 'morning' : minutes < 17 * 60 ? 'afternoon' : 'evening');

const normalizePeriod = (value) => {
  const s = String(value || '').trim().toLowerCase();
  return ['morning', 'afternoon', 'evening'].includes(s) ? s : null;
};

// ---------------------------------------------------------------------------
// Labels (Intl, en-IN, Asia/Kolkata) — composed from parts so the output never
// depends on ICU spacing quirks: "Mon, 30 Nov · 11:00 am"
// ---------------------------------------------------------------------------

const DAY_FORMAT = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });

const partsMap = (format, date) => {
  const out = {};
  for (const part of format.formatToParts(date)) out[part.type] = part.value;
  return out;
};

const formatDayLabel = (date) => {
  const p = partsMap(DAY_FORMAT, date);
  return `${p.weekday}, ${p.day} ${p.month}`;
};

const formatTimeLabel = (date) => {
  const p = partsMap(TIME_FORMAT, date);
  return `${Number(p.hour)}:${p.minute} ${String(p.dayPeriod || '').toLowerCase()}`.trim();
};

const formatSlotLabel = (date) => `${formatDayLabel(date)} · ${formatTimeLabel(date)}`;

const relativeDay = (startMs, nowMs) => {
  const diff = Math.round((istDayStartMs(startMs) - istDayStartMs(nowMs)) / DAY_MS);
  return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : null;
};

// ---------------------------------------------------------------------------
// Slot ids
// ---------------------------------------------------------------------------

const buildSlotId = (advisorId, startMs) => `slot_${advisorId}_${startMs}`;

/** "slot_<advisorId>_<startEpochMs>" -> { advisorId, startAt } | null (advisor ids may contain "_" or "-"). */
const parseSlotId = (slotId) => {
  if (typeof slotId !== 'string' || !slotId.startsWith('slot_')) return null;
  const lastUnderscore = slotId.lastIndexOf('_');
  if (lastUnderscore <= 4) return null;
  const advisorId = slotId.slice(5, lastUnderscore);
  const epoch = slotId.slice(lastUnderscore + 1);
  if (!advisorId || !/^\d{10,15}$/.test(epoch)) return null;
  const startAt = new Date(Number(epoch));
  if (Number.isNaN(startAt.getTime())) return null;
  return { advisorId, startAt };
};

// ---------------------------------------------------------------------------
// Advisors
// ---------------------------------------------------------------------------

/** Deterministic UUID (v5-style, SHA-1) so concurrent seeding never creates duplicates. */
const deterministicUuid = (name) => {
  const hash = crypto.createHash('sha1').update(`ai-assistant-advisor:${name}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

const seedKeyOf = (tenantKey, seed, index) =>
  `${tenantKey}:${seed.key || seed.id || seed.email || seed.name || `advisor-${index + 1}`}`.toLowerCase();

const seededByStore = new WeakMap(); // store -> Map(tenantKey -> Promise)

/**
 * Seeds tenant.booking.defaultAdvisors once per tenant (only when the tenant has no advisors at all,
 * so advisors an admin deactivated are never resurrected). Idempotent and race-safe.
 */
const ensureDefaultAdvisors = async (tenantKey, options = {}) => {
  const store = options.store || (await getStore());
  let perStore = seededByStore.get(store);
  if (!perStore) {
    perStore = new Map();
    seededByStore.set(store, perStore);
  }
  if (!perStore.has(tenantKey)) {
    const job = (async () => {
      const tenant = requireTenant(tenantKey);
      const existing = await store.advisors.list({ tenantKey, activeOnly: false });
      if (existing.length) return;
      const seeds = Array.isArray(tenant.booking && tenant.booking.defaultAdvisors) ? tenant.booking.defaultAdvisors : [];
      const defaultSlot = Number(tenant.booking && tenant.booking.slotMinutes) || 30;
      for (const [index, seed] of seeds.entries()) {
        if (!seed || !seed.name) continue;
        try {
          await store.advisors.create({
            id: deterministicUuid(seedKeyOf(tenantKey, seed, index)),
            tenantKey,
            name: seed.name,
            title: seed.title ?? null,
            email: seed.email ?? null,
            phone: seed.phone ?? null,
            languages: Array.isArray(seed.languages) ? seed.languages : null,
            specialties: Array.isArray(seed.specialties) ? seed.specialties : null,
            workingHours: seed.workingHours || DEFAULT_WORKING_HOURS,
            slotMinutes: Number(seed.slotMinutes) || defaultSlot,
            active: seed.active !== false,
            // Keep the configured order stable for round-robin.
            createdAt: new Date(Date.UTC(2026, 0, 1) + index * 1000),
          });
        } catch (error) {
          if (!error || error.code !== 'DUPLICATE') throw error;
        }
      }
    })();
    perStore.set(tenantKey, job);
    job.catch(() => perStore.delete(tenantKey));
  }
  await perStore.get(tenantKey);
  return store.advisors.list({ tenantKey, activeOnly: false });
};

/** True when `isDemo` tenant advisor e-mails come from the shipped seed (never mail them). */
const isSeededDemoAdvisor = (tenant, advisor) => {
  if (!tenant || !tenant.isDemo || !advisor) return false;
  const seeds = Array.isArray(tenant.booking && tenant.booking.defaultAdvisors) ? tenant.booking.defaultAdvisors : [];
  return seeds.some((seed, index) => deterministicUuid(seedKeyOf(tenant.key, seed, index)) === advisor.id || (seed.email && seed.email === advisor.email));
};

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

const slotMinutesOf = (advisor, tenant) => {
  const n = Number(advisor.slotMinutes) || Number(tenant && tenant.booking && tenant.booking.slotMinutes) || 30;
  return Math.max(5, Math.min(240, Math.floor(n)));
};

/** Resolves the IST day window [startDayMs, endDayMsExclusive) for a preferred-day hint. */
const resolveDayWindow = ({ preferredDay, baseMs, nowMs, days }) => {
  const todayMs = istDayStartMs(nowMs);
  const baseDayMs = Math.max(istDayStartMs(baseMs), todayMs);
  const hint = String(preferredDay || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (hint === 'today') return { start: todayMs, end: todayMs + DAY_MS };
  if (hint === 'tomorrow') return { start: todayMs + DAY_MS, end: todayMs + 2 * DAY_MS };
  if (hint === 'this_week') {
    const weekday = istParts(nowMs).weekday; // 0 = Sunday
    const daysToSunday = (7 - weekday) % 7;
    return { start: todayMs, end: todayMs + (daysToSunday + 1) * DAY_MS };
  }
  if (hint === 'next_week') {
    const weekday = istParts(nowMs).weekday;
    const daysToMonday = ((8 - weekday) % 7) || 7;
    const start = todayMs + daysToMonday * DAY_MS;
    return { start, end: start + 7 * DAY_MS };
  }
  if (Object.prototype.hasOwnProperty.call(WEEKDAY_ALIASES, hint)) {
    const target = WEEKDAY_ALIASES[hint];
    const weekday = istParts(nowMs).weekday;
    const start = todayMs + ((target - weekday + 7) % 7) * DAY_MS;
    return { start, end: start + DAY_MS };
  }
  const exact = parseDayKey(preferredDay);
  if (exact !== null) return { start: exact, end: exact + DAY_MS };
  return { start: baseDayMs, end: baseDayMs + days * DAY_MS };
};

/** k evenly spaced picks from an ordered list, always including the first (soonest) one. */
const spreadPick = (items, k) => {
  if (k <= 0) return [];
  if (items.length <= k) return items.slice();
  const picks = [];
  for (let i = 0; i < k; i += 1) picks.push(items[Math.floor((i * items.length) / k)]);
  return picks;
};

/**
 * Available slots: IST working hours, >= 60 min lead time, aligned to slotMinutes, skips confirmed
 * bookings, spread across days (and across each day), advisors assigned round-robin.
 *
 * opts: { tenantKey, from?, days?, period?, advisorId?, limit=8, day?|preferredDay?|date?, now? }
 */
const getAvailableSlots = async (opts = {}) => {
  const tenantKey = opts.tenantKey;
  const tenant = requireTenant(tenantKey);
  const store = opts.store || (await getStore());
  await ensureDefaultAdvisors(tenantKey, { store });
  let advisors = await store.advisors.list({ tenantKey, activeOnly: true });
  if (opts.advisorId) advisors = advisors.filter((advisor) => advisor.id === opts.advisorId);
  if (!advisors.length) return [];

  const nowMs = opts.now ? new Date(opts.now).getTime() : Date.now();
  const fromMs = opts.from ? new Date(opts.from).getTime() : nowMs;
  const baseMs = Number.isFinite(fromMs) ? fromMs : nowMs;
  const earliestMs = Math.max(nowMs + LEAD_TIME_MS, baseMs);
  const defaultDays = Number(tenant.booking && tenant.booking.daysAhead) || 7;
  const days = Math.max(1, Math.min(30, Math.floor(Number(opts.days) || defaultDays)));
  const limit = Math.max(1, Math.min(60, Math.floor(Number(opts.limit) || 8)));
  const period = normalizePeriod(opts.period);
  const window = resolveDayWindow({
    preferredDay: opts.day || opts.preferredDay || opts.date,
    baseMs,
    nowMs,
    days,
  });

  // Candidate times -> advisors free at that time.
  const byStart = new Map(); // startMs -> [{ advisor, endMs }]
  for (const advisor of advisors) {
    const slotMinutes = slotMinutesOf(advisor, tenant);
    const busy = (await store.bookings.listConfirmedForAdvisor(advisor.id, new Date(window.start), new Date(window.end))).map((b) => [
      new Date(b.startAt).getTime(),
      new Date(b.endAt).getTime(),
    ]);
    for (let dayMs = window.start; dayMs < window.end; dayMs += DAY_MS) {
      const intervals = intervalsFor(advisor.workingHours, DAY_KEYS[istParts(dayMs).weekday]);
      for (const [startMin, endMin] of intervals) {
        for (let t = Math.ceil(startMin / slotMinutes) * slotMinutes; t + slotMinutes <= endMin; t += slotMinutes) {
          const startMs = dayMs + t * MINUTE_MS;
          if (startMs < earliestMs) continue;
          if (period && periodOfMinutes(t) !== period) continue;
          const endMs = startMs + slotMinutes * MINUTE_MS;
          if (busy.some(([bStart, bEnd]) => bStart < endMs && bEnd > startMs)) continue;
          if (!byStart.has(startMs)) byStart.set(startMs, []);
          byStart.get(startMs).push({ advisor, endMs });
        }
      }
    }
  }
  if (!byStart.size) return [];

  // Spread: a few days, a few times per day, evenly across each day.
  const times = [...byStart.keys()].sort((a, b) => a - b);
  const daysWithSlots = [];
  for (const startMs of times) {
    const dayMs = istDayStartMs(startMs);
    const last = daysWithSlots[daysWithSlots.length - 1];
    if (last && last.dayMs === dayMs) last.times.push(startMs);
    else daysWithSlots.push({ dayMs, times: [startMs] });
  }
  const plannedDays = Math.min(daysWithSlots.length, Math.max(1, Math.ceil(limit / 3)));
  const chosen = [];
  let remaining = limit;
  for (let i = 0; i < daysWithSlots.length && remaining > 0; i += 1) {
    const quota = i < plannedDays ? Math.ceil(remaining / (plannedDays - i)) : remaining;
    const picks = spreadPick(daysWithSlots[i].times, quota);
    chosen.push(...picks);
    remaining -= picks.length;
  }
  chosen.sort((a, b) => a - b);

  // Round-robin advisors across the chosen times.
  const order = advisors.map((advisor) => advisor.id);
  let cursor = 0;
  return chosen.map((startMs) => {
    const free = byStart.get(startMs);
    let pick = free[0];
    for (let step = 0; step < order.length; step += 1) {
      const candidateId = order[(cursor + step) % order.length];
      const match = free.find((entry) => entry.advisor.id === candidateId);
      if (match) {
        pick = match;
        cursor = (order.indexOf(candidateId) + 1) % order.length;
        break;
      }
    }
    const start = new Date(startMs);
    const minutes = istParts(startMs).minutes;
    return {
      slotId: buildSlotId(pick.advisor.id, startMs),
      advisorId: pick.advisor.id,
      advisorName: pick.advisor.name,
      advisorTitle: pick.advisor.title ?? null,
      startAt: start.toISOString(),
      endAt: new Date(pick.endMs).toISOString(),
      label: formatSlotLabel(start),
      dayLabel: formatDayLabel(start),
      timeLabel: formatTimeLabel(start),
      dayKey: istDayKey(startMs),
      period: periodOfMinutes(minutes),
      relativeDay: relativeDay(startMs, nowMs),
    };
  });
};

/** True when `startMs` is on the advisor's slot grid and the whole slot fits a working interval (IST). */
const isAlignedToWorkingHours = (advisor, startMs, tenant) => {
  const slotMinutes = slotMinutesOf(advisor, tenant);
  const dayMs = istDayStartMs(startMs);
  const offsetMs = startMs - dayMs;
  if (offsetMs % MINUTE_MS !== 0) return false;
  const minutes = offsetMs / MINUTE_MS;
  if (minutes % slotMinutes !== 0) return false;
  return intervalsFor(advisor.workingHours, DAY_KEYS[istParts(dayMs).weekday]).some(
    ([startMin, endMin]) => minutes >= startMin && minutes + slotMinutes <= endMin,
  );
};

// ---------------------------------------------------------------------------
// Bookings
// ---------------------------------------------------------------------------

const slugify = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'advisor';

const randomRoomSuffix = (length = 8) => {
  const alphabet = 'abcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[bytes[i] % alphabet.length];
  return out;
};

const buildMeetingLink = (tenant) => `https://meet.jit.si/${slugify(tenant.shortName || tenant.name || tenant.key)}-${randomRoomSuffix(8)}`;

const lazyLeadService = () => {
  try {
    return require('./leadService');
  } catch {
    return null;
  }
};

const lazyNotifications = () => {
  try {
    return require('./notificationService');
  } catch {
    return null;
  }
};

const trimOrNull = (value, max) => {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
};

/**
 * Creates a confirmed booking. Throws Error with code SLOT_TAKEN | INVALID_SLOT | IN_PAST | ADVISOR_NOT_FOUND
 * (and TENANT_NOT_FOUND for an unknown tenant). Lead stage and advisor e-mail are best effort.
 */
const createBooking = async (input = {}) => {
  const tenant = requireTenant(input.tenantKey);
  const store = input.store || (await getStore());

  let advisorId = input.advisorId ? String(input.advisorId) : null;
  let startAt = input.startAt ? new Date(input.startAt) : null;
  if (input.slotId) {
    const parsed = parseSlotId(String(input.slotId));
    if (!parsed) throw codeError('INVALID_SLOT', 'That time slot is not valid any more. Please pick one of the listed slots.');
    advisorId = parsed.advisorId;
    startAt = parsed.startAt;
  }
  if (!advisorId || !startAt || Number.isNaN(startAt.getTime())) {
    throw codeError('INVALID_SLOT', 'A slotId (or advisorId + startAt) is required.');
  }

  const advisor = await store.advisors.getById(advisorId);
  if (!advisor || !advisor.active || advisor.tenantKey !== tenant.key) {
    throw codeError('ADVISOR_NOT_FOUND', 'That advisor is not available. Please pick another slot.', 404);
  }
  const nowMs = input.now ? new Date(input.now).getTime() : Date.now();
  if (startAt.getTime() <= nowMs) throw codeError('IN_PAST', 'That time has already passed. Please pick an upcoming slot.');
  if (!isAlignedToWorkingHours(advisor, startAt.getTime(), tenant)) {
    throw codeError('INVALID_SLOT', "That time is outside the advisor's working hours. Please pick one of the listed slots.");
  }

  const modes = Array.isArray(tenant.booking && tenant.booking.modes) && tenant.booking.modes.length ? tenant.booking.modes : DEFAULT_MODES;
  const requestedMode = String(input.mode || '').trim().toLowerCase();
  const mode = modes.includes(requestedMode) ? requestedMode : modes.includes('phone') ? 'phone' : modes[0];
  const endAt = new Date(startAt.getTime() + slotMinutesOf(advisor, tenant) * MINUTE_MS);

  let leadId = input.leadId ? String(input.leadId) : null;
  const conversationId = input.conversationId ? String(input.conversationId) : null;
  if (!leadId && conversationId) {
    try {
      const lead = await store.leads.getByConversation(conversationId);
      if (lead) leadId = lead.id;
    } catch {
      // best effort
    }
  }

  const booking = await store.bookings.create({
    tenantKey: tenant.key,
    advisorId: advisor.id,
    conversationId,
    leadId,
    customerName: trimOrNull(input.customerName, 120) || 'Customer',
    customerPhone: trimOrNull(input.customerPhone, 32),
    topic: trimOrNull(input.topic, 200),
    mode,
    startAt,
    endAt,
    status: 'confirmed',
    meetingLink: mode === 'video' ? buildMeetingLink(tenant) : null,
    notes: trimOrNull(input.notes, 2000),
    source: trimOrNull(input.source, 32),
  });

  // Side effects never fail the booking.
  const leadService = lazyLeadService();
  if (leadService && typeof leadService.onBookingCreated === 'function') {
    try {
      await leadService.onBookingCreated({ conversationId, leadId, booking });
    } catch (error) {
      console.warn('[AI Booking] leadService.onBookingCreated failed (booking kept):', error.message);
    }
  }
  const notifications = lazyNotifications();
  if (notifications && typeof notifications.notifyBookingCreated === 'function') {
    Promise.resolve()
      .then(async () => {
        const conversation = conversationId ? await store.conversations.getById(conversationId) : null;
        return notifications.notifyBookingCreated({ booking, conversation });
      })
      .catch((error) => console.warn('[AI Booking] Booking notification failed (booking kept):', error.message));
  }
  return booking;
};

const cancelBooking = async ({ bookingId, reason, store: storeOverride } = {}) => {
  const store = storeOverride || (await getStore());
  const booking = await store.bookings.getById(bookingId);
  if (!booking) throw codeError('NOT_FOUND', 'Booking not found', 404);
  if (booking.status === 'cancelled') return booking;
  const note = trimOrNull(reason, 500);
  const notes = note ? [booking.notes, `Cancelled: ${note}`].filter(Boolean).join('\n') : booking.notes;
  return store.bookings.update(booking.id, { status: 'cancelled', notes });
};

/** Upcoming confirmed bookings first (soonest first), then everything else (most recent first). */
const listForConversation = async (conversationId, options = {}) => {
  if (!conversationId) return [];
  const store = options.store || (await getStore());
  const { items } = await store.bookings.list({ conversationId, limit: 100 });
  const nowMs = options.now ? new Date(options.now).getTime() : Date.now();
  const upcoming = items
    .filter((b) => b.status === 'confirmed' && new Date(b.endAt).getTime() > nowMs)
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
  const rest = items.filter((b) => !upcoming.includes(b)).sort((a, b) => new Date(b.startAt) - new Date(a.startAt));
  return [...upcoming, ...rest];
};

// ---------------------------------------------------------------------------
// ICS (RFC 5545)
// ---------------------------------------------------------------------------

const icsDate = (value) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

const icsEscape = (value) =>
  String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

/** Folds a content line at 75 octets (UTF-8 safe), continuation lines start with a space. */
const foldLine = (line) => {
  const out = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    if (currentBytes + bytes > limit) {
      out.push(current);
      current = ` ${char}`;
      currentBytes = 1 + bytes;
      limit = 75;
    } else {
      current += char;
      currentBytes += bytes;
    }
  }
  out.push(current);
  return out.join('\r\n');
};

const MODE_LABELS = { phone: 'Phone call', video: 'Video call', branch: 'Branch visit' };

const buildIcs = (booking, options = {}) => {
  if (!booking) throw codeError('NOT_FOUND', 'Booking not found', 404);
  const tenant = getTenantSafe(booking.tenantKey);
  const teamName = (tenant && tenant.booking && tenant.booking.teamName) || (tenant && tenant.name) || 'Advisor team';
  const brand = (tenant && (tenant.shortName || tenant.name)) || 'Advisor';
  const advisorName = (booking.advisor && booking.advisor.name) || 'Advisor';
  const modeLabel = MODE_LABELS[booking.mode] || 'Call';
  const location = booking.meetingLink ? booking.meetingLink : booking.mode === 'branch' ? 'Branch visit' : 'Phone call';
  const description = [
    `${brand} call with ${advisorName}${booking.advisor && booking.advisor.title ? ` (${booking.advisor.title})` : ''}, ${teamName}.`,
    `Customer: ${booking.customerName}${booking.customerPhone ? ` (+${String(booking.customerPhone).replace(/^\+/, '')})` : ''}`,
    booking.topic ? `Topic: ${booking.topic}` : null,
    `Mode: ${modeLabel}`,
    booking.meetingLink ? `Join: ${booking.meetingLink}` : null,
    booking.notes ? `Notes: ${booking.notes}` : null,
    `Booking ID: ${booking.id}`,
  ]
    .filter(Boolean)
    .join('\n');
  const stamp = options.now ? new Date(options.now) : new Date();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Assured Rewards//AI WhatsApp Concierge//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${booking.id}@ai-assistant.assuredrewards.in`,
    `DTSTAMP:${icsDate(stamp)}`,
    `DTSTART:${icsDate(booking.startAt)}`,
    `DTEND:${icsDate(booking.endAt)}`,
    `SUMMARY:${icsEscape(`${brand} call: ${booking.customerName} with ${advisorName}`)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    `LOCATION:${icsEscape(location)}`,
    booking.meetingLink ? `URL:${booking.meetingLink}` : null,
    `STATUS:${booking.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`,
    'SEQUENCE:0',
    'TRANSP:OPAQUE',
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(`${brand} call in 15 minutes`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
};

module.exports = {
  ensureDefaultAdvisors,
  getAvailableSlots,
  parseSlotId,
  buildSlotId,
  createBooking,
  cancelBooking,
  listForConversation,
  buildIcs,
  // helpers shared with routes / seed / notifications
  DEFAULT_WORKING_HOURS,
  BOOKING_STATUSES,
  IST_OFFSET_MS,
  istParts,
  istDayStartMs,
  istDateTimeMs,
  istDayKey,
  intervalsFor,
  normalizeWorkingHours,
  isAlignedToWorkingHours,
  formatSlotLabel,
  formatDayLabel,
  formatTimeLabel,
  deterministicUuid,
  isSeededDemoAdvisor,
  slotMinutesOf,
};
