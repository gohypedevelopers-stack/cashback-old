'use strict';

/**
 * Knowledge retrieval: BM25F-style keyword search over the tenant's built-in KB
 * modules (knowledge/*Kb.js, owned by the KB authors) plus custom docs stored via
 * store.knowledge (console-managed). English + Hinglish aware, no external deps.
 *
 * Exports (ARCHITECTURE §8.3):
 *   searchKnowledge(tenantKey, query, { limit = 5 }) -> Promise<[{ id, title, category, score, snippet, content, source, origin, asOf }]>
 *   invalidateTenantIndex(tenantKey)
 *   listBuiltinDocs(tenantKey) -> KnowledgeDoc[]
 */

const { createLogger } = require('../config');
const runtime = require('../engine/tools/runtime');

const log = createLogger('knowledge');

const CUSTOM_TTL_MS = 60 * 1000;
const MODULE_RETRY_MS = 30 * 1000;
const K1 = 1.2;
const B = 0.75;
const FIELD_WEIGHTS = { title: 3, tags: 2.5, category: 1.2, content: 1 };

// ------------------------------------------------------------------ KB loading

const moduleCache = new Map(); // name -> { docs, failedAt }
const loggedModuleFailures = new Set();

function normalizeDoc(raw, origin) {
  if (!raw || typeof raw !== 'object') return null;
  const id = raw.id != null ? String(raw.id).trim() : '';
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  const content = typeof raw.content === 'string' ? raw.content.trim() : '';
  if (!id || !title || !content) return null;
  let tags = raw.tags;
  if (typeof tags === 'string') tags = tags.split(',');
  if (!Array.isArray(tags)) tags = [];
  return {
    id,
    title,
    category: typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : null,
    tags: tags.map((t) => String(t).trim()).filter(Boolean),
    content,
    source: typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : null,
    asOf: raw.asOf ? String(raw.asOf) : null,
    origin,
  };
}

function extractArray(mod) {
  if (Array.isArray(mod)) return mod;
  if (mod && Array.isArray(mod.default)) return mod.default;
  if (mod && Array.isArray(mod.docs)) return mod.docs;
  if (mod && Array.isArray(mod.knowledge)) return mod.knowledge;
  return null;
}

function loadKbModule(name) {
  const cached = moduleCache.get(name);
  if (cached && cached.docs) return cached.docs;
  if (cached && cached.failedAt && Date.now() - cached.failedAt < MODULE_RETRY_MS) return [];
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const mod = require(`./${name}`);
    const arr = extractArray(mod);
    if (!arr) throw new Error('module does not export an array of docs');
    const seen = new Set();
    const docs = [];
    for (const raw of arr) {
      const doc = normalizeDoc(raw, 'builtin');
      if (!doc || seen.has(doc.id)) continue;
      seen.add(doc.id);
      docs.push(doc);
    }
    moduleCache.set(name, { docs });
    return docs;
  } catch (err) {
    moduleCache.set(name, { docs: null, failedAt: Date.now() });
    if (!loggedModuleFailures.has(name)) {
      loggedModuleFailures.add(name);
      log.warn(`knowledge module "${name}" unavailable (${String(err && err.message).split('\n')[0]}); using []`);
    }
    return [];
  }
}

function getTenantSafe(tenantKey) {
  // eslint-disable-next-line global-require
  const { getTenant } = require('../tenants');
  return getTenant(tenantKey);
}

function listBuiltinDocs(tenantKey) {
  const tenant = getTenantSafe(tenantKey);
  if (!tenant) return [];
  const seen = new Set();
  const out = [];
  for (const name of tenant.knowledgeSources || []) {
    for (const doc of loadKbModule(name)) {
      if (seen.has(doc.id)) continue;
      seen.add(doc.id);
      out.push({ ...doc, tags: doc.tags.slice() });
    }
  }
  return out;
}

// ------------------------------------------------------------------ text processing

const STOPWORDS = new Set(
  (
    'a an the and or but if then else of to in on at by for with from into onto about as is are was were be been being am ' +
    'do does did doing have has had having i me my mine we our ours you your yours he she it its they them their this that ' +
    'these those there here what which who whom whose when where why how can could should would will shall may might must ' +
    'not no yes ok okay please pls plz tell know want need get got give let like just also so very much many more most some ' +
    'any all each other than too only own same s t don doesn didn hi hello hey thanks thank kindly sir madam ji ' +
    'work works explain mean means meaning ' +
    // Hinglish function words
    'kya hai hain ho tha thi the mera meri mere mujhe mujhko hum humko aap aapka aapki aapke tum tumhara kaise kaisa kaisi ' +
    'kitna kitni kitne kab kahan kyun kyu ka ki ke ko se me mein par pe aur ya bhi toh to na nahi nahin hoga hogi hota hoti ' +
    'karna karo karu karun kare karein karta karte kar raha rahi rahe wala wali wale yeh ye woh wo kuch koi batao bataiye ' +
    'samjhao chahiye chahta chahti sakta sakti sakte'
  ).split(/\s+/)
);

// Query-side expansions (token -> extra tokens, lower weight).
const EXPANSIONS = {
  mf: ['mutual', 'fund'],
  mfs: ['mutual', 'fund'],
  sip: ['systematic'],
  sips: ['sip', 'systematic'],
  swp: ['withdrawal', 'systematic'],
  stp: ['transfer', 'systematic'],
  fd: ['fixed', 'deposit'],
  fds: ['fixed', 'deposit'],
  rd: ['recurring', 'deposit'],
  ppf: ['provident', 'public'],
  epf: ['provident', 'employee'],
  nps: ['pension', 'national'],
  elss: ['tax', 'saving', 'equity'],
  '80c': ['tax', 'deduction', 'elss'],
  '80d': ['health', 'insurance', 'tax'],
  ltcg: ['capital', 'gain', 'tax'],
  stcg: ['capital', 'gain', 'tax'],
  nav: ['net', 'asset', 'value'],
  kyc: ['verification', 'pan'],
  ulip: ['insurance', 'unit', 'linked'],
  ssy: ['sukanya', 'samriddhi'],
  scss: ['senior', 'citizen', 'saving'],
  sgb: ['gold', 'bond', 'sovereign'],
  retire: ['retirement', 'pension'],
  retirement: ['retire', 'pension', 'corpus'],
  pension: ['retirement'],
  insurance: ['cover', 'policy'],
  term: ['insurance', 'life'],
  mediclaim: ['health', 'insurance'],
  tax: ['80c', 'saving'],
  child: ['education', 'children'],
  kid: ['child', 'education'],
  // Assured Rewards vocabulary
  upi: ['payout', 'withdrawal', 'bank'],
  withdraw: ['withdrawal', 'payout'],
  withdrawal: ['payout', 'withdraw'],
  payout: ['withdrawal', 'upi'],
  cashback: ['reward', 'wallet'],
  reward: ['cashback'],
  qr: ['scan', 'code'],
  scan: ['qr', 'code'],
  wallet: ['balance', 'cashback'],
  balance: ['wallet'],
  brand: ['campaign', 'business', 'partner'],
  campaign: ['brand', 'qr'],
  price: ['pricing', 'cost', 'fee'],
  pricing: ['price', 'cost', 'fee'],
  cost: ['pricing', 'fee'],
  fee: ['pricing', 'charges'],
  charges: ['fee', 'pricing'],
  voucher: ['gift', 'card'],
  giftcard: ['gift', 'card'],
  redeem: ['redemption', 'gift', 'withdrawal'],
  // Hinglish -> English
  paisa: ['money', 'payout'],
  paise: ['money', 'payout'],
  nivesh: ['invest', 'investment'],
  bachat: ['saving', 'save'],
  bachana: ['save', 'saving'],
  bima: ['insurance'],
  ghar: ['home', 'house'],
  shaadi: ['wedding', 'marriage'],
  padhai: ['education'],
  budhapa: ['retirement'],
  byaj: ['interest'],
  faayda: ['benefit', 'return'],
  fayda: ['benefit', 'return'],
  nuksan: ['loss', 'risk'],
  jokhim: ['risk'],
  mahina: ['monthly', 'month'],
  mahine: ['monthly', 'month'],
};

function stem(token) {
  let t = token;
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 4 && /(sses|xes|ches|shes)$/.test(t)) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) t = t.slice(0, -1);
  return t;
}

function tokenize(text) {
  const normalized = String(text || '')
    .toLowerCase()
    .replace(/₹/g, ' rupee ')
    .replace(/\bscan\s*(&|and|n)\s*earn\b/g, ' scan earn ')
    .replace(/\bmutual\s+funds?\b/g, ' mutual fund ')
    .replace(/\bsystematic\s+investment\s+plans?\b/g, ' sip systematic ')
    .replace(/\bgift\s*cards?\b/g, ' gift card ')
    .replace(/\b80\s*c\b/g, ' 80c ')
    .replace(/\b80\s*d\b/g, ' 80d ');
  const out = [];
  for (const raw of normalized.split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (!raw) continue;
    const t = stem(raw);
    if (t.length < 2 && !/^\d$/.test(t)) continue;
    if (STOPWORDS.has(t) || STOPWORDS.has(raw)) continue;
    out.push(t);
  }
  return out;
}

const EXPANSION_MAP = new Map();
for (const [key, extra] of Object.entries(EXPANSIONS)) {
  const k = stem(key);
  const prev = EXPANSION_MAP.get(k) || [];
  EXPANSION_MAP.set(k, Array.from(new Set([...prev, ...extra])));
}

function queryTerms(query) {
  const base = tokenize(query);
  const weights = new Map();
  for (const t of base) weights.set(t, Math.max(weights.get(t) || 0, 1));
  for (const t of base) {
    const extra = EXPANSION_MAP.get(t);
    if (!extra) continue;
    for (const e of extra) {
      const se = stem(e);
      if (!weights.has(se)) weights.set(se, 0.45);
    }
  }
  return { terms: weights, base };
}

// ------------------------------------------------------------------ index

function buildIndex(docs) {
  const df = new Map();
  let totalLen = 0;
  const entries = docs.map((doc) => {
    const tf = new Map();
    const add = (text, weight) => {
      for (const t of tokenize(text)) tf.set(t, (tf.get(t) || 0) + weight);
    };
    add(doc.title, FIELD_WEIGHTS.title);
    add((doc.tags || []).join(' '), FIELD_WEIGHTS.tags);
    add(doc.category, FIELD_WEIGHTS.category);
    add(doc.content, FIELD_WEIGHTS.content);
    let len = 0;
    for (const v of tf.values()) len += v;
    totalLen += len;
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    return {
      doc,
      tf,
      len: len || 1,
      titleTokens: new Set(tokenize(doc.title)),
      titleLower: doc.title.toLowerCase(),
      haystack: `${doc.title} ${(doc.tags || []).join(' ')} ${doc.content}`.toLowerCase(),
    };
  });
  return { entries, df, n: docs.length, avgLen: docs.length ? totalLen / docs.length : 1 };
}

function idf(index, term) {
  const df = index.df.get(term) || 0;
  return Math.log(1 + (index.n - df + 0.5) / (df + 0.5));
}

function scoreEntry(index, entry, terms, rawQueryLower, baseTerms) {
  let score = 0;
  let baseHits = 0;
  const distinctBase = new Set(baseTerms);
  for (const term of distinctBase) {
    // Field emphasis: a query word in the title is a strong relevance signal.
    if (entry.titleTokens.has(term)) score += 0.6 * idf(index, term);
  }
  for (const [term, weight] of terms) {
    let tf = entry.tf.get(term) || 0;
    if (!tf && term.length >= 5) {
      // light prefix credit: "invest" ~ "investment", "retire" ~ "retirement"
      for (const [docTerm, v] of entry.tf) {
        if (docTerm.length > term.length && docTerm.startsWith(term)) tf = Math.max(tf, v * 0.5);
      }
    }
    if (!tf) continue;
    if (weight >= 1) baseHits += 1;
    const norm = tf * (K1 + 1) / (tf + K1 * (1 - B + B * (entry.len / index.avgLen)));
    score += weight * idf(index, term) * norm;
  }
  if (!baseHits) return { score: 0, coverage: 0 };
  // Phrase bonuses: query bigrams present in the title / body.
  for (let i = 0; i < baseTerms.length - 1; i += 1) {
    const bigram = `${baseTerms[i]} ${baseTerms[i + 1]}`;
    if (entry.titleLower.includes(bigram)) score += 1.5;
    else if (entry.haystack.includes(bigram)) score += 0.5;
  }
  if (rawQueryLower.length >= 6 && entry.titleLower.includes(rawQueryLower)) score += 2;
  // Coverage: reward docs matching more of the distinct query words.
  const distinct = distinctBase.size;
  const coverage = distinct ? Math.min(1, baseHits / distinct) : 0;
  if (distinct > 1) score *= 0.75 + 0.25 * coverage;
  return { score, coverage };
}

function splitSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9₹*•"'(])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function makeSnippet(content, baseTerms, max = 240) {
  const sentences = splitSentences(content);
  if (!sentences.length) return '';
  let bestIdx = 0;
  let bestHits = -1;
  sentences.forEach((s, i) => {
    const toks = new Set(tokenize(s));
    let hits = 0;
    for (const t of baseTerms) if (toks.has(t)) hits += 1;
    if (hits > bestHits) {
      bestHits = hits;
      bestIdx = i;
    }
  });
  let snippet = sentences[bestIdx];
  if (snippet.length < max * 0.6 && sentences[bestIdx + 1]) snippet = `${snippet} ${sentences[bestIdx + 1]}`;
  if (snippet.length > max) snippet = `${snippet.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
  return snippet;
}

// ------------------------------------------------------------------ tenant indexes

const tenantCache = new Map(); // tenantKey -> { index, customDocs, customFetchedAt, builtinCount }

async function loadCustomDocs(tenantKey) {
  try {
    const store = await runtime.getStore();
    if (!store || !store.knowledge || typeof store.knowledge.list !== 'function') return [];
    const rows = await store.knowledge.list({ tenantKey, activeOnly: true });
    return (Array.isArray(rows) ? rows : [])
      .filter((r) => r && r.active !== false)
      .map((r) => normalizeDoc({ ...r, source: r.source && /^https?:/i.test(String(r.source)) ? r.source : null }, 'custom'))
      .filter(Boolean);
  } catch (err) {
    log.warn(`custom knowledge unavailable for ${tenantKey}: ${err && err.message}`);
    return null; // null = keep previous custom docs
  }
}

async function getTenantIndex(tenantKey) {
  const builtin = listBuiltinDocs(tenantKey);
  let entry = tenantCache.get(tenantKey);
  const stale = !entry || Date.now() - entry.customFetchedAt > CUSTOM_TTL_MS || entry.builtinCount !== builtin.length;
  if (stale) {
    const custom = await loadCustomDocs(tenantKey);
    const customDocs = custom === null ? (entry ? entry.customDocs : []) : custom;
    const seen = new Set();
    const docs = [];
    for (const d of [...customDocs, ...builtin]) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      docs.push(d);
    }
    entry = { index: buildIndex(docs), customDocs, customFetchedAt: Date.now(), builtinCount: builtin.length };
    tenantCache.set(tenantKey, entry);
  }
  return entry.index;
}

function invalidateTenantIndex(tenantKey) {
  if (tenantKey) tenantCache.delete(String(tenantKey));
  else tenantCache.clear();
}

/**
 * @returns {Promise<Array<{id,title,category,score,snippet,content,source,origin,asOf}>>}
 */
async function searchKnowledge(tenantKey, query, { limit = 5 } = {}) {
  const q = String(query || '').trim();
  if (!q || !getTenantSafe(tenantKey)) return [];
  const index = await getTenantIndex(getTenantSafe(tenantKey).key);
  if (!index.n) return [];
  const { terms, base } = queryTerms(q);
  if (!terms.size) return [];
  const rawLower = q.toLowerCase();
  const scored = [];
  for (const entry of index.entries) {
    const s = scoreEntry(index, entry, terms, rawLower, base);
    if (s.score > 0) scored.push({ entry, score: s.score, coverage: s.coverage });
  }
  scored.sort((a, b) => b.score - a.score);
  const max = Math.max(1, Math.min(20, Number(limit) || 5));
  return scored.slice(0, max).map(({ entry, score, coverage }) => ({
    id: entry.doc.id,
    title: entry.doc.title,
    category: entry.doc.category,
    score: Math.round(score * 1000) / 1000,
    coverage: Math.round(coverage * 100) / 100,
    snippet: makeSnippet(entry.doc.content, base),
    content: entry.doc.content,
    source: entry.doc.source,
    origin: entry.doc.origin,
    asOf: entry.doc.asOf,
  }));
}

function __resetForTests() {
  tenantCache.clear();
  moduleCache.clear();
  loggedModuleFailures.clear();
}

module.exports = {
  searchKnowledge,
  invalidateTenantIndex,
  listBuiltinDocs,
  tokenize,
  splitSentences,
  __resetForTests,
};
