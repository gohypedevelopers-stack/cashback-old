'use strict';

const runtime = require('./runtime');
const { readString } = require('./validation');
const { toDate, shortId } = require('./helpers');
const { toBookingView } = require('./bookAdvisorCall');

const name = 'cancel_advisor_call';

const definition = {
  name,
  description:
    "Cancels this chat's upcoming advisor call (or the booking with the given booking_id, if it belongs to this " +
    'chat). Confirm with the customer before cancelling. To reschedule, cancel and then offer new slots.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      booking_id: { type: 'string', description: 'Booking id from the turn context; omit for the next upcoming booking' },
      reason: { type: 'string', description: 'Short reason, if the customer gave one' },
    },
    required: [],
    additionalProperties: false,
  },
};

async function handler(input, ctx) {
  const bookingId = readString(input, 'booking_id', { max: 80 });
  const reason = readString(input, 'reason', { max: 200 });
  const bookingService = runtime.getBookingService();
  if (!bookingService || typeof bookingService.listForConversation !== 'function') {
    return { ok: false, error: 'BOOKING_UNAVAILABLE', message: 'Bookings are unavailable right now. Offer to connect the customer with the team.' };
  }
  const now = ctx.now || runtime.now();
  const bookings = (await bookingService.listForConversation(ctx.conversation.id, { now })) || [];
  const upcoming = bookings.filter((b) => b && b.status === 'confirmed' && toDate(b.startAt) && toDate(b.startAt).getTime() > now.getTime());
  let target = null;
  if (bookingId) {
    const want = bookingId.toUpperCase();
    target = bookings.find((b) => b && (b.id === bookingId || shortId(b.id) === want)) || null;
    if (target && target.status !== 'confirmed') {
      return { ok: false, error: 'NOT_ACTIVE', message: `That booking is already ${target.status}.` };
    }
  } else {
    target = upcoming[0] || null;
  }
  if (!target) return { ok: false, error: 'NO_UPCOMING_BOOKING', message: 'There is no upcoming booking for this chat.' };
  const cancelled = await bookingService.cancelBooking({ bookingId: target.id, reason: reason || 'Cancelled by customer on chat' });
  const view = toBookingView(cancelled || target);
  if (ctx.turnState) {
    ctx.turnState.cancelledBooking = view;
    ctx.turnState.patchMetadata({ lastBookingId: null });
  }
  return {
    ok: true,
    cancelled: { id: view.id, timeLabel: view.timeLabel, advisorName: view.advisorName },
    note: 'Confirm the cancellation briefly and offer to find a new slot if they want to reschedule.',
  };
}

module.exports = { name, label: 'Call cancellation', definition, handler };
