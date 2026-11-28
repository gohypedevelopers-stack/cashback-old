'use strict';

const runtime = require('./runtime');
const { createLogger } = require('../../config');
const { readString, readEnum } = require('./validation');
const { istParts, withTimeout } = require('./helpers');

const log = createLogger('tool:escalate');
const name = 'escalate_to_human';
const RENOTIFY_AFTER_MS = 30 * 60 * 1000;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const definition = {
  name,
  description:
    'Flags this chat for a human team member and notifies the team. Use it when the customer asks for a person, is ' +
    'upset or complaining, or needs something only a human can do (account-specific servicing, disputes, KYC or ' +
    'transaction changes). After calling it, tell the customer a team member will join this chat shortly and keep ' +
    'helping in the meantime.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'One line for the team: what the customer needs' },
      urgency: { type: 'string', enum: ['normal', 'high'], description: 'high = angry customer, money at stake or a time-critical issue' },
    },
    required: ['reason'],
    additionalProperties: false,
  },
};

function toMinutes(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + (m || 0);
}

/** True when `now` (IST) falls inside any advisor's working hours for the tenant. */
function isWithinTeamHours(tenant, now) {
  const advisors = (tenant.booking && tenant.booking.defaultAdvisors) || [];
  const p = istParts(now);
  const minutes = p.hour * 60 + p.minute;
  const key = DAY_KEYS[p.weekday];
  return advisors.some((a) => {
    const ranges = (a.workingHours && a.workingHours[key]) || [];
    return ranges.some(([start, end]) => minutes >= toMinutes(start) && minutes < toMinutes(end));
  });
}

/**
 * Shared by the tool and the engine's deterministic "AGENT" handling.
 * @returns {Promise<{ ok: true, alreadyEscalated: boolean, withinHours: boolean, teamHours: string }>}
 */
async function escalate(ctx, { reason, urgency = 'normal' }) {
  const now = ctx.now || runtime.now();
  const meta = (ctx.conversation && ctx.conversation.metadata) || {};
  const withinHours = isWithinTeamHours(ctx.tenant, now);
  if (ctx.turnState) ctx.turnState.escalated = true;
  const last = meta.needsHumanAt ? new Date(meta.needsHumanAt) : null;
  if (meta.needsHuman && last && now.getTime() - last.getTime() < RENOTIFY_AFTER_MS) {
    return { ok: true, alreadyEscalated: true, withinHours, teamHours: ctx.tenant.supportHours };
  }
  if (ctx.turnState) {
    ctx.turnState.patchMetadata({
      needsHuman: true,
      needsHumanAt: now.toISOString(),
      needsHumanReason: reason,
      needsHumanUrgency: urgency,
    });
    await ctx.turnState.flushMetadata();
  }
  const notificationService = runtime.getNotificationService();
  if (notificationService && typeof notificationService.notifyEscalation === 'function') {
    // Best effort and non-blocking: an SMTP round-trip must never delay the customer's reply.
    try {
      withTimeout(
        Promise.resolve(notificationService.notifyEscalation({ conversation: { ...ctx.conversation }, reason, urgency })),
        15000,
        'notifyEscalation'
      ).catch((err) => log.warn(`notifyEscalation failed: ${err && err.message}`));
    } catch (err) {
      log.warn(`notifyEscalation failed: ${err && err.message}`);
    }
  }
  return { ok: true, alreadyEscalated: false, withinHours, teamHours: ctx.tenant.supportHours };
}

async function handler(input, ctx) {
  const reason = readString(input, 'reason', { required: true, max: 300 });
  const urgency = readEnum(input, 'urgency', ['normal', 'high'], { defaultValue: 'normal' });
  const result = await escalate(ctx, { reason, urgency });
  return {
    ok: true,
    alreadyEscalated: result.alreadyEscalated,
    message: result.alreadyEscalated
      ? 'The team was already notified. Reassure the customer that a team member will join this chat shortly.'
      : `Team notified. Tell the customer a team member will join this chat shortly${result.withinHours ? '' : ` (team hours: ${result.teamHours})`} and that you can keep helping meanwhile.`,
    withinTeamHours: result.withinHours,
    teamHours: result.teamHours,
  };
}

module.exports = { name, label: 'Human handoff', definition, handler, escalate, isWithinTeamHours };
