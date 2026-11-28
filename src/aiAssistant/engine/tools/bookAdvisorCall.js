'use strict';

const runtime = require('./runtime');
const leadService = require('../../services/leadService');
const { createLogger } = require('../../config');
const { readString, readEnum, ToolInputError } = require('./validation');
const { formatTimeLabel, toDate } = require('./helpers');
const { fetchSlots, offerSlots } = require('./getAvailableSlots');

const log = createLogger('tool:book');
const name = 'book_advisor_call';
const KNOWN_ERRORS = ['SLOT_TAKEN', 'INVALID_SLOT', 'IN_PAST', 'ADVISOR_NOT_FOUND'];
const ERROR_TEXT = {
  SLOT_TAKEN: 'That slot was just taken.',
  INVALID_SLOT: 'That slot is no longer valid.',
  IN_PAST: 'That slot is too soon or already in the past.',
  ADVISOR_NOT_FOUND: 'That advisor is not available.',
};

const definition = {
  name,
  description:
    'Books the call slot the customer chose. Use slot_id exactly as returned by get_available_slots (or the selected ' +
    "slot in the turn context). Needs the customer's name: ask for it once if you don't know it (a real-looking " +
    'WhatsApp profile name is fine). topic: a short summary of what they want to discuss, e.g. "Retirement planning, ' +
    '₹20k/month SIP". On success a booking confirmation card is attached automatically. If the slot was taken, ' +
    'alternatives are returned (and shown as a list) - ask the customer to pick again.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      slot_id: { type: 'string', description: 'slot_id from get_available_slots, e.g. "slot_<advisorId>_<epochMs>"' },
      customer_name: { type: 'string', description: "The customer's name" },
      topic: { type: 'string', description: 'What the call is about (<= 80 characters)' },
      mode: { type: 'string', enum: ['phone', 'video'], description: 'phone (default for advisor calls) or video' },
      notes: { type: 'string', description: 'Context for the advisor: goals, amounts, questions. No sensitive data.' },
    },
    required: ['slot_id', 'customer_name', 'topic'],
    additionalProperties: false,
  },
};

function findOfferedSlot(ctx, slotId) {
  const pools = [
    (ctx.turnState && ctx.turnState.offeredSlots) || [],
    (ctx.conversation && ctx.conversation.metadata && ctx.conversation.metadata.lastSlots) || [],
  ];
  for (const pool of pools) {
    const hit = pool.find((s) => s && s.slotId === slotId);
    if (hit) return hit;
  }
  return null;
}

/** Booking -> payload.booking shape (ARCHITECTURE §6.1) */
function toBookingView(booking, slot) {
  const startAt = toDate(booking.startAt) || toDate(slot && slot.startAt);
  const endAt = toDate(booking.endAt);
  const advisor = booking.advisor || {};
  return {
    id: booking.id,
    advisorName: advisor.name || booking.advisorName || (slot && slot.advisorName) || 'Advisor',
    advisorTitle: advisor.title || booking.advisorTitle || (slot && slot.advisorTitle) || '',
    startAt: startAt ? startAt.toISOString() : null,
    endAt: endAt ? endAt.toISOString() : null,
    mode: booking.mode || 'phone',
    topic: booking.topic || null,
    meetingLink: booking.meetingLink || null,
    timeLabel: startAt ? formatTimeLabel(startAt) : '',
  };
}

async function alternatives(ctx) {
  try {
    const now = ctx.now || runtime.now();
    const slots = await fetchSlots(ctx, { from: now, days: (ctx.tenant.booking && ctx.tenant.booking.daysAhead) || 7, limit: 5 });
    if (slots && slots.length) offerSlots(ctx, slots);
    return (slots || []).map((s) => ({ slot_id: s.slotId, label: `${s.title} with ${s.advisorName}` }));
  } catch (err) {
    log.warn(`could not load alternative slots: ${err && err.message}`);
    return [];
  }
}

async function handler(input, ctx) {
  const slotId = readString(input, 'slot_id', { required: true, max: 160 });
  if (!/^slot_/.test(slotId)) throw new ToolInputError('slot_id must be a slot_id returned by get_available_slots', 'slot_id');
  let customerName = readString(input, 'customer_name', { required: true, max: 60 });
  if (!leadService.isUsableName(customerName)) {
    if (!ctx.allowGenericName) {
      return { ok: false, error: 'NAME_REQUIRED', message: "Ask the customer for their name, then book again with the same slot_id." };
    }
    customerName = customerName && customerName.trim() ? customerName.trim() : 'Customer';
  }
  const booking = ctx.tenant.booking || {};
  const modes = booking.modes && booking.modes.length ? booking.modes : ['phone'];
  const topic = readString(input, 'topic', { max: 100 }) || booking.defaultTopic || 'Advisor call';
  const mode = readEnum(input, 'mode', ['phone', 'video']) || modes[0];
  const notes = readString(input, 'notes', { max: 500 });

  const bookingService = runtime.getBookingService();
  if (!bookingService || typeof bookingService.createBooking !== 'function') {
    return { ok: false, error: 'BOOKING_UNAVAILABLE', message: 'Booking is unavailable right now. Offer a team callback (escalate_to_human).' };
  }

  let lead = ctx.lead || null;
  try {
    lead = await leadService.upsertLeadProfile({
      conversation: ctx.conversation,
      fields: { name: customerName },
      signals: { intentSignal: 'wants_call' },
    });
    ctx.lead = lead;
    if (ctx.turnState) ctx.turnState.lead = lead;
  } catch (err) {
    log.warn(`lead upsert before booking failed: ${err && err.message}`);
  }

  const slot = findOfferedSlot(ctx, slotId);
  let created;
  try {
    created = await bookingService.createBooking({
      tenantKey: ctx.tenant.key,
      slotId,
      conversationId: ctx.conversation.id,
      leadId: lead ? lead.id : undefined,
      customerName,
      customerPhone: ctx.conversation.contactPhone || null,
      topic,
      mode,
      notes: notes || undefined,
      source: ctx.channel,
      now: ctx.now || runtime.now(),
    });
  } catch (err) {
    if (err && KNOWN_ERRORS.includes(err.code)) {
      const alternativeSlots = await alternatives(ctx);
      return {
        ok: false,
        error: err.code,
        message: `${ERROR_TEXT[err.code]} Ask the customer to pick another slot${alternativeSlots.length ? ' from the list' : ''}.`,
        alternativeSlots,
      };
    }
    throw err;
  }

  const view = toBookingView(created, slot);
  if (ctx.turnState) {
    ctx.turnState.booking = view;
    ctx.turnState.patchMetadata({ lastSlots: null, selectedSlotId: null, lastBookingId: created.id, intentSignal: 'wants_call' });
  }
  try {
    const updated = await leadService.onBookingCreated({
      conversationId: ctx.conversation.id,
      leadId: created.leadId || (lead && lead.id),
      booking: created,
    });
    if (updated) {
      ctx.lead = updated;
      if (ctx.turnState) ctx.turnState.lead = updated;
    }
  } catch (err) {
    log.warn(`lead update after booking failed: ${err && err.message}`);
  }
  return {
    ok: true,
    booking: {
      id: view.id,
      advisorName: view.advisorName,
      advisorTitle: view.advisorTitle,
      timeLabel: view.timeLabel,
      mode: view.mode,
      meetingLink: view.meetingLink,
      topic: view.topic,
    },
    note: 'A booking confirmation card is attached automatically. Confirm warmly in one or two lines; do not repeat every detail.',
  };
}

module.exports = { name, label: 'Call booking', definition, handler, toBookingView };
