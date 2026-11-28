'use strict';

const crypto = require('crypto');
const runtime = require('./runtime');
const { createLogger } = require('../../config');
const { readString } = require('./validation');
const { withTimeout, shortId } = require('./helpers');

const log = createLogger('tool:ticket');
const name = 'create_support_ticket';

const definition = {
  name,
  description:
    "Files a support ticket for the Assured Rewards operations team on the customer's account - e.g. cashback missing " +
    'after a successful scan, a failed or delayed payout, or a wallet discrepancy. Write a clear subject and a message ' +
    'with the details the customer gave (product, date, amount, what happened); never include sensitive data. Works ' +
    'only when this WhatsApp number is linked to an account; in the simulator it returns a sample ticket - say so.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      subject: { type: 'string', description: 'Short subject, e.g. "Cashback not credited for scan on 26 Nov"' },
      message: { type: 'string', description: 'Details of the issue in 1-4 sentences' },
    },
    required: ['subject', 'message'],
    additionalProperties: false,
  },
};

async function handler(input, ctx) {
  const subject = readString(input, 'subject', { required: true, max: 120 });
  const message = readString(input, 'message', { required: true, max: 1500 });
  if (ctx.channel !== 'whatsapp') {
    const ticketId = `DEMO-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    if (ctx.turnState) ctx.turnState.ticket = { ticketId, isSampleData: true };
    return {
      ok: true,
      isSampleData: true,
      ticketId,
      status: 'open',
      note: 'Simulator: this is a sample ticket and was not filed in the real helpdesk. Mention that it is a demo ticket.',
    };
  }
  const userId = ctx.conversation.userId || (ctx.turnState && ctx.turnState.linkedUserId) || null;
  if (!userId) {
    return {
      ok: false,
      error: 'NOT_LINKED',
      message:
        'This WhatsApp number is not linked to an Assured Rewards account, so a ticket cannot be filed automatically. ' +
        'Offer to connect the customer with the team (escalate_to_human).',
    };
  }
  const prisma = runtime.getPrisma();
  if (!prisma || !prisma.supportTicket) {
    return { ok: false, error: 'UNAVAILABLE', message: 'The helpdesk is unavailable right now. Offer to connect the customer with the team.' };
  }
  try {
    const ticket = await withTimeout(
      prisma.supportTicket.create({
        data: {
          userId,
          subject: `[WhatsApp] ${subject}`,
          message: `${message}\n\n- Filed by the WhatsApp AI assistant (conversation ${ctx.conversation.id})`,
        },
      }),
      6000,
      'support ticket'
    );
    const ticketId = shortId(ticket.id);
    if (ctx.turnState) ctx.turnState.ticket = { ticketId, isSampleData: false };
    return { ok: true, ticketId, status: ticket.status || 'open' };
  } catch (err) {
    log.warn(`support ticket failed: ${err && err.message ? err.message.split('\n')[0] : err}`);
    return { ok: false, error: 'UNAVAILABLE', message: 'The helpdesk is unavailable right now. Offer to connect the customer with the team.' };
  }
}

module.exports = { name, label: 'Support ticket', definition, handler };
