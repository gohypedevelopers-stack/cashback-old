'use strict';

/**
 * Tenant registry (ARCHITECTURE §6.4, §8.3).
 */

const { getAiConfig } = require('../config');
const assuredRewards = require('./assuredRewards');
const bajajCapitalDemo = require('./bajajCapitalDemo');
const shahaniGroupDemo = require('./shahaniGroupDemo');

const TENANTS = [assuredRewards, bajajCapitalDemo, shahaniGroupDemo];
const FALLBACK_TENANT_KEY = 'assured-rewards';
const GREETING_START = /^(hi+|hello+|hey+|hii+|helo|namaste|namaskar|hola|yo|good\s+(morning|afternoon|evening))\b/i;

function getTenant(key) {
  if (!key) return null;
  const k = String(key).trim().toLowerCase();
  return TENANTS.find((t) => t.key === k) || null;
}

function listTenants() {
  return TENANTS.slice();
}

function getDefaultTenantKey() {
  const configured = getAiConfig().defaultTenant;
  return getTenant(configured) ? getTenant(configured).key : FALLBACK_TENANT_KEY;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D+/g, '');
}

function buildWhatsAppLink(tenant) {
  const cfg = getAiConfig();
  const display = cfg.whatsappDisplayNumber;
  // A demo tenant on the real number only answers allowlisted senders, so a public wa.me link/QR would
  // drop anyone else (e.g. a guest scanning the QR) into the default tenant. Unless demo tenants are
  // open to everyone, publish no link: the showcase then points its QR at the web simulator instead.
  if (tenant.isDemo && !cfg.whatsappAllowDemoTenants) return { displayNumber: null, link: null };
  if (!display || /x/i.test(display)) return { displayNumber: display || null, link: null };
  const digits = digitsOnly(display);
  if (digits.length < 10 || digits.length > 15) return { displayNumber: display, link: null };
  const text = encodeURIComponent(`Hi ${tenant.shortName}`);
  return { displayNumber: display, link: `https://wa.me/${digits}?text=${text}` };
}

function toPublicTenant(tenant) {
  if (!tenant) return null;
  return {
    key: tenant.key,
    name: tenant.name,
    shortName: tenant.shortName,
    assistantName: tenant.assistantName,
    tagline: tenant.tagline,
    vertical: tenant.vertical,
    isDemo: tenant.isDemo,
    demoLabel: tenant.demoLabel,
    brand: { ...tenant.brand },
    welcomeMessage: tenant.welcomeMessage,
    starterPrompts: tenant.starterPrompts.slice(),
    disclaimer: tenant.disclaimer,
    booking: { teamName: tenant.booking.teamName, callLabel: tenant.booking.callLabel },
    whatsapp: buildWhatsAppLink(tenant),
  };
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsPhrase(lowerText, phrase) {
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(phrase)}($|[^\\p{L}\\p{N}])`, 'u');
  return re.test(lowerText);
}

/**
 * Finds an explicit tenant-switch keyword in an inbound message.
 * - "#keyword" anywhere (e.g. "#bajaj", "#assured", "#bajajcapital") always counts;
 * - otherwise the message must be short (<= 6 words) and contain a keyword phrase
 *   ("Hi Bajaj Capital"). Single-word keywords ("bajaj") additionally need a very
 *   short message (<= 3 words) or a greeting opener, because brand names also show up
 *   in ordinary support questions ("Bajaj fan QR not working").
 */
function detectTenantSwitch(text) {
  const lower = String(text || '').toLowerCase().trim();
  if (!lower) return null;
  const words = lower.split(/\s+/).filter(Boolean);
  const hashtags = (lower.match(/#[\p{L}\p{N}_-]+/gu) || []).map((h) => h.replace(/[-_]/g, ''));
  let best = null;
  for (const tenant of TENANTS) {
    for (const keyword of tenant.whatsapp.switchKeywords) {
      const k = keyword.toLowerCase().trim();
      let matched = false;
      if (k.startsWith('#')) {
        matched = hashtags.includes(k.replace(/[-_]/g, ''));
      } else {
        const tag = `#${k.replace(/\s+/g, '')}`;
        if (hashtags.includes(tag)) matched = true;
        else if (words.length <= 6 && containsPhrase(lower, k)) {
          const singleWord = !/\s/.test(k);
          matched = !singleWord || words.length <= 3 || GREETING_START.test(lower);
        }
      }
      if (matched && (!best || k.length > best.keyword.length)) best = { tenantKey: tenant.key, keyword: k };
    }
  }
  return best;
}

/**
 * Demo tenants (isDemo: true) are reachable on WhatsApp only for numbers in
 * AI_WHATSAPP_DEMO_ALLOWLIST (compared by last 10 digits), or for everyone when
 * AI_WHATSAPP_ALLOW_DEMO_TENANTS === "true". The business number is public, so a
 * concept-demo persona must never answer arbitrary customers.
 */
function isTenantAllowedForWhatsApp(tenantOrKey, waId) {
  const tenant = typeof tenantOrKey === 'string' ? getTenant(tenantOrKey) : tenantOrKey;
  if (!tenant) return false;
  if (!tenant.isDemo) return true;
  const cfg = getAiConfig();
  if (cfg.whatsappAllowDemoTenants) return true;
  const digits = digitsOnly(waId);
  if (digits.length < 10) return false;
  return cfg.whatsappDemoAllowlist.includes(digits.slice(-10));
}

/**
 * Picks the tenant for an inbound WhatsApp message.
 * keyword switch > lastTenantKey > AI_WHATSAPP_TENANT_MAP[phoneNumberId] > AI_WHATSAPP_DEFAULT_TENANT > assured-rewards,
 * skipping any demo tenant the sender (fromWaId) is not allowed to reach.
 * Returns { tenantKey, switched, reason, keyword?, demoBlocked? }
 * (switched = a keyword moved the contact off a previous tenant).
 */
function resolveTenantForInbound({ phoneNumberId, text, lastTenantKey, fromWaId } = {}) {
  const allowed = (key) => isTenantAllowedForWhatsApp(key, fromWaId);
  let demoBlocked = false;
  const usable = (key) => {
    const tenant = getTenant(key);
    if (!tenant) return null;
    if (!allowed(tenant)) {
      demoBlocked = true;
      return null;
    }
    return tenant.key;
  };
  const withFlag = (result) => (demoBlocked ? { ...result, demoBlocked: true } : result);

  const lastValid = usable(lastTenantKey);
  const hit = detectTenantSwitch(text);
  if (hit && usable(hit.tenantKey)) {
    return withFlag({
      tenantKey: hit.tenantKey,
      switched: Boolean(lastValid && lastValid !== hit.tenantKey),
      reason: 'keyword',
      keyword: hit.keyword,
    });
  }
  if (lastValid) return withFlag({ tenantKey: lastValid, switched: false, reason: 'last' });
  const cfg = getAiConfig();
  const mapped = phoneNumberId != null ? usable(cfg.whatsappTenantMap[String(phoneNumberId)]) : null;
  if (mapped) return withFlag({ tenantKey: mapped, switched: false, reason: 'map' });
  const configuredDefault = usable(cfg.whatsappDefaultTenant);
  if (configuredDefault) return withFlag({ tenantKey: configuredDefault, switched: false, reason: 'default' });
  return withFlag({ tenantKey: FALLBACK_TENANT_KEY, switched: false, reason: 'default' });
}

module.exports = {
  getTenant,
  listTenants,
  toPublicTenant,
  resolveTenantForInbound,
  isTenantAllowedForWhatsApp,
  detectTenantSwitch,
  getDefaultTenantKey,
  FALLBACK_TENANT_KEY,
};
