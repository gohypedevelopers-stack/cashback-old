'use strict';

/**
 * Rule-based responder used when no API key is configured or the Claude call fails.
 * Uses the same tool handlers as the Claude loop, so traces look the same.
 *
 * runFallbackTurn(params) -> { text, buttons?: [{id,title}], intent }
 * Multi-step flows (SIP/goal/retirement inputs, risk questions, booking) keep their
 * state in conversation.metadata.fallbackState.
 */

const { executeTool } = require('./tools');
const { extractEntities } = require('./intentClassifier');
const { formatINR, formatINRShort, truncateAtSentence, truncate, formatSlotTitle } = require('./tools/helpers');
const { splitSentences } = require('../knowledge/retriever');
const { isUsableName } = require('../services/leadService');

const KB_MIN_SCORE = 4;

// ------------------------------------------------------------------ small helpers

function isHi(lang) {
  return lang === 'hi' || lang === 'hinglish';
}

function L(lang, en, hi) {
  return isHi(lang) && hi ? hi : en;
}

function btn(id, title) {
  return { id, title };
}

function possessive(name) {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

function intentBtn(intent, title) {
  return btn(`fb_intent_${intent}`, title);
}

function parseBareNumber(text) {
  const m = /^\s*(?:i\s*am\s*|i'm\s*|age\s*|about\s*|around\s*|approx\.?\s*)?(\d{1,3}(?:\.\d+)?)\s*(years?|yrs?|yr|saal|sal|y)?\s*(old)?\s*[.!]?\s*$/i.exec(String(text || ''));
  return m ? Number(m[1]) : null;
}

function welcomeLine(tenant, lang) {
  if (tenant.vertical === 'wealth') {
    // A concept demo - never presented as the firm's own official assistant.
    return L(
      lang,
      `Namaste! I'm *${tenant.assistantName}*, an AI financial-planning assistant — a concept demo prepared for ${tenant.name} by Assured Rewards 🙏`,
      `Namaste! Main *${tenant.assistantName}* hoon, ek AI financial-planning assistant — Assured Rewards dwara ${tenant.name} ke liye taiyaar kiya gaya concept demo 🙏`
    );
  }
  return L(
    lang,
    `Hi! I'm *${tenant.assistantName}*, the ${tenant.name} assistant 👋`,
    `Namaste! Main *${tenant.assistantName}* hoon, ${tenant.name} ki assistant 👋`
  );
}

function welcomeMessage(tenant, lang) {
  if (!isHi(lang)) return tenant.welcomeMessage;
  if (tenant.vertical === 'wealth') {
    return (
      `${welcomeLine(tenant, lang)}\n` +
      'SIP, tax saving, insurance ya retirement ke baare mein poochiye. Main quick calculations kar sakta hoon, ' +
      'aapka risk profile check kar sakta hoon aur jab aap ready hon, advisor ke saath free call book kar sakta hoon.'
    );
  }
  return (
    `${welcomeLine(tenant, lang)}\n` +
    'Main aapka cashback track karne, wallet aur UPI payout check karne aur QR-scan issues solve karne mein madad kar ' +
    'sakti hoon. Brand chalate hain? Main QR cashback campaigns samjha sakti hoon aur demo call book kar sakti hoon.'
  );
}

function mainMenuButtons(tenant) {
  if (tenant.vertical === 'wealth') {
    return [
      intentBtn('sip_info', 'How does SIP work?'),
      intentBtn('tax_saving', 'Save tax (80C)'),
      intentBtn('book_call', 'Talk to an advisor'),
    ];
  }
  return [
    intentBtn('cashback_status', "Where's my cashback?"),
    intentBtn('how_it_works', 'How it works'),
    intentBtn('brand_onboarding', "I'm a brand"),
  ];
}

function scopeLine(tenant, lang) {
  if (tenant.vertical === 'wealth') {
    return L(
      lang,
      'I can help with SIPs and mutual funds, tax saving, insurance, retirement and goal planning, quick calculations - and booking a free call with an advisor.',
      'Main SIP aur mutual funds, tax saving, insurance, retirement aur goal planning, quick calculations - aur advisor ke saath free call book karne mein madad kar sakta hoon.'
    );
  }
  return L(
    lang,
    'I can help with cashback, your wallet and UPI payouts, QR-scan issues, gift cards - and QR cashback campaigns for brands.',
    'Main cashback, wallet aur UPI payouts, QR-scan issues, gift cards - aur brands ke liye QR cashback campaigns mein madad kar sakti hoon.'
  );
}

function defaultTopicFor(intent, tenant) {
  const map = {
    retirement: 'Retirement planning',
    sip_info: 'SIP & mutual funds',
    sip_calculation: 'SIP & mutual funds',
    lumpsum: 'Lumpsum investment',
    goal_planning: 'Goal planning',
    tax_saving: 'Tax planning',
    insurance: 'Insurance review',
    savings_schemes: 'Savings schemes',
    market_query: 'Choosing the right funds',
    risk_profile: 'Risk profile & portfolio',
    brand_onboarding: 'QR cashback campaign demo',
    pricing: 'Campaign pricing & demo',
  };
  return map[intent] || (tenant.booking && tenant.booking.defaultTopic) || 'Advisor call';
}

/**
 * WhatsApp-sized excerpt of a KB article: the opening lines (keeping "•" bullet lines
 * intact), about 3 sentences / <= maxChars, under the article title in bold.
 */
function formatKbAnswer(hit, maxChars = 520) {
  const lines = String(hit.content || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out = [];
  let used = 0;
  let sentences = 0;
  for (const line of lines) {
    const isListItem = /^(•|-|\*|\d+[.)])\s/.test(line);
    const lineSentences = isListItem ? 0 : Math.max(1, splitSentences(line).length);
    if (out.length && (used + line.length > maxChars || out.length >= 6 || (!isListItem && sentences >= 3))) break;
    if (!out.length && line.length > maxChars) {
      out.push(truncateAtSentence(line, maxChars));
      break;
    }
    out.push(line);
    used += line.length + 1;
    sentences += lineSentences;
  }
  const body = out.length ? out.join('\n') : truncateAtSentence(hit.content, maxChars);
  return `*${hit.title}*\n${body}`;
}

// ------------------------------------------------------------------ engine

class FallbackTurn {
  constructor(p) {
    this.p = p;
    this.tenant = p.tenant;
    this.ctx = p.ctx;
    this.lang = p.language || 'en';
    this.conversation = p.conversation;
    this.meta = (p.conversation && p.conversation.metadata) || {};
    this.state = this.meta.fallbackState || null;
    this.entities = extractEntities(p.text || '');
    this.text = String(p.text || '').trim();
  }

  async tool(name, input) {
    const { output } = await executeTool(name, input, this.ctx);
    return output;
  }

  setState(state) {
    this.ctx.turnState.patchMetadata({ fallbackState: state });
  }

  reply(text, buttons, intent) {
    return { text, buttons: buttons || [], intent: intent || this.p.intent };
  }

  async saveLead(input) {
    try {
      await this.tool('update_lead_profile', input);
    } catch (_) {
      /* best effort */
    }
  }

  customerName() {
    const lead = this.ctx.lead || this.p.lead;
    if (lead && isUsableName(lead.name)) return lead.name;
    if (isUsableName(this.conversation.contactName)) return this.conversation.contactName;
    return 'Customer';
  }

  // ---------------------------------------------------------------- entry

  async run() {
    const { interactive } = this.p;
    let intent = this.p.intent;
    const id = interactive && typeof interactive.id === 'string' ? interactive.id : '';

    if (id.startsWith('slot_')) return this.bookSlot(id);
    if (id.startsWith('fb_day_')) return this.showSlots(id.slice('fb_day_'.length), (this.state && this.state.topic) || null);
    if (id.startsWith('fb_risk_')) return this.riskAnswer(id);
    if (id === 'fb_stepup') return this.sipStepUp();
    if (id === 'fb_ret_expense') {
      this.setState({ flow: 'retirement', step: 'expense', age: (this.state && this.state.age) || null });
      return this.reply(L(this.lang, 'Sure! Roughly how much does your household spend per month today? (e.g. ₹50,000)', 'Zaroor! Aaj aapke ghar ka mahine ka kharcha lagbhag kitna hai? (jaise ₹50,000)'), [], 'retirement');
    }
    if (id === 'fb_cancel_yes') return this.cancelBooking(true);
    if (id === 'fb_cancel_no') {
      this.setState(null);
      return this.reply(L(this.lang, "No problem - your call stays as booked. Anything else I can help with?", 'Theek hai - aapki call booked rahegi. Aur kuch madad chahiye?'), mainMenuButtons(this.tenant), 'book_call');
    }

    // Continue an active multi-step flow when the message answers it.
    if (this.state && this.state.flow && !['human_agent', 'greeting', 'opt_out', 'opt_in', 'thanks', 'off_topic', 'cancel_booking'].includes(intent)) {
      const continued = await this.continueFlow(intent);
      if (continued) return continued;
    }
    if (this.state && this.state.flow) this.setState(null);

    if (this.p.selectedSlotId && intent !== 'slot_selection' && /^\s*(yes|yeah|ok|okay|confirm|book|haan|ha|ji)\b/i.test(this.text)) {
      return this.bookSlot(this.p.selectedSlotId);
    }

    const prefix = this.p.isFirstMessage && !['greeting', 'identity'].includes(intent) ? `${welcomeLine(this.tenant, this.lang)}\n\n` : '';
    if (intent === 'other' && this.p.redactions && this.p.redactions.length) {
      // The message was mostly sensitive data; the privacy note is prepended by the composer.
      return {
        ...this.reply(`${prefix}${L(this.lang, 'How can I help you today?', 'Bataiye, main aapki kaise madad karun?')}`, mainMenuButtons(this.tenant), 'other'),
        noDisclaimer: true,
      };
    }
    const result = await this.route(intent);
    if (prefix && result && result.text) result.text = `${prefix}${result.text}`;
    return result;
  }

  async route(intent) {
    const t = this.tenant;
    const wealth = t.vertical === 'wealth';
    switch (intent) {
      case 'greeting':
        return this.reply(welcomeMessage(t, this.lang), mainMenuButtons(t), 'greeting');
      case 'human_agent':
        return this.humanAgent();
      case 'thanks':
        return this.reply(L(this.lang, "You're welcome! 😊 Anything else I can help with?", 'Aapka swagat hai! 😊 Aur kuch madad chahiye?'), mainMenuButtons(t), 'thanks');
      case 'off_topic':
        return this.reply(
          `${
            wealth
              ? L(
                  this.lang,
                  `I'm ${t.assistantName}, an AI financial-planning assistant (a concept demo for ${t.name}), so I can't help with that.`,
                  `Main ${t.assistantName} hoon, ek AI financial-planning assistant (${t.name} ke liye concept demo) - is mein madad nahi kar sakta.`
                )
              : L(this.lang, `I'm ${t.assistantName}, ${possessive(t.name)} assistant, so I can't help with that.`, `Main ${t.assistantName} hoon, ${t.name} ki assistant - is mein madad nahi kar sakti.`)
          } ${scopeLine(t, this.lang)}`,
          mainMenuButtons(t),
          'off_topic'
        );
      case 'identity':
        return this.identity();
      case 'book_call':
        return this.startBooking(intent);
      case 'slot_selection':
        return this.p.interactive ? this.bookSlot(this.p.interactive.id) : this.startBooking(intent);
      case 'cancel_booking':
        return this.cancelBooking(false);
      case 'account_balance':
      case 'cashback_status':
      case 'payout_status':
        return wealth ? this.kbAnswer(intent) : this.accountSummary(intent);
      case 'complaint':
        return this.complaint();
      case 'sip_calculation':
        return wealth ? this.sipCalculation() : this.kbAnswer(intent);
      case 'lumpsum':
        return wealth ? this.lumpsumCalculation() : this.kbAnswer(intent);
      case 'goal_planning':
        return wealth ? this.goalPlanning() : this.kbAnswer(intent);
      case 'retirement':
        return wealth ? this.retirementPlanning() : this.kbAnswer(intent);
      case 'risk_profile':
        return wealth ? this.startRiskProfile() : this.kbAnswer(intent);
      case 'market_query':
        return wealth ? this.marketQuery() : this.kbAnswer(intent);
      default:
        return this.kbAnswer(intent);
    }
  }

  /** "Are you a bot / really Bajaj Capital?" - honest, deterministic disclosure. */
  identity() {
    const t = this.tenant;
    if (t.vertical === 'wealth') {
      return {
        ...this.reply(
          L(
            this.lang,
            `I'm *${t.assistantName}*, an AI assistant — a concept demo prepared for ${t.name} by Assured Rewards, not ${possessive(t.shortName)} official service. I can explain financial products and run quick calculations; for anything firm-specific, a ${t.shortName} advisor can confirm. Want me to book a free call?`,
            `Main *${t.assistantName}* hoon, ek AI assistant — Assured Rewards dwara ${t.name} ke liye taiyaar kiya gaya concept demo, ${t.shortName} ki official service nahi. Main financial products samjha sakta hoon aur quick calculations kar sakta hoon; firm se judi baaton ki pushti ${t.shortName} ke advisor karenge. Free call book karein?`
          ),
          [intentBtn('book_call', 'Talk to an advisor'), intentBtn('sip_info', 'How does SIP work?'), intentBtn('goal_planning', 'Plan a goal')],
          'identity'
        ),
        noDisclaimer: true,
      };
    }
    return {
      ...this.reply(
        L(
          this.lang,
          `I'm *${t.assistantName}*, ${possessive(t.name)} AI assistant - not a person. I can help with cashback, your wallet and UPI payouts, QR scans and brand campaigns. Type AGENT anytime to reach our team.`,
          `Main *${t.assistantName}* hoon, ${t.name} ki AI assistant - koi insaan nahi. Main cashback, wallet, UPI payout, QR scan aur brand campaigns mein madad kar sakti hoon. Team se baat karne ke liye kabhi bhi AGENT likhein.`
        ),
        mainMenuButtons(t),
        'identity'
      ),
      noDisclaimer: true,
    };
  }

  // ---------------------------------------------------------------- flows

  async continueFlow(intent) {
    const s = this.state;
    const e = this.entities;
    const bare = parseBareNumber(this.text);
    switch (s.flow) {
      case 'sip': {
        if (s.step === 'amount') {
          const amount = e.amounts[0] || (bare && bare >= 100 ? bare : null);
          if (!amount) return null;
          return this.sipCalculation({ ...s, monthly: amount, years: s.years || e.years });
        }
        if (s.step === 'years') {
          const years = e.years || (bare && bare > 0 && bare <= 50 ? bare : null);
          if (!years) return null;
          return this.sipCalculation({ ...s, years });
        }
        return null;
      }
      case 'lumpsum': {
        if (s.step === 'amount') {
          const amount = e.amounts[0] || (bare && bare >= 1000 ? bare : null);
          if (!amount) return null;
          return this.lumpsumCalculation({ ...s, amount, years: s.years || e.years });
        }
        if (s.step === 'years') {
          const years = e.years || (bare && bare > 0 && bare <= 50 ? bare : null);
          if (!years) return null;
          return this.lumpsumCalculation({ ...s, years });
        }
        return null;
      }
      case 'goal': {
        if (s.step === 'target') {
          const target = e.amounts.length ? Math.max(...e.amounts) : null;
          if (!target) return null;
          return this.goalPlanning({ ...s, target, years: s.years || e.years, goalName: s.goalName || this.goalNameFrom(this.text) });
        }
        if (s.step === 'years') {
          const years = e.years || (bare && bare > 0 && bare <= 50 ? bare : null);
          if (!years) return null;
          return this.goalPlanning({ ...s, years });
        }
        return null;
      }
      case 'retirement': {
        if (s.step === 'age') {
          const age = e.age || (bare && bare >= 18 && bare <= 75 ? bare : null);
          if (!age) return null;
          return this.retirementPlanning({ ...s, age, retireAge: s.retireAge || e.retirementAge });
        }
        if (s.step === 'expense') {
          const expense = e.amounts[0] || (bare && bare >= 1000 ? bare : null);
          if (!expense) return null;
          return this.retirementPlanning({ ...s, expense, target: null });
        }
        return null;
      }
      case 'risk':
        return this.riskAnswer(null);
      case 'booking': {
        const day = this.dayFromText(this.text);
        if (day) return this.showSlots(day, s.topic);
        const pick = this.slotFromText(this.text);
        if (pick) return this.bookSlot(pick);
        return null;
      }
      case 'ticket': {
        if (this.text.split(/\s+/).length < 3) return null;
        return this.fileTicket(this.text);
      }
      default:
        return null;
    }
  }

  dayFromText(text) {
    const t = String(text || '').toLowerCase();
    if (/\b(today|aaj)\b/.test(t)) return 'today';
    if (/\b(tomorrow|tmrw|kal)\b/.test(t)) return 'tomorrow';
    if (/\b(this\s+week|week|any\s*time|anytime|any\s+day)\b/.test(t)) return 'week';
    const wd = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.exec(t);
    if (wd) return wd[1];
    return null;
  }

  slotFromText(text) {
    const slots = Array.isArray(this.meta.lastSlots) ? this.meta.lastSlots : [];
    if (!slots.length) return null;
    const n = parseBareNumber(text);
    if (n && Number.isInteger(n) && n >= 1 && n <= slots.length) return slots[n - 1].slotId;
    const t = String(text || '').toLowerCase().replace(/\s+/g, ' ');
    const hit = slots.find((s) => s.title && t.includes(String(s.title).toLowerCase().split(' · ')[1] || '\u0000'));
    return hit ? hit.slotId : null;
  }

  goalNameFrom(text) {
    const t = String(text || '').toLowerCase();
    const map = [
      [/\b(house|home|flat|ghar)\b/, 'Buying a home'],
      [/\b(car|gaadi|bike)\b/, 'Buying a car'],
      [/\b(wedding|marriage|shaadi)\b/, 'Wedding'],
      [/\b(child|children|kid|son|daughter|education|college|padhai)\b/, "Child's education"],
      [/\b(vacation|holiday|trip|travel)\b/, 'Travel'],
      [/\b(business)\b/, 'Starting a business'],
      [/\b(emergency)\b/, 'Emergency fund'],
    ];
    for (const [re, name] of map) if (re.test(t)) return name;
    return 'Your goal';
  }

  // ---------------------------------------------------------------- KB answers

  kbQueryFor(intent) {
    const hints = {
      sip_info: 'sip systematic investment plan mutual fund',
      tax_saving: 'tax saving 80C ELSS',
      insurance: 'insurance term health cover',
      savings_schemes: 'PPF NPS fixed deposit small savings',
      how_it_works: 'how it works scan earn cashback',
      scan_help: 'qr scan invalid already redeemed',
      brand_onboarding: 'brand campaign onboarding qr cashback',
      pricing: 'pricing cost brand campaign',
      redeem_store: 'gift card store redeem',
      cashback_status: 'cashback credit time status',
      payout_status: 'upi payout withdrawal time',
      account_balance: 'wallet balance',
      complaint: 'support help issue',
    };
    const words = this.text.split(/\s+/).filter(Boolean).length;
    // Only very short texts (button titles like "Scan help") need topic hints; longer questions search as
    // written. Devanagari always gets the hint because the knowledge base is written in English.
    const devanagari = /[ऀ-ॿ]/.test(this.text);
    return (words <= 3 || devanagari) && hints[intent] ? `${this.text} ${hints[intent]}` : this.text;
  }

  followUp(intent) {
    const wealth = this.tenant.vertical === 'wealth';
    const lang = this.lang;
    if (wealth) {
      const book = intentBtn('book_call', 'Talk to an advisor');
      const map = {
        sip_info: [L(lang, 'Want to see what a monthly SIP could grow to?', 'Dekhna chahenge ki monthly SIP kitna ban sakta hai?'), [intentBtn('sip_calculation', 'Calculate my SIP'), intentBtn('risk_profile', 'My risk profile'), book]],
        tax_saving: [L(lang, 'Want an estimate for an ELSS SIP, or should an advisor look at your full tax plan?', 'ELSS SIP ka estimate dekhein, ya advisor aapka poora tax plan dekhe?'), [intentBtn('sip_calculation', 'Calculate my SIP'), book, intentBtn('goal_planning', 'Plan a goal')]],
        insurance: [L(lang, 'An advisor can check how much cover fits your family - want a free call?', 'Advisor check kar sakte hain ki aapke parivaar ke liye kitna cover sahi hai - free call book karein?'), [book, intentBtn('goal_planning', 'Plan a goal'), intentBtn('risk_profile', 'My risk profile')]],
        savings_schemes: [L(lang, 'Want to compare this with a SIP for your goal?', 'Kya aap ise apne goal ke liye SIP se compare karna chahenge?'), [intentBtn('sip_calculation', 'Calculate my SIP'), intentBtn('goal_planning', 'Plan a goal'), book]],
      };
      return map[intent] || [L(lang, 'Anything else you would like to know?', 'Aur kuch jaanna chahenge?'), [intentBtn('sip_calculation', 'Calculate my SIP'), intentBtn('goal_planning', 'Plan a goal'), book]];
    }
    const team = intentBtn('human_agent', 'Talk to the team');
    const map = {
      how_it_works: [L(lang, 'Want me to check your wallet, or are you a brand?', 'Aapka wallet check karun, ya aap brand hain?'), [intentBtn('account_balance', 'Check my wallet'), intentBtn('scan_help', 'Scan help'), intentBtn('brand_onboarding', "I'm a brand")]],
      scan_help: [L(lang, 'Still stuck? I can raise a ticket or connect you with the team.', 'Ab bhi problem hai? Main ticket raise kar sakti hoon ya team se connect kar sakti hoon.'), [intentBtn('account_balance', 'Check my wallet'), intentBtn('complaint', 'Raise a ticket'), team]],
      brand_onboarding: [L(lang, 'Want to see it in action? I can book a quick demo with our Brand Partnerships team.', 'Demo dekhna chahenge? Main Brand Partnerships team ke saath quick demo book kar sakti hoon.'), [intentBtn('book_call', 'Book a demo call'), intentBtn('pricing', 'Pricing'), team]],
      pricing: [L(lang, 'Pricing depends on your campaign - the Brand Partnerships team can share a quote on a quick call.', 'Pricing campaign par depend karti hai - Brand Partnerships team call par quote share kar sakti hai.'), [intentBtn('book_call', 'Book a demo call'), intentBtn('brand_onboarding', 'How campaigns work'), team]],
      redeem_store: [L(lang, 'Want me to check your wallet balance?', 'Aapka wallet balance check karun?'), [intentBtn('account_balance', 'Check my wallet'), intentBtn('how_it_works', 'How it works'), team]],
    };
    return map[intent] || [L(lang, 'Anything else I can help with?', 'Aur kuch madad chahiye?'), [intentBtn('account_balance', 'Check my wallet'), intentBtn('how_it_works', 'How it works'), team]];
  }

  /** Prefer consumer articles for consumer questions and "For Brands" articles for brand questions. */
  pickForAudience(hits, intent) {
    if (!hits.length || this.tenant.vertical !== 'rewards') return hits[0];
    const isBrandDoc = (h) => /^ar-brands-/.test(h.id) || /for brands|pricing/i.test(h.category || '');
    const wantBrand = ['brand_onboarding', 'pricing'].includes(intent);
    const wantConsumer = ['scan_help', 'cashback_status', 'payout_status', 'account_balance', 'how_it_works', 'redeem_store', 'complaint'].includes(intent);
    if (wantBrand) return hits.find(isBrandDoc) || hits[0];
    if (wantConsumer) return hits.find((h) => !isBrandDoc(h)) || hits[0];
    return hits[0];
  }

  async kbAnswer(intent) {
    const out = await this.tool('search_knowledge_base', { query: this.kbQueryFor(intent), max_results: 3 });
    const hits = (out && out.hits) || [];
    const best = this.pickForAudience(hits, intent);
    const meta = best ? (this.ctx.turnState.kbMeta || {})[best.id] || {} : {};
    // Free-form questions need a confident match; classified intents already steer the query.
    const confident = (meta.score || 0) >= KB_MIN_SCORE && (meta.coverage || 0) >= 0.6;
    if (this.tenant.vertical === 'rewards' && ['brand_onboarding', 'pricing'].includes(intent)) {
      await this.saveLead({ intent_signal: intent === 'pricing' ? 'comparing' : 'exploring', interests: ['QR cashback campaigns'] });
    }
    if (best && (confident || intent !== 'other')) {
      const [question, buttons] = this.followUp(intent);
      return this.reply(`${formatKbAnswer(best)}\n\n${question}`, buttons, intent);
    }
    if (intent === 'other') {
      // A menu of what the assistant can do - not investment content, so no MF disclaimer.
      return {
        ...this.reply(
          `${L(this.lang, "I'm not sure I got that.", `Main theek se samajh nahi ${this.tenant.vertical === 'wealth' ? 'paaya' : 'paayi'}.`)} ${scopeLine(this.tenant, this.lang)}`,
          mainMenuButtons(this.tenant),
          'other'
        ),
        noDisclaimer: true,
      };
    }
    const offer = this.tenant.vertical === 'wealth'
      ? L(this.lang, "I don't have that detail handy right now. An advisor can answer it on a free call - want me to book one?", 'Abhi mere paas yeh detail nahi hai. Advisor free call par bata sakte hain - book karun?')
      : L(this.lang, "I don't have that detail handy right now. Want me to connect you with the team?", 'Abhi mere paas yeh detail nahi hai. Team se connect karun?');
    const buttons = this.tenant.vertical === 'wealth'
      ? [intentBtn('book_call', 'Talk to an advisor'), intentBtn('sip_info', 'How does SIP work?'), intentBtn('goal_planning', 'Plan a goal')]
      : [intentBtn('human_agent', 'Talk to the team'), intentBtn('how_it_works', 'How it works'), intentBtn('account_balance', 'Check my wallet')];
    return this.reply(offer, buttons, intent);
  }

  // ---------------------------------------------------------------- rewards account

  async accountSummary(intent) {
    const out = await this.tool('get_my_rewards_account', {});
    const lang = this.lang;
    const team = intentBtn('human_agent', 'Talk to the team');
    if (!out || out.available === false) {
      return this.reply(L(lang, "I can't open account details right now. Want me to connect you with the team?", 'Abhi account details nahi khul rahi. Team se connect karun?'), [team, intentBtn('how_it_works', 'How it works')], intent);
    }
    if (!out.found) {
      return this.reply(
        L(
          lang,
          "I couldn't find an Assured Rewards account linked to this WhatsApp number. Please message us from your registered number, or check the Assured Rewards app. Want me to connect you with the team?",
          'Is WhatsApp number se koi Assured Rewards account linked nahi mila. Kripya registered number se message karein ya app check karein. Team se connect karun?'
        ),
        [team, intentBtn('how_it_works', 'How it works')],
        intent
      );
    }
    const lines = [];
    lines.push(`*${L(lang, 'Your Assured Rewards wallet', 'Aapka Assured Rewards wallet')}*${out.isSampleData ? ' _(demo data)_' : ''}`);
    lines.push(`• ${L(lang, 'Balance', 'Balance')}: *${formatINR(out.walletBalance)}*`);
    lines.push(`• ${L(lang, 'Cashback earned so far', 'Ab tak ka cashback')}: ${formatINR(out.totalCashbackEarned)}`);
    const pending = out.pendingPayouts || [];
    if (pending.length) {
      const p = pending[0];
      lines.push(`• ${L(lang, 'Payout in progress', 'Payout process mein')}: ${formatINR(p.amount)} (${p.status})`);
    }
    const tx = (out.recentTransactions || []).slice(0, intent === 'account_balance' ? 3 : 4);
    if (tx.length) {
      lines.push('');
      lines.push(`*${L(lang, 'Recent activity', 'Recent activity')}*`);
      for (const t of tx) {
        const sign = t.type === 'credit' ? '+' : '−';
        const d = t.date ? t.date.slice(8, 10) + '/' + t.date.slice(5, 7) : '';
        lines.push(`• ${d} · ${t.category} ${sign}${formatINR(t.amount)}${t.status && t.status !== 'success' ? ` (${t.status})` : ''}`);
      }
    }
    lines.push('');
    lines.push(L(lang, 'Anything look off? I can raise a ticket for you.', 'Kuch galat lag raha hai? Main aapke liye ticket raise kar sakti hoon.'));
    return this.reply(lines.join('\n'), [intentBtn('complaint', 'Raise a ticket'), intentBtn('scan_help', 'Scan help'), team], intent);
  }

  async complaint() {
    const wealth = this.tenant.vertical === 'wealth';
    if (wealth) return this.humanAgent('Customer complaint: ' + truncate(this.text, 120), 'high');
    const words = this.text.split(/\s+/).filter(Boolean).length;
    if (words >= 6) return this.fileTicket(this.text);
    this.setState({ flow: 'ticket', step: 'details' });
    return this.reply(
      L(
        this.lang,
        "I'm sorry about that 🙏 Please describe the issue in one message - which product you scanned, the date and the amount if you know it - and I'll raise a ticket.",
        'Iske liye maafi chahti hoon 🙏 Kripya ek message mein issue bataiye - kaunsa product scan kiya, date aur amount (agar pata ho) - main ticket raise kar dungi.'
      ),
      [],
      'complaint'
    );
  }

  async fileTicket(details) {
    this.setState(null);
    const subject = truncate(details.replace(/\s+/g, ' '), 70);
    const out = await this.tool('create_support_ticket', { subject, message: details });
    const angry = /\b(fraud|scam|cheat|worst|angry|pathetic|chor|loot)\b/i.test(details);
    if (out && out.ok) {
      if (angry) await this.escalateQuietly('Upset customer - ticket ' + out.ticketId, 'high');
      return this.reply(
        L(
          this.lang,
          `Done - I've raised ticket *${out.ticketId}*${out.isSampleData ? ' _(demo ticket)_' : ''} with our operations team. They'll look into it and update you.${angry ? ' I have also asked a team member to join this chat.' : ''}`,
          `Ho gaya - maine operations team ke saath ticket *${out.ticketId}*${out.isSampleData ? ' _(demo ticket)_' : ''} raise kar diya hai. Team check karke aapko update karegi.${angry ? ' Maine team member ko bhi is chat mein bula liya hai.' : ''}`
        ),
        [intentBtn('account_balance', 'Check my wallet'), intentBtn('human_agent', 'Talk to the team')],
        'complaint'
      );
    }
    return this.humanAgent(`Support issue: ${truncate(details, 160)}`, angry ? 'high' : 'normal');
  }

  async escalateQuietly(reason, urgency) {
    try {
      await this.tool('escalate_to_human', { reason, urgency });
    } catch (_) {
      /* best effort */
    }
  }

  async humanAgent(reason, urgency) {
    let info = this.p.preEscalation;
    if (!info) {
      const out = await this.tool('escalate_to_human', { reason: reason || 'Customer asked for a person', urgency: urgency || 'normal' });
      info = { alreadyEscalated: Boolean(out && out.alreadyEscalated), withinHours: out ? out.withinTeamHours !== false : true, teamHours: this.tenant.supportHours };
    }
    const hours = info.withinHours ? '' : L(this.lang, ` (our team is available ${info.teamHours})`, ` (team ${info.teamHours} available hai)`);
    const text = info.alreadyEscalated
      ? L(this.lang, `Our team already has your request - a team member will reply here shortly${hours}. Meanwhile, I'm happy to help.`, `Team ke paas aapki request pahunch chuki hai - team member jaldi yahin reply karega${hours}. Tab tak main madad kar sakti hoon.`)
      : L(this.lang, `Sure - I've asked our team to join this chat. A team member will reply here shortly${hours}. Meanwhile, I'm happy to help with anything else.`, `Zaroor - maine team ko is chat mein bula liya hai. Team member jaldi yahin reply karega${hours}. Tab tak main aur kisi cheez mein madad kar sakti hoon.`);
    const fixed = this.tenant.vertical === 'wealth' ? text.replace(/sakti/g, 'sakta') : text;
    return this.reply(fixed, mainMenuButtons(this.tenant), 'human_agent');
  }

  // ---------------------------------------------------------------- booking

  async startBooking(intent) {
    const topic = defaultTopicFor(this.meta.lastIntent || intent, this.tenant);
    await this.saveLead({ intent_signal: 'wants_call' });
    const day = this.dayFromText(this.text);
    if (day) return this.showSlots(day, topic);
    this.setState({ flow: 'booking', step: 'day', topic });
    const team = this.tenant.booking.teamName;
    const text = this.tenant.vertical === 'wealth'
      ? L(this.lang, 'Happy to set up a free call with an advisor 📞 When suits you?', 'Zaroor! Main advisor ke saath free call set kar deta hoon 📞 Aapko kab suit karega?')
      : L(this.lang, `Happy to set up a demo call with our ${team} team 📞 When suits you?`, `Zaroor! Main ${team} team ke saath demo call set kar deti hoon 📞 Aapko kab suit karega?`);
    return this.reply(text, [btn('fb_day_today', 'Today'), btn('fb_day_tomorrow', 'Tomorrow'), btn('fb_day_week', 'This week')], 'book_call');
  }

  async showSlots(day, topic) {
    const preferred = day === 'week' ? 'this_week' : day;
    const out = await this.tool('get_available_slots', { preferred_day: preferred, period: 'any' });
    const slots = (out && out.slots) || [];
    this.setState({ flow: 'booking', step: 'slot', topic: topic || defaultTopicFor(this.meta.lastIntent, this.tenant) });
    if (!slots.length) {
      return this.reply(
        L(this.lang, "Sorry, I couldn't find an open slot right now. Want me to ask the team to call you back?", 'Maaf kijiye, abhi koi slot khali nahi mila. Kya main team se callback karwa doon?'),
        [intentBtn('human_agent', 'Yes, call me back'), intentBtn('greeting', 'Main menu')],
        'book_call'
      );
    }
    const label = { today: 'today', tomorrow: 'tomorrow', week: 'this week', this_week: 'this week' }[day] || '';
    const fellBack = out.note && /next available/i.test(out.note);
    const text = fellBack
      ? L(this.lang, `No open slots ${label || 'then'} - here are the next available ones. Tap *View slots* to pick a time 👇`, `${label || 'Us din'} koi slot khali nahi hai - yeh agle available slots hain. *View slots* par tap karke time chuniye 👇`)
      : L(this.lang, `Here are the open slots${label ? ` ${label}` : ''}. Tap *View slots* to pick a time 👇`, `Yeh rahe available slots${label ? ` (${label})` : ''}. *View slots* par tap karke time chuniye 👇`);
    return this.reply(text, [], 'book_call');
  }

  async bookSlot(slotId) {
    const topic = (this.state && this.state.topic) || defaultTopicFor(this.meta.lastIntent, this.tenant);
    this.ctx.allowGenericName = true;
    const name = this.customerName();
    const out = await this.tool('book_advisor_call', { slot_id: slotId, customer_name: name, topic });
    this.ctx.allowGenericName = false;
    if (out && out.ok) {
      this.setState(null);
      const b = out.booking;
      const who = name !== 'Customer' ? `, ${name.split(' ')[0]}` : '';
      const text = this.tenant.vertical === 'wealth'
        ? L(this.lang, `You're all set${who}! 🎉 ${b.advisorName} will call you on ${b.timeLabel}.`, `Ho gaya${who}! 🎉 ${b.advisorName} aapko ${b.timeLabel} par call karenge.`)
        : L(this.lang, `You're all set${who}! 🎉 Your demo with our ${this.tenant.booking.teamName} team is booked for ${b.timeLabel}.`, `Ho gaya${who}! 🎉 ${this.tenant.booking.teamName} team ke saath aapka demo ${b.timeLabel} ke liye book ho gaya hai.`);
      return this.reply(text, [], 'slot_selection');
    }
    if (out && Array.isArray(out.alternativeSlots) && out.alternativeSlots.length) {
      return this.reply(
        L(this.lang, 'Sorry, that slot was just taken. Here are other open times - tap *View slots* to pick one 👇', 'Maaf kijiye, yeh slot abhi book ho gaya. Yeh rahe doosre slots - *View slots* par tap kijiye 👇'),
        [],
        'slot_selection'
      );
    }
    return this.reply(
      L(this.lang, "Sorry, I couldn't book that slot. Want me to show other times or ask the team to call you?", 'Maaf kijiye, yeh slot book nahi ho paaya. Doosre slots dikhaun ya team se callback karwaun?'),
      [btn('fb_day_week', 'Show other slots'), intentBtn('human_agent', 'Call me back')],
      'slot_selection'
    );
  }

  async cancelBooking(confirmed) {
    const upcoming = this.p.upcomingBooking;
    if (!upcoming) {
      return this.reply(
        L(this.lang, "You don't have any upcoming calls with us. Want to book one?", 'Aapki koi upcoming call nahi hai. Ek book karein?'),
        [intentBtn('book_call', this.tenant.vertical === 'wealth' ? 'Book advisor call' : 'Book a demo call'), intentBtn('greeting', 'Main menu')],
        'cancel_booking'
      );
    }
    if (!confirmed) {
      return this.reply(
        L(this.lang, `Do you want to cancel your call on ${upcoming.timeLabel} with ${upcoming.advisorName}?`, `Kya aap ${upcoming.timeLabel} wali ${upcoming.advisorName} ke saath call cancel karna chahte hain?`),
        [btn('fb_cancel_yes', 'Yes, cancel it'), btn('fb_cancel_no', 'Keep it')],
        'cancel_booking'
      );
    }
    const out = await this.tool('cancel_advisor_call', { booking_id: upcoming.id, reason: 'Cancelled by customer on chat' });
    if (out && out.ok) {
      return this.reply(
        L(this.lang, `Done - your call on ${upcoming.timeLabel} is cancelled. Want to pick a new time?`, `Ho gaya - ${upcoming.timeLabel} wali call cancel ho gayi. Naya time chunein?`),
        [intentBtn('book_call', 'Pick a new time'), intentBtn('thanks', 'No, thanks')],
        'cancel_booking'
      );
    }
    return this.humanAgent('Customer wants to cancel a booking', 'normal');
  }

  // ---------------------------------------------------------------- calculators

  async sipCalculation(prev) {
    const s = prev || {};
    const e = this.entities;
    const monthly = s.monthly || e.amounts[0] || null;
    const years = s.years || e.years || null;
    const rate = s.rate || e.percent || 12;
    const stepUp = s.stepUp != null ? s.stepUp : e.stepUpPct || 0;
    if (!monthly) {
      this.setState({ flow: 'sip', step: 'amount', years, rate, stepUp });
      return this.reply(L(this.lang, 'Sure! How much would you like to invest every month? (e.g. ₹5,000)', 'Zaroor! Aap har mahine kitna invest karna chahenge? (jaise ₹5,000)'), [], 'sip_calculation');
    }
    if (!years) {
      this.setState({ flow: 'sip', step: 'years', monthly, rate, stepUp });
      return this.reply(L(this.lang, `Got it - ${formatINR(monthly)} a month. For how many years? (e.g. 10)`, `Theek hai - ${formatINR(monthly)} har mahine. Kitne saal ke liye? (jaise 10)`), [], 'sip_calculation');
    }
    const out = await this.tool('calculate_sip', { monthly_amount: monthly, annual_return_pct: rate, years, annual_step_up_pct: stepUp });
    if (!out || out.ok === false) {
      this.setState(null);
      return this.reply(L(this.lang, `I couldn't run that calculation (${(out && out.message) || 'invalid input'}). Try something like "₹5,000 a month for 10 years".`, `Yeh calculation nahi ho paayi. Aise likhiye: "₹5,000 har mahine 10 saal ke liye".`), [], 'sip_calculation');
    }
    this.setState({ flow: null, lastCalc: { type: 'sip', monthly, years, rate, stepUp } });
    await this.saveLead({ investment_amount: monthly, investment_frequency: 'monthly_sip', investment_horizon_years: Math.round(years), intent_signal: 'exploring' });
    const d = out.display;
    // The calculator caps assumed returns to AMFI's 2-13% range: always show the rate actually used.
    const shownRate = out.returnPctUsed != null ? out.returnPctUsed : rate;
    const lines = [
      `📈 *${L(this.lang, 'SIP estimate', 'SIP estimate')}*`,
      L(
        this.lang,
        `${d.monthlyAmount}/month for ${years} years at an assumed ${shownRate}% p.a.${stepUp ? `, stepping up ${stepUp}% every year` : ''}:`,
        `${d.monthlyAmount} har mahine, ${years} saal, ${shownRate}% p.a. assumed return${stepUp ? `, har saal ${stepUp}% step-up` : ''}:`
      ),
      `• ${L(this.lang, 'You invest', 'Aapka nivesh')}: ${formatINRShort(out.investedAmount)}`,
      `• ${L(this.lang, 'Estimated value', 'Anumanit value')}: *${formatINRShort(out.estimatedValue)}*`,
      `• ${L(this.lang, 'Estimated gains', 'Anumanit gain')}: ${formatINRShort(out.estimatedGains)}`,
      '',
      ...(out.returnRateNote
        ? [`_${L(this.lang, `Assumed returns are capped at ${shownRate}% a year (AMFI best practice for calculators: 2-13%).`, `Assumed return ${shownRate}% p.a. tak capped hai (AMFI best practice: 2-13%).`)}_`]
        : []),
      `_${L(this.lang, 'Illustrative only - returns are not guaranteed.', 'Sirf anumaan - returns guaranteed nahi hain.')}_`,
    ];
    const buttons = stepUp
      ? [intentBtn('goal_planning', 'Plan a goal'), intentBtn('risk_profile', 'My risk profile'), intentBtn('book_call', 'Talk to an advisor')]
      : [btn('fb_stepup', 'Add 10% step-up'), intentBtn('goal_planning', 'Plan a goal'), intentBtn('book_call', 'Talk to an advisor')];
    return this.reply(lines.join('\n'), buttons, 'sip_calculation');
  }

  async sipStepUp() {
    const last = this.state && this.state.lastCalc && this.state.lastCalc.type === 'sip' ? this.state.lastCalc : null;
    if (!last) return this.sipCalculation({ stepUp: 10 });
    return this.sipCalculation({ monthly: last.monthly, years: last.years, rate: last.rate, stepUp: 10 });
  }

  async lumpsumCalculation(prev) {
    const s = prev || {};
    const e = this.entities;
    const amount = s.amount || e.amounts[0] || null;
    const years = s.years || e.years || null;
    const rate = s.rate || e.percent || 12;
    if (!amount) {
      this.setState({ flow: 'lumpsum', step: 'amount', years, rate });
      return this.reply(L(this.lang, 'Sure! How much would you like to invest one-time? (e.g. ₹2 lakh)', 'Zaroor! Ek baar mein kitna invest karna chahenge? (jaise ₹2 lakh)'), [], 'lumpsum');
    }
    if (!years) {
      this.setState({ flow: 'lumpsum', step: 'years', amount, rate });
      return this.reply(L(this.lang, `${formatINRShort(amount)} - for how many years would you stay invested?`, `${formatINRShort(amount)} - kitne saal ke liye invest rakhenge?`), [], 'lumpsum');
    }
    const out = await this.tool('calculate_lumpsum', { amount, annual_return_pct: rate, years });
    if (!out || out.ok === false) {
      this.setState(null);
      return this.reply(L(this.lang, 'I could not run that calculation. Try "₹2 lakh for 10 years".', 'Yeh calculation nahi ho paayi. Aise likhiye: "₹2 lakh 10 saal ke liye".'), [], 'lumpsum');
    }
    this.setState({ flow: null, lastCalc: { type: 'lumpsum', amount, years, rate } });
    await this.saveLead({ investment_amount: amount, investment_frequency: 'lumpsum', investment_horizon_years: Math.round(years), intent_signal: 'exploring' });
    const shownRate = out.returnPctUsed != null ? out.returnPctUsed : rate;
    const text = [
      `💰 *${L(this.lang, 'Lumpsum estimate', 'Lumpsum estimate')}*`,
      L(this.lang, `${formatINRShort(amount)} invested once for ${years} years at an assumed ${shownRate}% p.a.:`, `${formatINRShort(amount)} ek baar, ${years} saal, ${shownRate}% p.a. assumed return:`),
      `• ${L(this.lang, 'Estimated value', 'Anumanit value')}: *${formatINRShort(out.estimatedValue)}*`,
      `• ${L(this.lang, 'Estimated gains', 'Anumanit gain')}: ${formatINRShort(out.estimatedGains)}`,
      '',
      ...(out.returnRateNote
        ? [`_${L(this.lang, `Assumed returns are capped at ${shownRate}% a year (AMFI best practice for calculators: 2-13%).`, `Assumed return ${shownRate}% p.a. tak capped hai (AMFI best practice: 2-13%).`)}_`]
        : []),
      `_${L(this.lang, 'Illustrative only - returns are not guaranteed.', 'Sirf anumaan - returns guaranteed nahi hain.')}_`,
    ].join('\n');
    return this.reply(text, [intentBtn('sip_calculation', 'Compare with SIP'), intentBtn('goal_planning', 'Plan a goal'), intentBtn('book_call', 'Talk to an advisor')], 'lumpsum');
  }

  async goalPlanning(prev) {
    const s = prev || {};
    const e = this.entities;
    const goalName = s.goalName || this.goalNameFrom(this.text);
    const target = s.target || (e.amounts.length ? Math.max(...e.amounts) : null);
    const years = s.years || e.years || null;
    if (!target) {
      this.setState({ flow: 'goal', step: 'target', goalName: goalName !== 'Your goal' ? goalName : null, years });
      return this.reply(L(this.lang, "Let's plan it! What's the goal, and roughly how much would it cost today? (e.g. ₹25 lakh for a home)", 'Chaliye plan karte hain! Goal kya hai aur aaj ke hisaab se lagbhag kitna kharcha hoga? (jaise ghar ke liye ₹25 lakh)'), [], 'goal_planning');
    }
    if (!years) {
      this.setState({ flow: 'goal', step: 'years', goalName, target });
      return this.reply(L(this.lang, `${formatINRShort(target)} - in how many years do you need it?`, `${formatINRShort(target)} - kitne saal mein chahiye?`), [], 'goal_planning');
    }
    const out = await this.tool('calculate_goal_plan', { goal_name: goalName, target_amount_today: target, years });
    if (!out || out.ok === false) {
      this.setState(null);
      return this.reply(L(this.lang, 'I could not run that plan. Try "₹25 lakh for a house in 8 years".', 'Yeh plan nahi ban paaya. Aise likhiye: "8 saal mein ghar ke liye ₹25 lakh".'), [], 'goal_planning');
    }
    this.setState(null);
    await this.saveLead({ goals: [goalName], investment_horizon_years: Math.round(years), intent_signal: 'exploring' });
    const text = [
      `🎯 *${goalName}*`,
      L(this.lang, `${formatINRShort(target)} today could cost about *${formatINRShort(out.futureCost)}* in ${years} years (at 6% inflation).`, `Aaj ka ${formatINRShort(target)}, ${years} saal mein lagbhag *${formatINRShort(out.futureCost)}* ho sakta hai (6% inflation).`),
      L(this.lang, 'To get there at an assumed 12% p.a.:', '12% p.a. assumed return par wahan tak pahunchne ke liye:'),
      `• SIP: *${formatINR(out.requiredMonthlySip)}/${L(this.lang, 'month', 'mahina')}*`,
      `• ${L(this.lang, 'or one-time today', 'ya aaj ek baar')}: ${formatINRShort(out.requiredLumpsumToday)}`,
      '',
      `_${L(this.lang, 'Illustrative only - returns are not guaranteed.', 'Sirf anumaan - returns guaranteed nahi hain.')}_`,
    ].join('\n');
    return this.reply(text, [intentBtn('book_call', 'Talk to an advisor'), intentBtn('risk_profile', 'My risk profile'), intentBtn('retirement', 'Plan retirement')], 'goal_planning');
  }

  async retirementPlanning(prev) {
    const s = prev || {};
    const e = this.entities;
    const lead = this.ctx.lead || this.p.lead || {};
    const age = s.age || e.age || lead.age || null;
    const retireAge = s.retireAge || e.retirementAge || 60;
    let target = s.target !== undefined ? s.target : null;
    let expense = s.expense || null;
    if (s.target === undefined && !s.expense) {
      const big = e.amounts.filter((a) => a >= 1000000);
      if (big.length && !e.monthly) target = Math.max(...big);
      else if (e.amounts.length) expense = e.amounts[0];
    }
    if (!age) {
      this.setState({ flow: 'retirement', step: 'age', target, expense, retireAge });
      return this.reply(
        target
          ? L(this.lang, `Let's plan your ${formatINRShort(target)} retirement corpus! How old are you right now?`, `Chaliye ${formatINRShort(target)} retirement corpus plan karte hain! Aapki umar abhi kitni hai?`)
          : L(this.lang, "Let's plan your retirement! How old are you right now?", 'Chaliye retirement plan karte hain! Aapki umar abhi kitni hai?'),
        [],
        'retirement'
      );
    }
    if (age >= retireAge) {
      this.setState(null);
      return this.reply(L(this.lang, `Since you're ${age}, an advisor can help plan income from your savings. Want a free call?`, `Aap ${age} saal ke hain - advisor aapki savings se income plan karne mein madad kar sakte hain. Free call book karein?`), [intentBtn('book_call', 'Talk to an advisor'), intentBtn('savings_schemes', 'Savings schemes')], 'retirement');
    }
    await this.saveLead({ age, goals: ['Retirement'] });
    const years = retireAge - age;
    if (target) {
      this.setState({ flow: null, age });
      const out = await this.tool('calculate_goal_plan', { goal_name: 'Retirement corpus', target_amount_today: target, years, inflation_pct: 0, annual_return_pct: 12 });
      if (!out || out.ok === false) return this.reply(L(this.lang, 'I could not run that plan right now.', 'Yeh plan abhi nahi ban paaya.'), [intentBtn('book_call', 'Talk to an advisor')], 'retirement');
      const todayValue = target / Math.pow(1.06, years);
      const text = [
        `🏖️ *${L(this.lang, 'Retirement corpus plan', 'Retirement corpus plan')}*`,
        L(this.lang, `To build *${formatINRShort(target)}* by ${retireAge} (${years} years away) at an assumed 12% p.a.:`, `${retireAge} saal tak (${years} saal mein) *${formatINRShort(target)}* banane ke liye, 12% p.a. assumed return par:`),
        `• SIP: *${formatINR(out.requiredMonthlySip)}/${L(this.lang, 'month', 'mahina')}*`,
        `• ${L(this.lang, 'or one-time today', 'ya aaj ek baar')}: ${formatINRShort(out.requiredLumpsumToday)}`,
        '',
        L(this.lang, `Note: after ${years} years of 6% inflation, ${formatINRShort(target)} buys what about ${formatINRShort(todayValue)} buys today. Want a plan based on your monthly expenses instead?`, `Dhyan dein: ${years} saal ki 6% inflation ke baad ${formatINRShort(target)} ki value aaj ke lagbhag ${formatINRShort(todayValue)} jitni hogi. Kya monthly kharche ke hisaab se plan karein?`),
        '',
        `_${L(this.lang, 'Illustrative only - returns are not guaranteed.', 'Sirf anumaan - returns guaranteed nahi hain.')}_`,
      ].join('\n');
      return this.reply(text, [btn('fb_ret_expense', 'Plan by my expenses'), intentBtn('book_call', 'Talk to an advisor'), intentBtn('risk_profile', 'My risk profile')], 'retirement');
    }
    if (!expense) {
      this.setState({ flow: 'retirement', step: 'expense', age, retireAge });
      return this.reply(L(this.lang, 'And roughly how much does your household spend per month today? (e.g. ₹50,000)', 'Aur aaj aapke ghar ka mahine ka kharcha lagbhag kitna hai? (jaise ₹50,000)'), [], 'retirement');
    }
    this.setState({ flow: null, age });
    const out = await this.tool('calculate_retirement_corpus', { current_age: age, retirement_age: retireAge, monthly_expense_today: expense });
    if (!out || out.ok === false) return this.reply(L(this.lang, 'I could not run that plan right now.', 'Yeh plan abhi nahi ban paaya.'), [intentBtn('book_call', 'Talk to an advisor')], 'retirement');
    const text = [
      `🏖️ *${L(this.lang, 'Retirement plan', 'Retirement plan')}*`,
      L(this.lang, `Today's ${formatINR(expense)}/month becomes about ${formatINR(out.monthlyExpenseAtRetirement)}/month at ${retireAge} (6% inflation).`, `Aaj ka ${formatINR(expense)}/mahina, ${retireAge} par lagbhag ${formatINR(out.monthlyExpenseAtRetirement)}/mahina ho jayega (6% inflation).`),
      `• ${L(this.lang, 'Corpus needed', 'Zaroori corpus')}: *${formatINRShort(out.corpusRequired)}*`,
      `• SIP: *${formatINR(out.monthlySipRequired)}/${L(this.lang, 'month', 'mahina')}* ${L(this.lang, `for ${out.yearsToRetire} years`, `${out.yearsToRetire} saal tak`)}`,
      `• ${L(this.lang, 'or one-time today', 'ya aaj ek baar')}: ${formatINRShort(out.lumpsumRequiredToday)}`,
      '',
      `_${L(this.lang, 'Illustrative: assumes 12% p.a. before and 7% after retirement, until age 85. Returns are not guaranteed.', 'Anumaan: retirement se pehle 12% aur baad mein 7% p.a., 85 saal tak. Returns guaranteed nahi hain.')}_`,
    ].join('\n');
    return this.reply(text, [intentBtn('book_call', 'Talk to an advisor'), intentBtn('risk_profile', 'My risk profile'), intentBtn('tax_saving', 'Save tax (80C)')], 'retirement');
  }

  async marketQuery() {
    await this.saveLead({ intent_signal: 'ready_to_invest' });
    return this.reply(
      L(
        this.lang,
        "I can't recommend specific funds or stocks, or predict markets - picking the right funds needs a look at your goals and risk profile. An advisor can do that with you on a free call.",
        'Main specific funds ya stocks recommend nahi kar sakta, na market predict kar sakta hoon - sahi funds chunne ke liye aapke goals aur risk profile dekhne padte hain. Advisor free call par yeh aapke saath kar sakte hain.'
      ),
      [intentBtn('book_call', 'Book advisor call'), intentBtn('risk_profile', 'My risk profile'), intentBtn('goal_planning', 'Plan a goal')],
      'market_query'
    );
  }

  // ---------------------------------------------------------------- risk profile

  async startRiskProfile() {
    const lead = this.ctx.lead || this.p.lead || {};
    const answers = { total: lead.age ? 2 : 3 };
    if (lead.age) answers.age = lead.age;
    return this.askRisk(answers, true);
  }

  askRisk(answers, intro = false) {
    const lang = this.lang;
    const total = answers.total || 3;
    const asked = (answers.age != null && total === 3 ? 1 : 0) + (answers.horizon != null ? 1 : 0);
    const n = `*${asked + 1}/${total}*`;
    const opener = intro
      ? L(lang, `Let's find your risk profile - just ${total} quick questions 🧭\n\n`, `Chaliye aapka risk profile nikalte hain - sirf ${total} sawaal 🧭\n\n`)
      : '';
    if (answers.age == null) {
      this.setState({ flow: 'risk', step: 'age', answers });
      return this.reply(
        `${opener}${n} ${L(lang, 'Which age group are you in?', 'Aapki umar kis group mein hai?')}`,
        [btn('fb_risk_age_26', 'Under 30'), btn('fb_risk_age_38', '30-45'), btn('fb_risk_age_52', 'Above 45')],
        'risk_profile'
      );
    }
    if (answers.horizon == null) {
      this.setState({ flow: 'risk', step: 'horizon', answers });
      return this.reply(
        `${opener}${n} ${L(lang, 'How long can you stay invested without needing this money?', 'Bina is paise ki zaroorat ke aap kitne samay tak invest rakh sakte hain?')}`,
        [btn('fb_risk_h_2', 'Under 3 years'), btn('fb_risk_h_5', '3-7 years'), btn('fb_risk_h_10', '7+ years')],
        'risk_profile'
      );
    }
    this.setState({ flow: 'risk', step: 'fall', answers });
    return this.reply(
      `${opener}${n} ${L(lang, 'If your investments fell 20% in a few months, what would you do?', 'Agar kuch mahino mein aapke investments 20% gir jaayein, toh aap kya karenge?')}`,
      [btn('fb_risk_fall_sell_some', 'Sell to limit loss'), btn('fb_risk_fall_hold', 'Hold and wait'), btn('fb_risk_fall_buy_more', 'Invest more')],
      'risk_profile'
    );
  }

  async riskAnswer(buttonId) {
    const s = this.state && this.state.flow === 'risk' ? this.state : { flow: 'risk', step: 'age', answers: {} };
    const answers = { ...(s.answers || {}) };
    const step = s.step || 'age';
    const t = this.text.toLowerCase();
    const bare = parseBareNumber(this.text);
    if (buttonId) {
      let m;
      if ((m = /^fb_risk_age_(\d+)$/.exec(buttonId))) answers.age = Number(m[1]);
      else if ((m = /^fb_risk_h_(\d+)$/.exec(buttonId))) answers.horizon = Number(m[1]);
      else if ((m = /^fb_risk_fall_([a-z_]+)$/.exec(buttonId))) answers.fall = m[1];
    } else if (step === 'age') {
      const age = this.entities.age || (bare && bare >= 16 && bare <= 90 ? bare : null) || (/under\s*30/.test(t) ? 26 : /30\s*-\s*45/.test(t) ? 38 : /above\s*45|45\+/.test(t) ? 52 : null);
      if (!age) return null;
      answers.age = age;
    } else if (step === 'horizon') {
      const h = this.entities.years || (bare != null && bare >= 0 && bare <= 50 ? bare : null) || (/under\s*3/.test(t) ? 2 : /3\s*-\s*7/.test(t) ? 5 : /7\+|long/.test(t) ? 10 : null);
      if (h == null) return null;
      answers.horizon = h;
    } else if (step === 'fall') {
      let fall = null;
      if (/\b(sell\s+(all|everything)|sab\s+bech|exit)\b/.test(t)) fall = 'sell_all';
      else if (/\b(sell|bech|limit)\b/.test(t)) fall = 'sell_some';
      else if (/\b(hold|wait|ruk|kuch\s+nahi|nothing)\b/.test(t)) fall = 'hold';
      else if (/\b(buy|more|invest\s+more|aur\s+lagaunga|aur\s+invest)\b/.test(t)) fall = 'buy_more';
      if (!fall) return null;
      answers.fall = fall;
    }
    if (answers.age == null || answers.horizon == null || !answers.fall) {
      this.state = { flow: 'risk', answers };
      return this.askRisk(answers, false);
    }
    this.setState(null);
    const out = await this.tool('assess_risk_profile', {
      age: Math.round(answers.age),
      investment_horizon_years: answers.horizon,
      reaction_to_20pct_fall: answers.fall,
      income_stability: 'stable',
      investment_experience: 'some',
    });
    if (!out || out.ok === false) {
      return this.reply(L(this.lang, 'I could not score that right now - an advisor can do a full risk assessment on a free call.', 'Abhi score nahi ho paaya - advisor free call par poora risk assessment kar sakte hain.'), [intentBtn('book_call', 'Talk to an advisor')], 'risk_profile');
    }
    const a = out.illustrativeAllocation;
    const profile = out.profile.charAt(0).toUpperCase() + out.profile.slice(1);
    const text = [
      `🧭 *${L(this.lang, 'Your risk profile', 'Aapka risk profile')}: ${profile}* (${out.score}/100)`,
      L(this.lang, 'An illustrative mix for this profile could be:', 'Is profile ke liye ek illustrative mix:'),
      `• Equity: ${a.equityPct}%`,
      `• Debt: ${a.debtPct}%`,
      `• Gold: ${a.goldPct}%`,
      '',
      `_${L(this.lang, 'Educational only - not a recommendation. An advisor can fine-tune this for your goals.', 'Sirf jaankari ke liye - recommendation nahi. Advisor ise aapke goals ke hisaab se set kar sakte hain.')}_`,
    ].join('\n');
    return this.reply(text, [intentBtn('goal_planning', 'Plan a goal'), intentBtn('sip_calculation', 'Calculate my SIP'), intentBtn('book_call', 'Talk to an advisor')], 'risk_profile');
  }
}

/**
 * @param {object} p
 * @param {object} p.tenant
 * @param {object} p.conversation
 * @param {object|null} p.lead
 * @param {string} p.text
 * @param {{id,title}|null} p.interactive
 * @param {string} p.intent
 * @param {object} p.ctx                tool ctx (shares turnState with the trace)
 * @param {boolean} p.isFirstMessage
 * @param {string} p.language
 * @param {object|null} p.upcomingBooking
 * @param {string|null} p.selectedSlotId
 * @param {object|null} p.preEscalation
 */
async function runFallbackTurn(p) {
  const turn = new FallbackTurn(p);
  const result = await turn.run();
  return result || { text: `${scopeLine(p.tenant, p.language)}`, buttons: mainMenuButtons(p.tenant), intent: p.intent || 'other' };
}

module.exports = { runFallbackTurn, formatKbAnswer, mainMenuButtons, welcomeMessage, parseBareNumber, formatSlotTitle };
