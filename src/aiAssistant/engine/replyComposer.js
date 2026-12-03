'use strict';

/**
 * Turns the final assistant text + this turn's tool results into outbound Message
 * drafts ({ type, text, payload }) - ARCHITECTURE §6.1.
 *
 * - trailing <buttons>A|B|C</buttons> -> type "buttons" (<= 3, titles <= 20 chars)
 * - slots fetched this turn (and no booking) -> type "list" (<= 10 rows)
 * - successful booking -> a "text" message + a "booking_confirmation" card
 * - wealth tenant: mutual-fund disclaimer when relevant and not shown in the last 24 h
 * - education tenant: a "never guaranteed" note when the reply claims guaranteed admission/placement/jobs
 * - WhatsApp limits: text <= 4096; interactive body <= 1024 (else text + short interactive)
 */

const {
  MF_DISCLAIMER,
  mentionsInvestmentTopic,
  disclaimerDue,
  hasConsentLine,
  EDU_GUARANTEE_NOTE,
  mentionsGuaranteeClaim,
} = require('./guardrails');
const { truncate, formatSlotTitle, shortId } = require('./tools/helpers');

const TEXT_LIMIT = 4096;
const BODY_LIMIT = 1024;
const BUTTON_TITLE_LIMIT = 20;
const ROW_TITLE_LIMIT = 24;
const ROW_DESC_LIMIT = 72;
const FOOTER_LIMIT = 60;
const MAX_ROWS = 10;
const NO_DISCLAIMER_INTENTS = new Set(['greeting', 'thanks', 'human_agent', 'opt_in', 'opt_out', 'off_topic', 'identity']);

// ------------------------------------------------------------------ text cleanup

/** Extracts the last <buttons>...</buttons> tag; returns { text, buttons: string[] }. */
function extractButtons(text) {
  const s = String(text || '');
  const re = /<buttons>([\s\S]*?)<\/buttons>/gi;
  let match;
  let last = null;
  while ((match = re.exec(s)) !== null) last = match;
  let body = s.replace(/<buttons>[\s\S]*?<\/buttons>/gi, '');
  body = body.replace(/<buttons>[\s\S]*$/i, ''); // unterminated tag at the end
  if (!last) return { text: body, buttons: [] };
  const titles = [];
  const seen = new Set();
  for (const part of last[1].split('|')) {
    const title = smartButtonTitle(part);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    titles.push(title);
    if (titles.length >= 3) break;
  }
  return { text: body, buttons: titles };
}

function smartButtonTitle(raw) {
  const s = String(raw || '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  if (s.length <= BUTTON_TITLE_LIMIT) return s;
  const cut = s.slice(0, BUTTON_TITLE_LIMIT);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= 8 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.\-–—]+$/, '');
}

/** Normalizes model output to WhatsApp formatting and strips stray XML-like tags. */
function toWhatsAppText(text) {
  let s = String(text || '').replace(/\r\n/g, '\n');
  s = s.replace(/<\/?[A-Za-z][\w:-]*(?:\s[^<>]*)?\/?>/g, ''); // stray tags like <thinking>, <br>, </buttons>
  s = s.replace(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/gm, '*$1*'); // headings -> bold line
  s = s.replace(/\*\*(.+?)\*\*/g, '*$1*'); // **bold** -> *bold*
  s = s.replace(/__(.+?)__/g, '_$1_');
  s = s.replace(/^(\s*)[-*]\s+/gm, '$1• '); // markdown bullets -> •
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1: $2'); // [text](url) -> text: url
  s = s.replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, ''); // table separator rows
  s = s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function limitText(text, max) {
  const s = String(text || '');
  if (s.length <= max) return s;
  const slice = s.slice(0, max - 1);
  const breakAt = Math.max(slice.lastIndexOf('\n\n'), slice.lastIndexOf('. '));
  return `${breakAt > max * 0.6 ? slice.slice(0, breakAt + 1).trim() : slice.trim()}…`;
}

// ------------------------------------------------------------------ cards

function modeLabel(mode) {
  if (mode === 'video') return 'Video call';
  if (mode === 'branch') return 'Branch visit';
  return 'Phone call';
}

function bookingTitle(tenant) {
  if (tenant.vertical === 'wealth') return 'Advisor call booked';
  if (tenant.vertical === 'education') return 'Counselling session booked';
  return 'Call booked';
}

function bookingSummaryText(booking, tenant) {
  const lines = [`✅ *${bookingTitle(tenant)}*`];
  lines.push(`*With:* ${booking.advisorName}${booking.advisorTitle ? ` (${booking.advisorTitle})` : ''}`);
  lines.push(`*When:* ${booking.timeLabel}`);
  lines.push(`*Mode:* ${modeLabel(booking.mode)}`);
  if (booking.topic) lines.push(`*Topic:* ${truncate(booking.topic, 80)}`);
  if (booking.meetingLink) lines.push(`*Join:* ${booking.meetingLink}`);
  lines.push(`*Booking ID:* ${shortId(booking.id)}`);
  lines.push(
    booking.mode === 'phone'
      ? "_We'll call you on this number at the booked time. Reply CANCEL to cancel or reschedule._"
      : '_Reply CANCEL to cancel or reschedule._'
  );
  return lines.join('\n');
}

function slotRows(slots) {
  return slots.slice(0, MAX_ROWS).map((s) => ({
    id: s.slotId,
    title: truncate(s.title || (s.startAt ? formatSlotTitle(s.startAt) : s.label || s.slotId), ROW_TITLE_LIMIT, ''),
    description: truncate(s.description || [s.advisorName, s.advisorTitle].filter(Boolean).join(' · '), ROW_DESC_LIMIT),
  }));
}

// ------------------------------------------------------------------ main

function interactiveMessages(type, body, payload, shortBody) {
  if (body.length <= BODY_LIMIT) return [{ type, text: body, payload }];
  return [
    { type: 'text', text: limitText(body, TEXT_LIMIT), payload: null },
    { type, text: shortBody, payload },
  ];
}

/**
 * @param {object} p
 * @param {object} p.tenant
 * @param {string} p.text                 final assistant text (may contain <buttons>)
 * @param {Array<{id,title}>} [p.buttons] explicit buttons (fallback engine) - override parsed ones
 * @param {object} p.turnState            { offeredSlots, booking, calculations, ... }
 * @param {object} [p.metadata]           conversation metadata (disclaimerShownAt)
 * @param {Date}   p.now
 * @param {string|null} [p.privacyNotice] prepended to the first message
 * @param {boolean} [p.isFirstMessage]    ensures the consent line on the first reply
 * @param {string}  [p.intent]            classifier intent (greeting-type replies skip the MF disclaimer)
 * @param {boolean} [p.skipDisclaimer]    fallback menu replies (lists of topics) skip the MF disclaimer
 * @returns {{ drafts: Array<{type,text,payload}>, guardrails: string[], metadataPatch: object }}
 */
function composeReplies(p) {
  const { tenant, turnState = {}, now = new Date() } = p;
  const guardrails = [];
  const metadataPatch = {};
  const footer = truncate(tenant.footerText || '', FOOTER_LIMIT);

  const extracted = extractButtons(p.text || '');
  let body = toWhatsAppText(extracted.text);
  let buttons = Array.isArray(p.buttons) && p.buttons.length
    ? p.buttons.slice(0, 3).map((b, i) => ({ id: b.id || `qr_${i + 1}`, title: smartButtonTitle(b.title) })).filter((b) => b.title)
    : extracted.buttons.map((title, i) => ({ id: `qr_${i + 1}`, title }));

  if (p.privacyNotice) body = body ? `${p.privacyNotice}\n\n${body}` : p.privacyNotice;
  if (p.isFirstMessage && tenant.consentLine && !hasConsentLine(body)) {
    body = body ? `${body}\n\n${tenant.consentLine}` : tenant.consentLine;
    guardrails.push('consent_line_added');
  }

  const booking = turnState.booking || null;
  const slots = !booking && Array.isArray(turnState.offeredSlots) ? turnState.offeredSlots.filter((s) => s && s.slotId) : [];

  if (tenant.vertical === 'wealth') {
    const calcRan = (turnState.calculations || []).some((c) => ['sip', 'lumpsum', 'goal', 'retirement'].includes(c));
    // A welcome/thanks/handoff message only *lists* topics - it doesn't discuss investments.
    const eligible = calcRan || (!p.skipDisclaimer && !NO_DISCLAIMER_INTENTS.has(p.intent));
    if (eligible && (calcRan || mentionsInvestmentTopic(body)) && disclaimerDue(p.metadata, now) && !body.includes(MF_DISCLAIMER)) {
      body = `${body}\n\n_${MF_DISCLAIMER}_`;
      metadataPatch.disclaimerShownAt = now.toISOString();
      guardrails.push('disclaimer_added');
    }
  }

  if (tenant.vertical === 'education' && mentionsGuaranteeClaim(body) && !body.includes(EDU_GUARANTEE_NOTE)) {
    body = `${body}\n\n_${EDU_GUARANTEE_NOTE}_`;
    guardrails.push('guarantee_note_added');
  }

  const drafts = [];
  if (booking) {
    const intro = body || (tenant.vertical === 'wealth' || tenant.vertical === 'education' ? "You're all set! 🎉" : 'Done! 🎉');
    drafts.push({ type: 'text', text: limitText(intro, TEXT_LIMIT), payload: null });
    drafts.push({ type: 'booking_confirmation', text: bookingSummaryText(booking, tenant), payload: { booking: { ...booking }, footer } });
  } else if (slots.length) {
    const listBody = body || 'Here are the next available slots. Tap *View slots* to pick one 👇';
    const payload = {
      list: { buttonLabel: 'View slots', sections: [{ title: 'Available slots', rows: slotRows(slots) }] },
      footer,
    };
    drafts.push(...interactiveMessages('list', listBody, payload, 'Tap *View slots* to pick a time 👇'));
  } else if (buttons.length) {
    const btnBody = body || 'Choose an option 👇';
    drafts.push(...interactiveMessages('buttons', btnBody, { buttons, footer }, 'Choose an option 👇'));
  } else {
    drafts.push({ type: 'text', text: limitText(body || '…', TEXT_LIMIT), payload: null });
  }
  return { drafts, guardrails, metadataPatch };
}

module.exports = {
  composeReplies,
  extractButtons,
  toWhatsAppText,
  bookingSummaryText,
  smartButtonTitle,
  limitText,
  LIMITS: { TEXT_LIMIT, BODY_LIMIT, BUTTON_TITLE_LIMIT, ROW_TITLE_LIMIT, ROW_DESC_LIMIT, FOOTER_LIMIT, MAX_ROWS },
};
