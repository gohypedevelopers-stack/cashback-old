'use strict';

/**
 * Guardrails: PII detection/redaction, opt-out/opt-in commands, disclaimers,
 * language detection and privacy notices.
 *
 * Inbound text is redacted BEFORE it is stored or sent to the model, so raw PAN,
 * Aadhaar, card numbers, OTPs/PINs and CVVs never leave this module.
 */

const { maskPhone } = require('./tools/helpers');

const MF_DISCLAIMER =
  'Mutual fund investments are subject to market risks, read all scheme related documents carefully.';
const DISCLAIMER_WINDOW_MS = 24 * 60 * 60 * 1000;

const REDACTION_LABELS = {
  pan: 'PAN',
  aadhaar: 'Aadhaar number',
  card: 'card number',
  cvv: 'CVV',
  otp: 'OTP',
  pin: 'PIN',
};

const PLACEHOLDERS = {
  pan: '[PAN removed]',
  aadhaar: '[Aadhaar removed]',
  card: '[card number removed]',
  cvv: '[CVV removed]',
  otp: '[OTP removed]',
  pin: '[PIN removed]',
};

// ------------------------------------------------------------------ PII

function luhnValid(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const CARD_RE = /(?<![\d])(?:\d[ -]?){12,18}\d(?![\d])/g;
// Not part of a longer digit run (e.g. a 16-digit number that failed the Luhn check).
const AADHAAR_RE = /(?<![\d+])(?<!\d[ -])[2-9]\d{3}([ -]?)\d{4}\1\d{4}(?!\d)(?![ -]\d)/g;
const PAN_RE = /(?<![A-Za-z0-9])[A-Za-z]{5}[0-9]{4}[A-Za-z](?![A-Za-z0-9])/g;
const CVV_RE =
  /\b(cvv2?|cvc2?|card\s+verification(?:\s+(?:value|code|number))?)\b([^\d\n]{0,18}?)(\d{3,4})(?!\d)/gi;
const OTP_KEYWORD_RE =
  /\b(otp|o\.t\.p\.?|one[\s-]?time[\s-]?(?:password|passcode|pin|code)|verification\s+code|security\s+code|login\s+code|auth(?:entication)?\s+code)\b([^\d\n]{0,25}?)(\d{4,8})(?!\d)/gi;
const CODE_RE =
  /(?<!\b(?:qr|promo|coupon|referral|refer|pin|postal|zip|product|error|batch|voucher|gift|scheme|ifsc|swift|area|std|country|discount|offer|invite|item|hsn|sac|bar|tracking|order|reference|ref|campaign|serial|lot|model|sku|fund|branch|bank)\s?)\bcode\b([^\d\n]{0,12}?)(\d{4,8})(?!\d)/gi;
const OTP_AFTER_RE = /(?<!\d)(\d{4,8})(?!\d)([^\d\n]{0,15}?)\b(otp|one[\s-]?time\s+password)\b/gi;
const PIN_STRONG_RE =
  /\b(upi\s*pin|m-?pin|atm\s*pin|card\s*pin|debit\s*card\s*pin|transaction\s*pin)\b([^\d\n]{0,15}?)(\d{4,6})(?!\d)/gi;
const PIN_BARE_RE = /\bpin\b(?!\s*-?\s*code)([^\d\n]{0,10}?)(\d{4})(?!\d)/gi;

/**
 * @returns {{ text: string, redactions: string[], hasPii: boolean }}
 */
function scanAndRedact(input) {
  let text = String(input == null ? '' : input);
  const found = new Set();

  text = text.replace(CARD_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19 || !luhnValid(digits)) return match;
    found.add('card');
    return PLACEHOLDERS.card;
  });

  text = text.replace(AADHAAR_RE, (match, sep) => {
    const digits = match.replace(/\D/g, '');
    // An unspaced 91 + 10-digit mobile is far more likely a phone number than an Aadhaar.
    if (!sep && /^91[6-9]\d{9}$/.test(digits)) return match;
    found.add('aadhaar');
    return PLACEHOLDERS.aadhaar;
  });

  text = text.replace(CVV_RE, (match, kw, gap) => {
    found.add('cvv');
    return `${kw}${gap}${PLACEHOLDERS.cvv}`;
  });

  text = text.replace(PIN_STRONG_RE, (match, kw, gap) => {
    found.add('pin');
    return `${kw}${gap}${PLACEHOLDERS.pin}`;
  });

  text = text.replace(OTP_KEYWORD_RE, (match, kw, gap) => {
    found.add('otp');
    return `${kw}${gap}${PLACEHOLDERS.otp}`;
  });

  text = text.replace(OTP_AFTER_RE, (match, digits, gap, kw) => {
    found.add('otp');
    return `${PLACEHOLDERS.otp}${gap}${kw}`;
  });

  text = text.replace(CODE_RE, (match, gap) => {
    found.add('otp');
    return `code${gap}${PLACEHOLDERS.otp}`;
  });

  text = text.replace(PIN_BARE_RE, (match, gap) => {
    found.add('pin');
    return `pin${gap}${PLACEHOLDERS.pin}`;
  });

  text = text.replace(PAN_RE, () => {
    found.add('pan');
    return PLACEHOLDERS.pan;
  });

  const order = ['pan', 'aadhaar', 'card', 'cvv', 'otp', 'pin'];
  const redactions = order.filter((t) => found.has(t));
  return { text, redactions, hasPii: redactions.length > 0 };
}

function joinLabels(labels, conj) {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} ${conj} ${labels[labels.length - 1]}`;
}

/** Short privacy notice prepended to the reply when sensitive data was removed. */
function privacyWarning(redactions, language = 'en') {
  if (!redactions || !redactions.length) return null;
  const labels = redactions.map((r) => REDACTION_LABELS[r] || r);
  if (language === 'hi' || language === 'hinglish') {
    return (
      `🔒 Aapki suraksha ke liye maine aapka ${joinLabels(labels, 'aur')} chhupa diya hai. ` +
      'Kripya chat par PAN, Aadhaar, card number, OTP ya PIN na bhejein — hum ye kabhi nahi maangte.'
    );
  }
  return (
    `🔒 For your safety I've hidden the ${joinLabels(labels, 'and')} you shared. ` +
    "Please don't send PAN, Aadhaar, card numbers, OTPs or PINs on chat — we'll never ask for them."
  );
}

// ------------------------------------------------------------------ opt-out / opt-in

function normalizeCommand(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ') // keep \p{M}: Devanagari vowel signs are marks
    .replace(/\s+/g, ' ')
    .trim();
}

const OPT_OUT_PHRASES = new Set([
  'stop',
  'stop all',
  'stopall',
  'stop please',
  'please stop',
  'stop it',
  'stop messages',
  'stop messaging',
  'stop sending',
  'stop sending messages',
  'unsubscribe',
  'unsub',
  'opt out',
  'optout',
  'cancel subscription',
  'band karo',
  'band kar do',
  'band kardo',
  'message band karo',
  'messages band karo',
  'msg band karo',
  'mat bhejo',
  'message mat bhejo',
  'messages mat bhejo',
  'बंद करो',
  'रोको',
]);

const OPT_IN_PHRASES = new Set([
  'start',
  'unstop',
  'subscribe',
  'resume',
  'start again',
  'opt in',
  'optin',
  'start messages',
  'shuru karo',
  'chalu karo',
  'शुरू करो',
]);

/** @returns {'opt_out' | 'opt_in' | null} */
function detectOptCommand(text) {
  const t = normalizeCommand(text);
  if (!t || t.split(' ').length > 5) return null;
  if (OPT_OUT_PHRASES.has(t)) return 'opt_out';
  if (OPT_IN_PHRASES.has(t)) return 'opt_in';
  return null;
}

function optOutConfirmation(tenant, language = 'en') {
  if (language === 'hi' || language === 'hinglish') {
    return `Theek hai, aapko unsubscribe kar diya gaya hai ✅ Ab ${tenant.assistantName} aapko koi message nahi bhejega. Dobara baat karne ke liye kabhi bhi START likhein.`;
  }
  return `You're unsubscribed ✅ ${tenant.assistantName} won't send you any more messages. Reply START anytime to chat again.`;
}

function optInConfirmation(tenant, language = 'en') {
  if (language === 'hi' || language === 'hinglish') {
    return `Welcome back! 🙌 Aap phir se subscribe ho gaye hain. Main ${tenant.assistantName} hoon — bataiye, kaise madad karun?`;
  }
  return `Welcome back! 🙌 You're subscribed again. I'm ${tenant.assistantName} — how can I help?`;
}

// ------------------------------------------------------------------ disclaimers

const INVESTMENT_TOPIC_RE =
  /\b(mutual\s*funds?|mfs?|sips?|elss|returns?|equity|equities|nav|index\s*funds?|debt\s*funds?|hybrid\s*funds?|large[\s-]?cap|mid[\s-]?cap|small[\s-]?cap|flexi[\s-]?cap|step[\s-]?up|lump\s*sum|lumpsum|corpus|portfolio|asset\s+allocation)\b/i;

function mentionsInvestmentTopic(text) {
  return INVESTMENT_TOPIC_RE.test(String(text || ''));
}

function disclaimerDue(metadata, now = new Date()) {
  const shown = metadata && metadata.disclaimerShownAt ? new Date(metadata.disclaimerShownAt) : null;
  if (!shown || Number.isNaN(shown.getTime())) return true;
  return now.getTime() - shown.getTime() >= DISCLAIMER_WINDOW_MS;
}

function hasConsentLine(text) {
  return /\bSTOP\b/.test(String(text || ''));
}

// ------------------------------------------------------------------ education: guarantee claims

/**
 * Education tenants must never promise admission, placements, jobs, salaries or scholarships. When a reply
 * (model output or a quoted article) states one as a fact, this note is appended - the education counterpart
 * of the mutual fund disclaimer.
 */
const EDU_GUARANTEE_NOTE =
  'Admission, scholarships, placements and salaries are never guaranteed - the admissions team confirms what applies to you.';

const GUARANTEE_CLAIM_RES = [
  /\b(100\s*%|100\s+percent|hundred\s+percent|sure[\s-]?shot)\s+(jobs?|placements?|admissions?|selection|salary|scholarships?)\b/gi,
  /\b(guaranteed|assured)\s+(admissions?|placements?|jobs?|salary|salaries|package|scholarships?|seats?|selection|internships?)\b/gi,
  /\b(admissions?|placements?|jobs?|salary|package|scholarships?|seats?|selection|internships?)\s+(is\s+|are\s+|will\s+be\s+)?(guaranteed|assured)\b/gi,
  /\b(jobs?|placements?|admissions?|salary)\s+guarantee\b/gi,
  /\bguarantee[sd]?\s+(you\s+)?(a\s+|an\s+)?(jobs?|placements?|admissions?|seats?|salary|scholarships?)\b/gi,
];
const NEGATION_RE = /\b(no|not|never|cannot|can['’]?t|don['’]?t|doesn['’]?t|won['’]?t|isn['’]?t|aren['’]?t|without|nahi|nahin)\b/i;

/** True when the text claims a guaranteed outcome ("100% placement", "guaranteed admission"), ignoring negations. */
function mentionsGuaranteeClaim(text) {
  const s = String(text || '');
  for (const re of GUARANTEE_CLAIM_RES) {
    for (const m of s.matchAll(re)) {
      const before = s.slice(0, m.index);
      const cut = Math.max(...['.', '!', '?', '\n', ',', ';', ':'].map((c) => before.lastIndexOf(c)));
      if (!NEGATION_RE.test(before.slice(cut + 1))) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------------ language

const HINGLISH_MARKERS = new Set(
  (
    'kya kaise kaisa kaisi kitna kitne kitni mujhe mujhko mera meri mere chahiye chahta chahti batao bataiye bataye ' +
    'nahi nahin haan haa theek thik accha acha kab kahan kyun kyu karna karni karo kijiye kariye paisa paise rupaye hai ' +
    'hain aap aapka aapki apna apne samjhao samjhaiye bhai yaar raha rahi rahe hoga hogi sakta sakti sakte wala wali ' +
    'matlab lekin abhi aaj kal mein toh bhi kuch koi kaun konsa kaunsa achha bahut zyada kam lagana lagaun karun ' +
    'milega milta mila hua hoon hu tha thi dijiye bolo boliye shukriya dhanyavad har mahine mahina saal liye ' +
    'banega banegi ke ka ki ko se aur karke wale chahta chahiye jaldi abhi'
  ).split(/\s+/)
);

/** @returns {'en' | 'hi' | 'hinglish'} */
function detectLanguage(text) {
  const s = String(text || '');
  const devanagari = (s.match(/[ऀ-ॿ]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  if (devanagari > 0 && devanagari >= latin * 0.5) return 'hi';
  const words = s.toLowerCase().match(/[a-z]+/g) || [];
  if (!words.length) return devanagari ? 'hi' : 'en';
  let hits = 0;
  for (const w of words) if (HINGLISH_MARKERS.has(w)) hits += 1;
  if (hits >= 2 || (hits >= 1 && words.length <= 3) || hits / words.length >= 0.25) return 'hinglish';
  return 'en';
}

module.exports = {
  MF_DISCLAIMER,
  DISCLAIMER_WINDOW_MS,
  REDACTION_LABELS,
  scanAndRedact,
  luhnValid,
  privacyWarning,
  detectOptCommand,
  optOutConfirmation,
  optInConfirmation,
  mentionsInvestmentTopic,
  disclaimerDue,
  hasConsentLine,
  EDU_GUARANTEE_NOTE,
  mentionsGuaranteeClaim,
  detectLanguage,
  maskPhone,
};
