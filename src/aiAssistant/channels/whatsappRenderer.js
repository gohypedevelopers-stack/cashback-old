'use strict';

/**
 * Message (ARCHITECTURE.md §6.1) -> WhatsApp Cloud API payload(s).
 *
 * renderMessage(message) returns an ordered array of payload fragments, each either
 *   { type: "text", text: { body, preview_url: false } } or
 *   { type: "interactive", interactive: {...} }
 * The client adds messaging_product / recipient_type / to.
 *
 * Limits enforced (truncation by Unicode code points with "…"):
 *   text body 4096 (longer text is split into several messages)
 *   interactive body 1024 (longer -> the full text is sent first, then the interactive with a short body)
 *   footer 60 · reply button: max 3, id 256, title 20 · list: button 20, max 10 rows total,
 *   section title 24, row id 200, row title 24, row description 72 · cta_url display_text 20
 */

const LIMITS = Object.freeze({
  textBody: 4096,
  interactiveBody: 1024,
  footer: 60,
  buttonCount: 3,
  buttonId: 256,
  buttonTitle: 20,
  listButton: 20,
  listRows: 10,
  sectionTitle: 24,
  rowId: 200,
  rowTitle: 24,
  rowDescription: 72,
  ctaDisplayText: 20,
});

const codePoints = (value) => Array.from(String(value ?? ''));

/** Truncates to `max` code points, ending with "…" when shortened. */
const truncate = (value, max) => {
  const cps = codePoints(value);
  if (cps.length <= max) return cps.join('');
  if (max <= 1) return '…';
  return `${cps.slice(0, max - 1).join('').trimEnd()}…`;
};

const matchesAt = (cps, index, separator) => {
  if (index < 0) return false;
  const sep = codePoints(separator);
  for (let i = 0; i < sep.length; i += 1) if (cps[index + i] !== sep[i]) return false;
  return true;
};

/** Splits text into chunks of <= max code points, preferring paragraph/line/sentence/word boundaries. */
const splitText = (value, max = LIMITS.textBody) => {
  const text = String(value ?? '').trim();
  if (!text) return [];
  const cps = codePoints(text);
  if (cps.length <= max) return [text];
  const chunks = [];
  let start = 0;
  while (start < cps.length) {
    while (start < cps.length && /\s/.test(cps[start])) start += 1;
    if (start >= cps.length) break;
    if (cps.length - start <= max) {
      chunks.push(cps.slice(start).join('').trimEnd());
      break;
    }
    const end = start + max;
    const minCut = start + Math.floor(max * 0.5);
    let cut = -1;
    for (const separator of ['\n\n', '\n', '. ', ' ']) {
      const sepLength = codePoints(separator).length;
      for (let i = end; i > minCut; i -= 1) {
        if (matchesAt(cps, i - sepLength, separator)) {
          cut = i;
          break;
        }
      }
      if (cut !== -1) break;
    }
    if (cut === -1) cut = end;
    const chunk = cps.slice(start, cut).join('').trimEnd();
    if (chunk) chunks.push(chunk);
    start = cut;
  }
  return chunks;
};

const textPayloads = (text) =>
  splitText(text).map((body) => ({ type: 'text', text: { body, preview_url: false } }));

const footerOf = (payload) => {
  const footer = payload && typeof payload.footer === 'string' ? payload.footer.trim() : '';
  return footer ? { text: truncate(footer, LIMITS.footer) } : null;
};

/** Body for an interactive message; when the text is too long it is sent as text first. */
const interactiveBody = (text, shortBody) => {
  const full = String(text ?? '').trim();
  if (!full) return { before: [], body: shortBody };
  if (codePoints(full).length <= LIMITS.interactiveBody) return { before: [], body: full };
  return { before: textPayloads(full), body: shortBody };
};

const renderText = (message) => textPayloads(message.text);

const renderButtons = (message) => {
  const payload = message.payload || {};
  const seenIds = new Set();
  const seenTitles = new Set();
  const buttons = [];
  for (const button of Array.isArray(payload.buttons) ? payload.buttons : []) {
    if (!button || buttons.length >= LIMITS.buttonCount) continue;
    const title = truncate(String(button.title ?? button.id ?? '').trim(), LIMITS.buttonTitle);
    const id = truncate(String(button.id ?? button.title ?? '').trim(), LIMITS.buttonId);
    if (!title || !id || seenIds.has(id) || seenTitles.has(title.toLowerCase())) continue;
    seenIds.add(id);
    seenTitles.add(title.toLowerCase());
    buttons.push({ type: 'reply', reply: { id, title } });
  }
  if (!buttons.length) return renderText(message);
  const { before, body } = interactiveBody(message.text, 'Please choose an option 👇');
  const interactive = { type: 'button', body: { text: body } };
  const footer = footerOf(payload);
  if (footer) interactive.footer = footer;
  interactive.action = { buttons };
  return [...before, { type: 'interactive', interactive }];
};

const renderList = (message) => {
  const payload = message.payload || {};
  const list = payload.list || {};
  const seenIds = new Set();
  let rowsLeft = LIMITS.listRows;
  const sections = [];
  for (const section of Array.isArray(list.sections) ? list.sections : []) {
    if (!section || rowsLeft <= 0) continue;
    const rows = [];
    for (const row of Array.isArray(section.rows) ? section.rows : []) {
      if (!row || rowsLeft <= 0) continue;
      const id = truncate(String(row.id ?? row.title ?? '').trim(), LIMITS.rowId);
      const title = truncate(String(row.title ?? row.id ?? '').trim(), LIMITS.rowTitle);
      if (!id || !title || seenIds.has(id)) continue;
      seenIds.add(id);
      const out = { id, title };
      const description = String(row.description ?? '').trim();
      if (description) out.description = truncate(description, LIMITS.rowDescription);
      rows.push(out);
      rowsLeft -= 1;
    }
    if (rows.length) sections.push({ title: truncate(String(section.title || 'Options').trim() || 'Options', LIMITS.sectionTitle), rows });
  }
  if (!sections.length) return renderText(message);
  const { before, body } = interactiveBody(message.text, 'Tap the button below to choose 👇');
  const interactive = { type: 'list', body: { text: body } };
  const footer = footerOf(payload);
  if (footer) interactive.footer = footer;
  interactive.action = {
    button: truncate(String(list.buttonLabel || 'View options').trim() || 'View options', LIMITS.listButton),
    sections,
  };
  return [...before, { type: 'interactive', interactive }];
};

const ctaPayload = ({ body, footer, label, url }) => {
  const interactive = { type: 'cta_url', body: { text: body } };
  if (footer) interactive.footer = footer;
  interactive.action = {
    name: 'cta_url',
    parameters: { display_text: truncate(String(label || 'Open link').trim() || 'Open link', LIMITS.ctaDisplayText), url },
  };
  return { type: 'interactive', interactive };
};

const isHttpUrl = (value) => /^https?:\/\/\S+$/i.test(String(value || '').trim());

const MODE_LABELS = { phone: 'Phone call', video: 'Video call', branch: 'Branch visit' };

const bookingSummary = (booking) =>
  [
    '✅ *Your call is booked*',
    booking.timeLabel ? `🗓️ ${booking.timeLabel}` : null,
    booking.advisorName ? `👤 ${booking.advisorName}${booking.advisorTitle ? `, ${booking.advisorTitle}` : ''}` : null,
    booking.mode ? `📞 ${MODE_LABELS[booking.mode] || booking.mode}` : null,
    booking.topic ? `📝 ${booking.topic}` : null,
  ]
    .filter(Boolean)
    .join('\n');

const renderBookingConfirmation = (message) => {
  const payload = message.payload || {};
  const booking = payload.booking || {};
  const text = String(message.text || '').trim() || bookingSummary(booking);
  const out = textPayloads(text);
  if (isHttpUrl(booking.meetingLink)) {
    out.push(
      ctaPayload({
        body: 'Join your video call at the booked time with this link.',
        footer: footerOf(payload),
        label: 'Join video call',
        url: String(booking.meetingLink).trim(),
      }),
    );
  }
  return out;
};

const renderCta = (message) => {
  const payload = message.payload || {};
  const cta = payload.cta || {};
  if (!isHttpUrl(cta.url)) return renderText(message);
  const { before, body } = interactiveBody(message.text, 'Tap the button below 👇');
  return [...before, ctaPayload({ body, footer: footerOf(payload), label: cta.label, url: String(cta.url).trim() })];
};

/** System notices render as italic text, line by line (WhatsApp italics do not span lines). */
const italicize = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      if (/^_.*_$/.test(trimmed)) return trimmed;
      return `_${trimmed}_`;
    })
    .join('\n');

const renderNotice = (message) => textPayloads(italicize(message.text));

const RENDERERS = {
  text: renderText,
  buttons: renderButtons,
  list: renderList,
  booking_confirmation: renderBookingConfirmation,
  cta_url: renderCta,
  notice: renderNotice,
};

const renderMessage = (message) => {
  if (!message) return [];
  const render = RENDERERS[message.type] || renderText;
  return render(message);
};

module.exports = { renderMessage, truncate, splitText, italicize, LIMITS };
