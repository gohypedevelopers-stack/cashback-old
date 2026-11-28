'use strict';

/**
 * Advisor notifications (best effort, never throws).
 *
 *   notifyBookingCreated({ booking, conversation }) -> e-mail to the advisor + AI_ADVISOR_NOTIFY_EMAIL
 *   notifyEscalation({ conversation, reason, urgency }) -> log + e-mail to AI_ADVISOR_NOTIFY_EMAIL
 *   sendWhatsAppText({ to, text, phoneNumberId }) -> { ok, id?, error? }
 *
 * E-mail goes through src/utils/emailService.js and only when SMTP_HOST is configured.
 * Advisors seeded from a demo tenant's config are never e-mailed (their addresses are illustrative).
 */

const { getPlatformSettings } = require('../store');

const maskPhone = (value) => {
  const digits = String(value || '').replace(/\D/g, '');
  return digits ? `***${digits.slice(-4)}` : 'unknown';
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]{2,}$/;
const RESERVED_EMAIL_DOMAIN_RE = /@(?:[^@]*\.)?(?:example\.(?:com|org|net)|example|test|invalid|localhost|local)$/i;

const splitEmails = (value) =>
  String(value || '')
    .split(/[,;\s]+/)
    .map((item) => item.trim())
    .filter((item) => EMAIL_RE.test(item) && !RESERVED_EMAIL_DOMAIN_RE.test(item));

const smtpConfigured = () => Boolean(String(process.env.SMTP_HOST || '').trim());

const getTenantSafe = (tenantKey) => {
  try {
    const tenants = require('../tenants');
    return typeof tenants.getTenant === 'function' ? tenants.getTenant(tenantKey) || null : null;
  } catch {
    return null;
  }
};

const appUrl = (path) => {
  const base = String(process.env.PUBLIC_APP_URL || process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
  return base ? `${base}${path}` : null;
};

const sendMail = async ({ to, subject, text, html }) => {
  const recipients = [...new Set(to)];
  if (!recipients.length) return { sent: false, reason: 'no_recipients' };
  if (!smtpConfigured()) return { sent: false, reason: 'smtp_not_configured' };
  try {
    const { sendEmail } = require('../../utils/emailService');
    await sendEmail({ to: recipients.join(', '), subject, text, html });
    return { sent: true, recipients: recipients.length };
  } catch (error) {
    console.warn('[AI Notify] E-mail failed:', error && error.message);
    return { sent: false, reason: 'smtp_error', error: error && error.message };
  }
};

const formatWhen = (booking) => {
  try {
    const { formatSlotLabel } = require('./bookingService');
    return `${formatSlotLabel(new Date(booking.startAt))} IST`;
  } catch {
    return new Date(booking.startAt).toISOString();
  }
};

const MODE_LABELS = { phone: 'Phone call', video: 'Video call', branch: 'Branch visit' };

/** E-mails the advisor (and AI_ADVISOR_NOTIFY_EMAIL) about a new booking. Never throws. */
const notifyBookingCreated = async ({ booking, conversation } = {}) => {
  try {
    if (!booking) return { sent: false, reason: 'no_booking' };
    const settings = getPlatformSettings();
    const tenant = getTenantSafe(booking.tenantKey);
    const recipients = splitEmails(settings.advisorNotifyEmail);

    let advisor = booking.advisor || null;
    try {
      const { getStore } = require('../store');
      const store = await getStore();
      advisor = (await store.advisors.getById(booking.advisorId)) || advisor;
    } catch {
      // keep the brief advisor reference
    }
    let skippedDemoAdvisor = false;
    if (advisor && advisor.email) {
      const { isSeededDemoAdvisor } = require('./bookingService');
      if (isSeededDemoAdvisor(tenant, advisor)) skippedDemoAdvisor = true;
      else recipients.unshift(...splitEmails(advisor.email));
    }

    const when = formatWhen(booking);
    const teamName = (tenant && tenant.booking && tenant.booking.teamName) || (tenant && tenant.name) || 'Advisor team';
    const brand = (tenant && (tenant.shortName || tenant.name)) || 'Advisor';
    const advisorName = (advisor && advisor.name) || 'Advisor';
    const phone = booking.customerPhone ? `+${String(booking.customerPhone).replace(/^\+/, '')}` : null;
    const consoleLink = appUrl('/ai-assistant/console');
    const channel = conversation ? (conversation.channel === 'whatsapp' ? 'WhatsApp' : 'Web simulator') : null;
    const sample = Boolean(conversation && conversation.metadata && conversation.metadata.sample);

    const rows = [
      ['When', when],
      ['Advisor', `${advisorName}${advisor && advisor.title ? ` (${advisor.title})` : ''}`],
      ['Customer', booking.customerName],
      ['Phone', phone],
      ['Mode', MODE_LABELS[booking.mode] || booking.mode],
      ['Meeting link', booking.meetingLink],
      ['Topic', booking.topic],
      ['Booked via', channel ? `${channel} AI assistant` : booking.source],
      ['Booking ID', booking.id],
    ].filter(([, value]) => value);

    const subject = `${sample ? '[SAMPLE] ' : ''}New ${brand} call booked: ${booking.customerName} · ${when}`;
    const text = [
      `A customer booked a call with ${teamName} (${brand}) through the AI WhatsApp assistant.`,
      '',
      ...rows.map(([label, value]) => `${label}: ${value}`),
      consoleLink ? `\nConversation & lead profile: ${consoleLink}` : '',
    ].join('\n');
    const html = `<!DOCTYPE html><html><body style="font-family:Segoe UI,Arial,sans-serif;background:#f8fafc;padding:24px;color:#0f172a">
<div style="max-width:560px;margin:auto;background:#fff;border-radius:16px;padding:28px;border:1px solid #e2e8f0">
<h2 style="margin:0 0 8px;font-size:20px">New ${escapeHtml(brand)} call booked</h2>
<p style="margin:0 0 18px;color:#475569">Booked by the AI WhatsApp assistant for <b>${escapeHtml(teamName)}</b>.</p>
<table style="border-collapse:collapse;width:100%;font-size:14px">${rows
      .map(
        ([label, value]) =>
          `<tr><td style="padding:6px 12px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td><td style="padding:6px 0">${
            /^https?:\/\//.test(String(value)) ? `<a href="${escapeHtml(value)}">${escapeHtml(value)}</a>` : escapeHtml(value)
          }</td></tr>`,
      )
      .join('')}</table>
${consoleLink ? `<p style="margin:22px 0 0"><a href="${escapeHtml(consoleLink)}" style="background:#4f46e5;color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none">Open the advisor console</a></p>` : ''}
</div></body></html>`;

    const result = await sendMail({ to: recipients, subject, text, html });
    if (skippedDemoAdvisor) result.skippedDemoAdvisor = true;
    console.info('[AI Notify] Booking notification', {
      bookingId: booking.id,
      customer: maskPhone(booking.customerPhone),
      sent: result.sent,
      reason: result.reason,
    });
    return result;
  } catch (error) {
    console.warn('[AI Notify] notifyBookingCreated failed:', error && error.message);
    return { sent: false, reason: 'error', error: error && error.message };
  }
};

/** Logs an escalation and e-mails AI_ADVISOR_NOTIFY_EMAIL. Never throws. */
const notifyEscalation = async ({ conversation, reason, urgency } = {}) => {
  try {
    const settings = getPlatformSettings();
    const tenant = conversation ? getTenantSafe(conversation.tenantKey) : null;
    const level = ['high', 'urgent'].includes(String(urgency || '').toLowerCase()) ? 'HIGH' : 'normal';
    const who = (conversation && (conversation.contactName || maskPhone(conversation.contactPhone || conversation.externalUserId))) || 'A customer';
    console.warn('[AI Notify] Escalation requested', {
      conversationId: conversation && conversation.id,
      tenantKey: conversation && conversation.tenantKey,
      channel: conversation && conversation.channel,
      contact: maskPhone(conversation && (conversation.contactPhone || conversation.externalUserId)),
      urgency: level,
      reason: String(reason || '').slice(0, 200),
    });
    const recipients = splitEmails(settings.advisorNotifyEmail);
    const consoleLink = appUrl('/ai-assistant/console');
    const teamName = (tenant && tenant.booking && tenant.booking.teamName) || (tenant && tenant.name) || 'the advisor team';
    const subject = `${level === 'HIGH' ? '[URGENT] ' : ''}Customer needs a human: ${who}`;
    const text = [
      `${who} asked the AI assistant for a person from ${teamName}.`,
      reason ? `Reason: ${reason}` : null,
      conversation ? `Channel: ${conversation.channel === 'whatsapp' ? 'WhatsApp' : 'Web simulator'}` : null,
      conversation ? `Conversation ID: ${conversation.id}` : null,
      consoleLink ? `Take over the chat: ${consoleLink}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    const html = `<!DOCTYPE html><html><body style="font-family:Segoe UI,Arial,sans-serif;padding:24px;color:#0f172a">
<h2 style="margin:0 0 8px">${level === 'HIGH' ? 'Urgent: ' : ''}a customer needs a human</h2>
<p>${escapeHtml(who)} asked the AI assistant for a person from ${escapeHtml(teamName)}.</p>
${reason ? `<p><b>Reason:</b> ${escapeHtml(reason)}</p>` : ''}
${consoleLink ? `<p><a href="${escapeHtml(consoleLink)}">Open the advisor console to take over</a></p>` : ''}
</body></html>`;
    return await sendMail({ to: recipients, subject, text, html });
  } catch (error) {
    console.warn('[AI Notify] notifyEscalation failed:', error && error.message);
    return { sent: false, reason: 'error', error: error && error.message };
  }
};

/** Sends a plain WhatsApp text (split when > 4096 chars). Never throws. */
const sendWhatsAppText = async ({ to, text, phoneNumberId } = {}) => {
  try {
    const client = require('../channels/whatsappClient');
    const { renderMessage } = require('../channels/whatsappRenderer');
    const payloads = renderMessage({ type: 'text', text: String(text || '') });
    let lastId = null;
    for (const payload of payloads) {
      const result = await client.sendMessage({ to, payload, phoneNumberId });
      if (!result.ok) return { ok: false, error: result.error, id: lastId };
      lastId = result.id || lastId;
    }
    return { ok: true, id: lastId };
  } catch (error) {
    return { ok: false, error: error && error.message };
  }
};

module.exports = {
  notifyBookingCreated,
  notifyEscalation,
  sendWhatsAppText,
  // exported for tests
  _splitEmails: splitEmails,
};
