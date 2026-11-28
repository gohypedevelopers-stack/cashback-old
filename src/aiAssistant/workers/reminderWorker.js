'use strict';

/**
 * Booking reminder worker.
 *
 * Every 5 minutes: confirmed bookings starting within the next 60 minutes whose reminder has not
 * been sent are claimed atomically (store.bookings.claimReminder: prisma updateMany ... where
 * reminderSentAt is null -> count === 1, so only one PM2 worker wins). WhatsApp conversations inside
 * the 24 h customer-service window get a reminder message; everything else is just marked.
 * AI_REMINDERS_ENABLED=false -> no-op. Never throws.
 */

const { getStore, getPlatformSettings } = require('../store');

const INTERVAL_MS = 5 * 60 * 1000;
const LOOKAHEAD_MS = 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 20 * 1000;

let intervalHandle = null;
let firstRunHandle = null;
let running = false;

const getTenant = (tenantKey) => {
  try {
    return require('../tenants').getTenant(tenantKey) || null;
  } catch {
    return null;
  }
};

const minutesUntil = (startAt, nowMs) => Math.max(0, Math.round((new Date(startAt).getTime() - nowMs) / 60000));

const reminderText = (booking, tenant, nowMs) => {
  const { formatTimeLabel } = require('../services/bookingService');
  const advisorName = (booking.advisor && booking.advisor.name) || 'your advisor';
  const teamName = (tenant && tenant.booking && tenant.booking.teamName) || (tenant && tenant.name) || '';
  const minutes = minutesUntil(booking.startAt, nowMs);
  const when = minutes <= 1 ? 'starting now' : `at ${formatTimeLabel(new Date(booking.startAt))} (in ${minutes} min)`;
  const lines = [
    `⏰ *Reminder:* your call with ${advisorName}${teamName ? ` from ${teamName}` : ''} is ${when}.`,
    booking.mode === 'video' && booking.meetingLink
      ? `Join here: ${booking.meetingLink}`
      : booking.mode === 'phone'
        ? `${advisorName.split(' ')[0]} will call you on this number.`
        : null,
    'Need to reschedule? Just reply here.',
  ];
  return lines.filter(Boolean).join('\n');
};

/** One pass. Resolves to { due, claimed, sent }. Never throws. */
const runReminderPass = async ({ now } = {}) => {
  const summary = { due: 0, claimed: 0, sent: 0 };
  if (!getPlatformSettings().remindersEnabled) return summary;
  try {
    const store = await getStore();
    const nowDate = now ? new Date(now) : new Date();
    const nowMs = nowDate.getTime();
    const due = await store.bookings.listDueForReminder({ from: nowDate, to: new Date(nowMs + LOOKAHEAD_MS) });
    summary.due = due.length;
    for (const booking of due) {
      try {
        const claimed = await store.bookings.claimReminder(booking.id, nowDate);
        if (!claimed) continue;
        summary.claimed += 1;
        if (!booking.conversationId) continue;
        const conversation = await store.conversations.getById(booking.conversationId);
        if (!conversation || conversation.channel !== 'whatsapp') continue;
        if (conversation.metadata && (conversation.metadata.optedOut || conversation.metadata.sample)) continue;
        const { isWithin24hWindow, deliverToConversation } = require('../channels/whatsappHandler');
        if (!isWithin24hWindow(conversation, nowMs)) continue;
        const tenant = getTenant(booking.tenantKey);
        const message = await store.messages.create({
          conversationId: conversation.id,
          direction: 'outbound',
          sender: 'system',
          type: 'text',
          text: reminderText(booking, tenant, nowMs),
          payload: { event: 'booking_reminder', bookingId: booking.id },
          deliveryStatus: 'pending',
        });
        const result = await deliverToConversation(conversation, message, { store });
        if (result.sent) summary.sent += 1;
      } catch (error) {
        console.warn('[AI Reminders] Reminder failed for a booking:', error && error.message);
      }
    }
    if (summary.claimed) console.info('[AI Reminders] Pass complete', summary);
  } catch (error) {
    console.warn('[AI Reminders] Pass failed:', error && error.message);
  }
  return summary;
};

const tick = async () => {
  if (running) return;
  running = true;
  try {
    await runReminderPass();
  } finally {
    running = false;
  }
};

/** Starts the 5-minute timer (idempotent; timers are unref'd so they never keep the process alive). */
const startReminderWorker = () => {
  if (intervalHandle) return { started: false, reason: 'already_running' };
  if (!getPlatformSettings().remindersEnabled) {
    console.info('[AI Reminders] Disabled (AI_REMINDERS_ENABLED=false).');
    return { started: false, reason: 'disabled' };
  }
  intervalHandle = setInterval(() => {
    tick().catch(() => {});
  }, INTERVAL_MS);
  if (intervalHandle.unref) intervalHandle.unref();
  firstRunHandle = setTimeout(() => {
    tick().catch(() => {});
  }, FIRST_RUN_DELAY_MS);
  if (firstRunHandle.unref) firstRunHandle.unref();
  return { started: true };
};

const stopReminderWorker = () => {
  if (intervalHandle) clearInterval(intervalHandle);
  if (firstRunHandle) clearTimeout(firstRunHandle);
  intervalHandle = null;
  firstRunHandle = null;
};

module.exports = { startReminderWorker, stopReminderWorker, runReminderPass, reminderText, INTERVAL_MS };
