'use strict';

/**
 * find_courses - course finder for education tenants.
 *
 * Loads the structured catalogue named by tenant.courseCatalog (src/aiAssistant/knowledge/<name>.js, an array of
 * course objects or { courses: [...] }), filters it by institute and by the student's qualification, ranks it by a
 * short interest query (synonym-aware; English and Hinglish filler ignored) and returns compact facts with a
 * WhatsApp-ready `display` per course. With no usable query it returns a spread across areas instead.
 *
 * Output contract (the fallback engine depends on it):
 *   { ok: true, count, courses: [{ id, name, institute, category, level, duration, mode, eligibility,
 *     fees: string|null, campuses: string[], highlights: string[], url, caveat: string|null, display }], note }
 *   { ok: false, error: 'NO_CATALOG', message }   when the tenant has no usable catalogue
 */

const { createLogger } = require('../../config');
const { readString, readNumber, readEnum } = require('./validation');
const { truncate, MONTHS_SHORT } = require('./helpers');

const log = createLogger('tool:courses');

const name = 'find_courses';
const QUALIFICATIONS = ['10th', '12th', 'diploma', 'graduate', 'postgraduate', 'working_professional'];
const INSTITUTES = ['TSCFM', 'TSIT'];
const DEFAULT_LIMIT = 3;
const MAX_LIMIT = 5;
const DISPLAY_MAX = 350;
const CATALOG_NAME_RE = /^[A-Za-z0-9_]+$/;

const NO_CATALOG_MESSAGE =
  'No course catalogue is set up for this assistant. Do not list or guess programmes: say the admissions team will ' +
  'share the right options, and offer a counselling session.';

const definition = {
  name,
  description:
    "Finds programmes at this institution's colleges that match the student's interest and current qualification. " +
    'Use it when a student or parent asks what courses exist, which course suits them, or what the options are after ' +
    '10th, 12th or graduation. Base your answer only on the returned facts: reuse `display`, mention any `caveat` and ' +
    'follow `note`. Never invent programmes, fees, dates or eligibility.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description:
          'The interest in a few English words (translate Hindi/Hinglish), e.g. "animation", "investment banking" or ' +
          '"AI after 12th". Omit for a general overview.',
      },
      qualification: {
        type: 'string',
        enum: QUALIFICATIONS,
        description: "The student's highest qualification, completed or about to be completed. Omit if unknown.",
      },
      institute: {
        type: 'string',
        enum: INSTITUTES,
        description:
          'Only this institute: TSCFM (management, banking & finance, digital marketing) or TSIT (AI, animation & VFX, ' +
          'gaming, design & video). Omit for both.',
      },
      limit: { type: 'integer', description: 'How many programmes to return, 1-5 (default 3).' },
    },
    required: [],
    additionalProperties: false,
  },
};

// ------------------------------------------------------------------ ranking constants

const FIELD_WEIGHTS = { name: 3, keywords: 2.5, category: 2, format: 1, campuses: 1, highlights: 0.75 };
const SYNONYM_WEIGHT = 0.55;
const SPECIFICITY_WEIGHT = 1.5;
const PHRASE_IN_NAME_BONUS = 3;
const PHRASE_IS_KEYWORD_BONUS = 2;
const CODE_MATCH_BONUS = 2;
const MIN_SCORE = 0.7;
const RELATIVE_CUTOFF = 0.3;
const SAME_LEVEL_DAMPING = 0.85;

// Qualification ladder: a student can take courses open to their level or a lower one.
const RANK = { '10th': 1, '12th': 2, diploma: 2, graduate: 3, postgraduate: 4, working_professional: 3 };
// Courses that publish no eligibility are offered to graduates and above only - never promised to school students.
const OPEN_IF_UNPUBLISHED = new Set(['graduate', 'postgraduate', 'working_professional']);
const QUAL_LABEL = {
  '10th': '10th pass students',
  '12th': '12th pass students',
  diploma: 'diploma holders',
  graduate: 'graduates',
  postgraduate: 'postgraduates',
  working_professional: 'working professionals',
};
const QUAL_ALIASES = {
  10: '10th',
  tenth: '10th',
  ssc: '10th',
  sslc: '10th',
  matric: '10th',
  class_10: '10th',
  12: '12th',
  twelfth: '12th',
  hsc: '12th',
  puc: '12th',
  intermediate: '12th',
  class_12: '12th',
  polytechnic: 'diploma',
  graduation: 'graduate',
  graduated: 'graduate',
  bachelor: 'graduate',
  bachelors: 'graduate',
  degree: 'graduate',
  pg: 'postgraduate',
  post_graduate: 'postgraduate',
  post_graduation: 'postgraduate',
  postgraduation: 'postgraduate',
  master: 'postgraduate',
  masters: 'postgraduate',
  working: 'working_professional',
  professional: 'working_professional',
  working_professionals: 'working_professional',
  employed: 'working_professional',
  job: 'working_professional',
};

// Qualification hints inside a free-text query ("AI after 12th"), most specific first. Matched text is removed.
const QUAL_PATTERNS = [
  ['postgraduate', /\b(?:after|completed|done|finished|did)\s+(?:my\s+|a\s+|the\s+)?(?:post[\s-]*graduation|pg|masters?|master's|m\.?\s?com|mcom|m\.?\s?sc|msc|mba|m\.?\s?a)\b/g],
  ['working_professional', /\b(?:working\s+professionals?|i\s*(?:am|'m)\s+(?:currently\s+)?working|currently\s+working|work(?:ing)?\s+experience|years?\s+of\s+(?:work\s+)?experience|(?:job|naukri)\s+(?:karta|karti|kar\s+raha|kar\s+rahi))\b/g],
  ['graduate', /\b(?:after|completed|done|finished|did)\s+(?:my\s+|a\s+|the\s+)?(?:graduation|degree|bachelor's|bachelors?|b\.?\s?com|bcom|b\.?\s?sc|bsc|b\.?\s?a|bba|bms|bca|baf|bbi|b\.?\s?tech|btech|b\.?\s?e)\b|\b(?:i\s*(?:am|'m)|im)\s+(?:a\s+)?graduate\b|\bgraduated\b|\bfor\s+graduates?\b|\bgraduate\s+(?:hoon|hu|hun|hai)\b/g],
  ['diploma', /\b(?:after|completed|done|finished|did)\s+(?:my\s+|a\s+)?(?:polytechnic\s+)?diploma\b|\bdiploma\s+holders?\b/g],
  ['12th', /\b(?:12th|12\s+th|twelfth|hsc|class\s*12|std\.?\s*12|xii|12\s*(?:pass|vi|vin))\b/g],
  ['10th', /\b(?:10th|10\s+th|tenth|ssc|class\s*10|std\.?\s*10|matric|10\s*(?:pass|vi|vin))\b/g],
];

const INSTITUTE_ALIASES = [
  [/\b(?:thadomal\s+shahani\s+)?institute\s+of\s+technology\b/g, ' tsit '],
  [/\b(?:thadomal\s+shahani\s+)?cent(?:re|er)\s+for\s+management\b/g, ' tscfm '],
];

const STOPWORDS = new Set(
  (
    // English function words and request filler
    'a an the and or but if of to in on at by for with from into onto about as is are was were be been being am do ' +
    'does did doing done i me my mine we our you your he she it its they them their this that these those there here ' +
    'what which who whom how when where why can could should would will shall may might must not no yes ok okay please ' +
    'pls plz kindly want wanna need needs like interested interest looking look find show tell know get give suggest ' +
    'suggestion recommend best good top better great suitable suit right option options choice choices available some ' +
    'any all more most other others related kind type also just only very make become work ' +
    // course-search filler: the field of interest is what matters
    'course courses program programs programme programmes class classes training study studies studying learn ' +
    'learning join joining admission admissions college colleges institute institutes school university career ' +
    'careers job jobs future scope field stream streams line after before then now fee fees cost costs price ' +
    'eligibility eligible duration campus campuses detail details info student students pass passed passing complete ' +
    'completed completing finish finished science sciences arts humanities mumbai india shahani thadomal ' +
    // qualification words (handled by the qualification filter)
    '10th 12th tenth twelfth ssc hsc graduation graduate graduates graduated ' +
    // Hinglish
    'kya hai hain ho mujhe muje mujhko mera meri mere hum aap aapka aapki tum karna karni karne karo karu karun kar ' +
    'krna krni chahiye chahta chahti chahte ke ki ka ko se me mein main mai hu hoon hun tha thi baad bad liye liya ' +
    'wala wali wale koi kuch konsa kaunsa kaun sa acha accha achha bhai sir madam ji aur ya bhi toh to na nahi nahin ' +
    'batao bataiye bataye padhai padhna padhni sikhna seekhna sikhni sakta sakti sakte'
  ).split(/\s+/)
);

// Words that describe a course's level rather than its subject (ignored when judging how specific a name is).
const NAME_FILLER = new Set([
  'professional', 'advanced', 'advance', 'expert', 'fundamental', 'course', 'programme', 'program', 'bachelor',
  'degree', 'certificate', 'certification', 'diploma', 'master', 'specialization', 'specialisation', 'crash',
  'build', 'own', 'basic', 'pg', 'postgraduate',
]);

// Interest synonyms: a query word also matches the other members of its group, at a lower weight.
const SYNONYM_GROUPS = [
  ['animation', 'animator', 'animate', '3d', 'vfx', 'visual effects', 'motion', 'motion graphics', 'cgi', 'maya', 'blender', 'compositing'],
  ['game', 'gaming', 'unreal', 'unreal engine', 'game art', 'game design', 'game development'],
  // "science" is a stopword, so "data science" searches as "data" (finds the data-analytics course too).
  ['ai', 'artificial intelligence', 'machine learning', 'ml', 'data', 'analytics', 'python', 'genai', 'generative ai', 'deep learning', 'chatgpt', 'ai agents', 'automation'],
  // Coding questions should reach the courses that actually teach Python/SQL, not every AI course.
  ['coding', 'programming', 'python', 'sql', 'developer'],
  ['finance', 'financial', 'banking', 'bank', 'investment', 'wealth', 'insurance', 'tax', 'taxation', 'gst', 'accounts', 'accounting', 'commerce', 'bcom', 'bfsi', 'stock market', 'share market'],
  ['marketing', 'digital marketing', 'social media', 'seo', 'ads', 'advertising', 'instagram'],
  ['mba', 'management', 'pgdm', 'business', 'manager', 'business administration', 'leadership'],
  ['design', 'designer', 'graphic', 'graphic design', 'ui', 'ux', 'ui ux', 'video editing', 'editing', 'video', 'photoshop', 'figma', 'canva'],
  ['pg', 'postgraduate'],
  ['infotech', 'technology', 'tech'],
];

// ------------------------------------------------------------------ text processing

const PHRASES = [
  [/\binformation\s+technology\b/g, ' infotech '],
  [/\bartificial\s+intelligence\b/g, ' ai '],
  [/\ba\.i\.?(?![a-z])/g, ' ai '],
  [/\bmachine[\s-]+learning\b/g, ' ml '],
  [/\bvisual\s+effects?\b/g, ' vfx '],
  [/\bgen[\s-]*ai\b/g, ' generative ai '],
  [/\bpower\s*bi\b/g, ' powerbi '],
  [/\bui\s*(?:\/|&|\+|-|and)?\s*ux\b/g, ' ui ux '],
  [/\bb\.\s?sc\b\.?/g, ' bsc '],
  [/\bb\.?\s?com\b\.?/g, ' bcom '],
  [/\bm\.\s?b\.\s?a\b\.?/g, ' mba '],
  [/\b([23])\s*-?\s*d\b/g, ' $1d '],
  [/\bfull[\s-]+time\b/g, ' fulltime '],
  [/\bpart[\s-]+time\b/g, ' parttime '],
  [/\bpost[\s-]*graduat(?:e|es|ion)\b/g, ' postgraduate '],
  [/\bmaster'?s\b/g, ' postgraduate '],
  [/\bmaster\s+of\b/g, ' postgraduate '],
  [/\bno[\s-]+code\b/g, ' nocode '],
  // "wealth management" is a finance topic, not a management programme: keep it out of plain "management" searches.
  [/\b(wealth|risk|project|product)\s+management\b/g, ' $1 $1management '],
];

function lowerText(text) {
  // "IT" in capitals is information technology; lower-case "it" is a pronoun.
  return ` ${String(text == null ? '' : text).replace(/\bIT\b/g, ' infotech ')} `
    .toLowerCase()
    .replace(/[‘’`´]/g, "'");
}

function normalizeText(text) {
  let s = lowerText(text);
  for (const [re, replacement] of PHRASES) s = s.replace(re, replacement);
  return s;
}

function stem(token) {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && /(?:xes|ches|shes)$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !/(?:ss|us|is)$/.test(token)) return token.slice(0, -1);
  return token;
}

/** [{ raw, token }] - token is the stemmed form used for matching. */
function tokenizeDetailed(text) {
  const out = [];
  for (const raw of normalizeText(text).split(/[^a-z0-9]+/)) {
    if (raw.length < 2) continue;
    out.push({ raw, token: stem(raw) });
  }
  return out;
}

function tokenize(text) {
  return tokenizeDetailed(text).map((t) => t.token);
}

function isStopword(t) {
  return STOPWORDS.has(t.raw) || STOPWORDS.has(t.token);
}

function meaningfulTokens(text) {
  return tokenizeDetailed(text).filter((t) => !isStopword(t)).map((t) => t.token);
}

function containsAll(set, seq) {
  for (const t of seq) if (!set.has(t)) return false;
  return true;
}

function containsSequence(hay, needle) {
  if (!needle.length || needle.length > hay.length) return false;
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    let ok = true;
    for (let k = 0; k < needle.length; k += 1) {
      if (hay[i + k] !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Removes negative mentions ("(not paid ads or SEO)", "camera shooting is not covered") before indexing. */
function stripNegations(text) {
  return String(text || '')
    .replace(/\(\s*see\b[^)]*\)/gi, ' ')
    .replace(/[^.;:()]*\b(?:not|doesn't|don't|isn't)\b[^.;:()]*/gi, ' ');
}

const GROUPS = SYNONYM_GROUPS.map((members) => {
  const seen = new Set();
  const seqs = [];
  for (const member of members) {
    const seq = tokenize(member);
    const key = seq.join(' ');
    if (!seq.length || seen.has(key)) continue;
    seen.add(key);
    seqs.push(seq);
  }
  return seqs;
});
const PHRASE_MEMBERS = GROUPS.flatMap((seqs, g) => seqs.filter((s) => s.length > 1).map((seq) => ({ seq, g }))).sort(
  (a, b) => b.seq.length - a.seq.length
);

/** Splits query tokens into concepts: known multi-word phrases first, then single meaningful words. */
function buildConcepts(qTokens) {
  const tokens = qTokens.map((t) => t.token);
  const used = tokens.map(() => false);
  const seen = new Set();
  const concepts = [];
  for (const { seq, g } of PHRASE_MEMBERS) {
    for (let i = 0; i + seq.length <= tokens.length; i += 1) {
      let match = true;
      for (let k = 0; k < seq.length; k += 1) {
        if (used[i + k] || tokens[i + k] !== seq[k]) {
          match = false;
          break;
        }
      }
      if (!match) continue;
      for (let k = 0; k < seq.length; k += 1) used[i + k] = true;
      const key = seq.join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      concepts.push({ direct: seq, synonyms: GROUPS[g].filter((s) => s.join(' ') !== key), label: key });
    }
  }
  for (let i = 0; i < tokens.length; i += 1) {
    if (used[i] || isStopword(qTokens[i])) continue;
    used[i] = true;
    const t = tokens[i];
    if (seen.has(t)) continue;
    seen.add(t);
    const synonyms = [];
    for (const seqs of GROUPS) {
      if (!seqs.some((s) => s.length === 1 && s[0] === t)) continue;
      for (const s of seqs) if (!(s.length === 1 && s[0] === t)) synonyms.push(s);
    }
    concepts.push({ direct: [t], synonyms, label: qTokens[i].raw });
  }
  return { concepts, baseTokens: tokens.filter((_, i) => used[i]) };
}

// ------------------------------------------------------------------ catalogue

const catalogCache = new Map();
const warned = new Set();

function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  log.warn(message);
}

function str(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function strList(value) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()) : [];
}

function normalizeCourse(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id);
  const courseName = str(raw.name);
  const institute = str(raw.institute);
  if (!id || !courseName || !institute) return null;
  return {
    id,
    institute,
    name: courseName,
    category: str(raw.category) || 'Other',
    level: str(raw.level) || 'Programme',
    duration: str(raw.duration) || 'Not published (the admissions team confirms)',
    mode: str(raw.mode) || 'Not published (the admissions team confirms)',
    eligibility: str(raw.eligibility) || 'Not published; the admissions team confirms',
    qualifications: strList(raw.qualifications).filter((q) => QUALIFICATIONS.includes(q)),
    fees: str(raw.fees),
    campuses: strList(raw.campuses),
    highlights: strList(raw.highlights),
    keywords: strList(raw.keywords),
    url: str(raw.url),
    caveat: str(raw.caveat),
    asOf: str(raw.asOf),
  };
}

function isPublished(value) {
  return Boolean(value) && !/^not published/i.test(value);
}

function minRank(qualifications) {
  const levels = qualifications.filter((q) => q !== 'working_professional').map((q) => RANK[q]);
  if (levels.length) return Math.min(...levels);
  return qualifications.length ? RANK.working_professional : null; // null = eligibility not published
}

function indexCourse(course, idx) {
  const coreName = new Set(
    tokenizeDetailed(course.name.replace(/\([^)]*\)/g, ' '))
      .filter((t) => !isStopword(t) && !NAME_FILLER.has(t.token))
      .map((t) => t.token)
  );
  const set = (text) => new Set(tokenize(text));
  return {
    course,
    idx,
    nameSeq: meaningfulTokens(course.name),
    // Short codes in brackets, e.g. "(MBA)" or "(B.Sc. AI)": an exact query match earns a bonus.
    nameCodes: (course.name.match(/\(([^)]*)\)/g) || []).map(meaningfulTokens).filter((s) => s.length),
    coreName,
    keywordSeqs: course.keywords.map(meaningfulTokens).filter((s) => s.length),
    fields: [
      { weight: FIELD_WEIGHTS.name, set: set(course.name) },
      { weight: FIELD_WEIGHTS.keywords, set: set(course.keywords.join(' | ')) },
      { weight: FIELD_WEIGHTS.category, set: set(course.category) },
      { weight: FIELD_WEIGHTS.format, set: set(`${course.level} | ${isPublished(course.mode) ? course.mode : ''}`) },
      { weight: FIELD_WEIGHTS.campuses, set: set(course.campuses.join(' | ')) },
      { weight: FIELD_WEIGHTS.highlights, set: set(course.highlights.map(stripNegations).join(' | ')) },
    ],
    minRank: minRank(course.qualifications),
    isBachelor: /\bbachelor/i.test(course.level),
  };
}

function asOfLabel(courses) {
  const latest = courses.map((c) => c.asOf).filter((v) => /^\d{4}-\d{2}/.test(v || '')).sort().pop();
  if (!latest) return null;
  const month = Number(latest.slice(5, 7));
  return month >= 1 && month <= 12 ? `${MONTHS_SHORT[month - 1]} ${latest.slice(0, 4)}` : latest.slice(0, 4);
}

function buildCatalog(catalogName, courses) {
  const institutes = [];
  const categories = new Map();
  for (const c of courses) {
    if (!institutes.includes(c.institute)) institutes.push(c.institute);
    if (!categories.has(c.institute)) categories.set(c.institute, []);
    if (!categories.get(c.institute).includes(c.category)) categories.get(c.institute).push(c.category);
  }
  return {
    name: catalogName,
    entries: courses.map(indexCourse),
    institutes,
    summary: institutes.map((inst) => `${inst} (${categories.get(inst).join(', ')})`).join('; '),
    asOfLabel: asOfLabel(courses),
  };
}

/** Loads and indexes knowledge/<catalogName>.js once; null when missing, invalid or empty. */
function loadCatalog(catalogName) {
  if (typeof catalogName !== 'string' || !CATALOG_NAME_RE.test(catalogName)) return null;
  if (catalogCache.has(catalogName)) return catalogCache.get(catalogName);
  let mod;
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    mod = require(`../../knowledge/${catalogName}`);
  } catch (err) {
    warnOnce(catalogName, `course catalogue "${catalogName}" unavailable (${String(err && err.message).split('\n')[0]})`);
    return null;
  }
  let list = null;
  if (Array.isArray(mod)) list = mod;
  else if (mod && Array.isArray(mod.courses)) list = mod.courses;
  const seen = new Set();
  const courses = [];
  for (const raw of list || []) {
    const course = normalizeCourse(raw);
    if (!course || seen.has(course.id)) continue;
    seen.add(course.id);
    courses.push(course);
  }
  if (!courses.length) {
    warnOnce(catalogName, `course catalogue "${catalogName}" has no usable courses`);
    return null;
  }
  const catalog = buildCatalog(catalogName, courses);
  catalogCache.set(catalogName, catalog);
  return catalog;
}

// ------------------------------------------------------------------ eligibility + ranking

function isEligible(entry, qualification) {
  if (!qualification) return true;
  const quals = entry.course.qualifications;
  if (!quals.length) return OPEN_IF_UNPUBLISHED.has(qualification);
  if (quals.includes(qualification)) return true;
  return quals.some((q) => q !== 'working_professional' && RANK[q] <= RANK[qualification]);
}

/** Prefers courses pitched at the student's own level (a graduate rarely wants a second bachelor's degree). */
function fitFactor(entry, qualification) {
  if (!qualification) return 1;
  if (entry.minRank == null) return 0.9;
  let fit = 1 - 0.08 * Math.max(0, RANK[qualification] - entry.minRank);
  if (entry.isBachelor && RANK[qualification] >= RANK.graduate) fit *= 0.6;
  return fit;
}

/**
 * Scores one course against the query concepts. perConcept[i] is concept i's weighted field score; direct[i] says
 * whether the concept itself (not just a synonym) appears in the course.
 */
function relevance(entry, concepts, baseTokens) {
  let sum = 0;
  let matched = 0;
  const nameHits = new Map(); // core-name token -> 1 (direct hit) | 0.5 (synonym hit)
  const perConcept = [];
  const direct = [];
  for (const concept of concepts) {
    let score = 0;
    let isDirect = false;
    for (const field of entry.fields) {
      let best = 0;
      if (containsAll(field.set, concept.direct)) {
        best = 1;
        isDirect = true;
      } else if (concept.synonyms.some((s) => containsAll(field.set, s))) {
        best = SYNONYM_WEIGHT;
      }
      score += best * field.weight;
    }
    perConcept.push(score);
    direct.push(isDirect);
    if (score <= 0) continue;
    matched += 1;
    sum += score;
    if (containsAll(entry.coreName, concept.direct)) for (const t of concept.direct) nameHits.set(t, 1);
    for (const seq of concept.synonyms) {
      if (containsAll(entry.coreName, seq)) for (const t of seq) if (!nameHits.has(t)) nameHits.set(t, 0.5);
    }
  }
  if (!matched) return { score: 0, perConcept, direct };
  let hitWeight = 0;
  for (const w of nameHits.values()) hitWeight += w;
  let bonus = entry.coreName.size ? (SPECIFICITY_WEIGHT * hitWeight) / entry.coreName.size : 0;
  if (baseTokens.length >= 2) {
    if (containsSequence(entry.nameSeq, baseTokens)) bonus += PHRASE_IN_NAME_BONUS;
    else if (entry.keywordSeqs.some((k) => k.length === baseTokens.length && containsSequence(k, baseTokens))) bonus += PHRASE_IS_KEYWORD_BONUS;
  }
  if (entry.nameCodes.some((c) => c.length === baseTokens.length && containsSequence(c, baseTokens))) bonus += CODE_MATCH_BONUS;
  const coverage = matched / concepts.length;
  return { score: (sum + bonus) * (0.5 + 0.5 * coverage), perConcept, direct };
}

/** Greedy top-k that gently prefers a mix of levels (degree, professional, short course...). */
function pickDiverseLevels(pool, limit) {
  const remaining = pool.slice();
  const picked = [];
  const levelCount = new Map();
  while (picked.length < limit && remaining.length) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    remaining.forEach((item, i) => {
      const adjusted = item.score * SAME_LEVEL_DAMPING ** (levelCount.get(item.entry.course.level) || 0);
      if (adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && item.entry.idx < remaining[bestIdx].entry.idx)) {
        bestScore = adjusted;
        bestIdx = i;
      }
    });
    const [item] = remaining.splice(bestIdx, 1);
    picked.push(item);
    levelCount.set(item.entry.course.level, (levelCount.get(item.entry.course.level) || 0) + 1);
  }
  return picked;
}

/** No query: one course per (institute, category) in turn, alternating institutes, best fit first. */
function pickOverview(items, limit) {
  const groups = new Map();
  for (const item of items) {
    const key = `${item.entry.course.institute}\u0001${item.entry.course.category}`;
    if (!groups.has(key)) groups.set(key, { institute: item.entry.course.institute, items: [] });
    groups.get(key).items.push(item);
  }
  const lanes = new Map();
  for (const group of groups.values()) {
    group.items.sort((a, b) => b.score - a.score || a.entry.idx - b.entry.idx);
    if (!lanes.has(group.institute)) lanes.set(group.institute, []);
    lanes.get(group.institute).push(group);
  }
  const laneList = Array.from(lanes.values());
  const order = [];
  const longest = Math.max(0, ...laneList.map((l) => l.length));
  for (let i = 0; i < longest; i += 1) for (const lane of laneList) if (lane[i]) order.push(lane[i]);
  const picked = [];
  for (let round = 0; picked.length < limit; round += 1) {
    let added = false;
    for (const group of order) {
      if (picked.length >= limit) break;
      if (group.items[round]) {
        picked.push(group.items[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  return picked;
}

function parseQuery(rawQuery, catalog) {
  let text = lowerText(rawQuery || '');
  let qualification = null;
  for (const [qual, re] of QUAL_PATTERNS) {
    let hit = false;
    text = text.replace(re, () => {
      hit = true;
      return ' ';
    });
    if (hit && !qualification) qualification = qual;
  }
  for (const [re, replacement] of INSTITUTE_ALIASES) text = text.replace(re, replacement);
  const mentioned = [];
  for (const code of catalog.institutes) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRe(code.toLowerCase())}(?=[^a-z0-9]|$)`, 'g');
    if (re.test(text)) {
      mentioned.push(code);
      text = text.replace(re, '$1 ');
    }
  }
  return {
    qualification,
    institute: mentioned.length === 1 ? mentioned[0] : null,
    ...buildConcepts(tokenizeDetailed(text)),
  };
}

// ------------------------------------------------------------------ output

/** Compact WhatsApp summary of one course (<= 350 chars): *bold* name, "• " bullets, no links. */
function buildDisplay(course) {
  const header = `*${truncate(course.name, 110)}* (${course.institute})${isPublished(course.duration) ? ` — ${truncate(course.duration, 60)}` : ''}`;
  const lines = [header];
  const room = (label) => DISPLAY_MAX - lines.join('\n').length - 1 - label.length;
  const add = (label, value, max) => {
    const space = Math.min(max, room(label));
    if (!value || space < 24) return;
    lines.push(`${label}${truncate(value, space)}`);
  };
  add('• Eligibility: ', course.eligibility, 130);
  if (course.fees) add('• Fees: ', course.fees, 120);
  if (course.campuses.length) add('• Campuses: ', course.campuses.join(', '), 90);
  const highlight = course.highlights.find((h) => h.length <= Math.min(120, room('• ')));
  if (highlight) lines.push(`• ${highlight}`);
  return lines.join('\n');
}

function toOutput(course) {
  return {
    id: course.id,
    name: course.name,
    institute: course.institute,
    category: course.category,
    level: course.level,
    duration: course.duration,
    mode: course.mode,
    eligibility: course.eligibility,
    fees: course.fees || null,
    campuses: course.campuses.slice(),
    highlights: course.highlights.slice(),
    url: course.url,
    caveat: course.caveat || null,
    display: buildDisplay(course),
  };
}

function courseRef(entry) {
  return `${entry.course.name} (${entry.course.institute})`;
}

function listRefs(items, max = 2) {
  const shown = items.slice(0, max).map((item) => courseRef(item.entry));
  const more = items.length - shown.length;
  return `${shown.join('; ')}${more > 0 ? ` and ${more} more` : ''}`;
}

function describeExcluded(entry, qualification) {
  const { course } = entry;
  const word = { '10th': '10th', '12th': '12th' }[qualification];
  const caveat = word && course.caveat && course.caveat.includes(word) ? ` (${truncate(course.caveat, 170)})` : '';
  return `${courseRef(entry)}: ${truncate(course.eligibility, 100)}${caveat}`;
}

function buildNote(o) {
  const parts = [];
  const label = o.qualification ? QUAL_LABEL[o.qualification] : null;
  const inferred = [];
  if (o.qualificationSource === 'query') inferred.push(`qualification: ${label}`);
  if (o.instituteSource === 'query') inferred.push(`institute: ${o.institute}`);
  if (inferred.length) parts.push(`Filters read from the query (${inferred.join(', ')}).`);

  if (!o.count) {
    if (o.nothingRelevant) {
      parts.push(
        `No programme in the catalogue matches "${o.queryText}". Say so honestly and don't suggest programmes that ` +
          `aren't listed. On offer: ${o.catalog.summary}.`
      );
    } else {
      const scope = [o.institute ? `at ${o.institute}` : '', label ? `open to ${label}` : ''].filter(Boolean).join(' ');
      parts.push(o.queryText ? `No programme${scope ? ` ${scope}` : ''} matches "${o.queryText}".` : `No programme${scope ? ` ${scope}` : ''} is listed.`);
    }
  } else if (!o.queryText) {
    parts.push("This is a spread across areas; ask what the student enjoys to narrow it down.");
  }
  if (o.count && o.picked.some((p) => p.entry.course.caveat)) parts.push('Mention each caveat and say the admissions team confirms it.');
  if (o.unmatched.length && !o.nothingRelevant) {
    parts.push(`Nothing in the catalogue matched "${o.unmatched.join('", "')}"; don't imply a programme covers it.`);
  }
  if (o.excludedPublished.length) {
    parts.push(`Relevant but not open to ${label} as published: ${o.excludedPublished.slice(0, 2).map((s) => describeExcluded(s.entry, o.qualification)).join('; ')}.`);
  }
  if (o.excludedUnpublished.length) {
    const one = o.excludedUnpublished.length === 1;
    parts.push(`${listRefs(o.excludedUnpublished)} ${one ? "doesn't" : "don't"} publish eligibility; the admissions team confirms whether ${one ? 'it suits' : 'they suit'} ${label}.`);
  }
  if (o.otherInstitute.length) parts.push(`Matching programmes outside ${o.institute}: ${listRefs(o.otherInstitute)}.`);
  if (o.qualification === 'diploma' && o.count) parts.push('Whether a diploma is accepted in place of 12th is confirmed by the admissions team.');
  parts.push(
    `Details are as published on the institutes' websites${o.catalog.asOfLabel ? ` (${o.catalog.asOfLabel})` : ''} and can change. ` +
      'Fees not listed are shared by the admissions team. Never guarantee admission, placement or salaries. ' +
      'Offer a counselling session for a personal shortlist.'
  );
  return parts.join(' ');
}

/**
 * Pure search over a loaded catalogue.
 * @returns {{ picked: Array<{ entry, score }>, note: string }}
 */
function searchCatalog(catalog, { query = null, qualification = null, institute = null, limit = DEFAULT_LIMIT } = {}) {
  const parsed = parseQuery(query, catalog);
  const qual = qualification || parsed.qualification;
  const inst = institute || parsed.institute;
  const inInstitute = (entry) => !inst || entry.course.institute === inst;
  const base = {
    catalog,
    qualification: qual,
    qualificationSource: qualification ? 'input' : parsed.qualification ? 'query' : null,
    institute: inst,
    instituteSource: institute ? 'input' : parsed.institute ? 'query' : null,
    queryText: parsed.concepts.length ? truncate(String(query).replace(/["\s]+/g, ' ').trim(), 60) : null,
    unmatched: [],
    nothingRelevant: false,
    excludedPublished: [],
    excludedUnpublished: [],
    otherInstitute: [],
  };

  if (!parsed.concepts.length) {
    const pool = catalog.entries.filter((e) => inInstitute(e) && isEligible(e, qual)).map((entry) => ({ entry, score: fitFactor(entry, qual) }));
    const picked = pickOverview(pool, limit);
    const hidden = qual && !OPEN_IF_UNPUBLISHED.has(qual)
      ? catalog.entries.filter((e) => inInstitute(e) && !e.course.qualifications.length).map((entry) => ({ entry }))
      : [];
    const other = !picked.length && inst
      ? catalog.entries.filter((e) => !inInstitute(e) && isEligible(e, qual)).map((entry) => ({ entry }))
      : [];
    return {
      picked,
      note: buildNote({ ...base, count: picked.length, picked, excludedUnpublished: hidden, otherInstitute: other }),
    };
  }

  const scored = catalog.entries.map((entry) => ({ entry, ...relevance(entry, parsed.concepts, parsed.baseTokens) }));
  const top = Math.max(0, ...scored.map((s) => s.score));
  const cutoff = Math.max(MIN_SCORE, RELATIVE_CUTOFF * top);
  // When a query word appears verbatim somewhere in the catalogue, a synonym-only match for it doesn't qualify a
  // course on its own ("tax" should find the tax programme, not every finance course).
  const hasDirect = parsed.concepts.map((_, i) => scored.some((s) => s.direct[i]));
  const qualifies = (s) => parsed.concepts.some((_, i) => (hasDirect[i] ? s.direct[i] : s.perConcept[i] > 0));
  const relevant = scored
    .filter((s) => s.score >= cutoff && qualifies(s))
    .sort((a, b) => b.score - a.score || a.entry.idx - b.entry.idx);
  const pool = relevant
    .filter((s) => inInstitute(s.entry) && isEligible(s.entry, qual))
    .map((s) => ({ entry: s.entry, score: s.score * fitFactor(s.entry, qual) }))
    .sort((a, b) => b.score - a.score || a.entry.idx - b.entry.idx);
  const picked = pickDiverseLevels(pool, limit);
  const excluded = qual ? relevant.filter((s) => inInstitute(s.entry) && !isEligible(s.entry, qual)) : [];
  const unmatched = parsed.concepts.filter((c, i) => scored.every((s) => !(s.perConcept[i] > 0))).map((c) => c.label);
  return {
    picked,
    note: buildNote({
      ...base,
      count: picked.length,
      picked,
      unmatched,
      nothingRelevant: !relevant.length,
      excludedPublished: excluded.filter((s) => s.entry.course.qualifications.length),
      excludedUnpublished: excluded.filter((s) => !s.entry.course.qualifications.length),
      otherInstitute: inst && picked.length < limit ? relevant.filter((s) => !inInstitute(s.entry) && isEligible(s.entry, qual)) : [],
    }),
  };
}

// ------------------------------------------------------------------ handler

function readQualification(input) {
  const raw = input ? input.qualification : undefined;
  if (raw == null || String(raw).trim() === '') return null;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
  return readEnum({ qualification: QUAL_ALIASES[key] || key }, 'qualification', QUALIFICATIONS);
}

function readInstitute(input, institutes) {
  const raw = input ? input.institute : undefined;
  if (raw == null || String(raw).trim() === '') return null;
  let text = lowerText(raw);
  for (const [re, replacement] of INSTITUTE_ALIASES) text = text.replace(re, replacement);
  const hits = institutes.filter((code) => new RegExp(`(^|[^a-z0-9])${escapeRe(code.toLowerCase())}([^a-z0-9]|$)`).test(text));
  return hits.length === 1 ? hits[0] : null;
}

/** Adds the returned courses to the turn's knowledge trace (console "Knowledge retrieved" panel). */
function recordTrace(ctx, picked) {
  const turnState = ctx && ctx.turnState;
  if (!turnState || !Array.isArray(turnState.kbHits)) return;
  for (const item of picked) {
    const id = `course:${item.entry.course.id}`;
    const score = Math.round((Number(item.score) || 0) * 100) / 100;
    const prev = turnState.kbHits.find((k) => k.id === id);
    if (!prev) turnState.kbHits.push({ id, title: courseRef(item.entry), score });
    else if (score > prev.score) prev.score = score;
  }
}

async function handler(input, ctx) {
  const query = readString(input, 'query', { max: 200 });
  const limitRaw = readNumber(input, 'limit', { integer: true, defaultValue: DEFAULT_LIMIT });
  const limit = Math.min(MAX_LIMIT, Math.max(1, limitRaw));
  const catalog = loadCatalog(ctx && ctx.tenant ? ctx.tenant.courseCatalog : null);
  if (!catalog) return { ok: false, error: 'NO_CATALOG', message: NO_CATALOG_MESSAGE };
  const { picked, note } = searchCatalog(catalog, {
    query,
    qualification: readQualification(input),
    institute: readInstitute(input, catalog.institutes),
    limit,
  });
  recordTrace(ctx, picked);
  return {
    ok: true,
    count: picked.length,
    courses: picked.map((item) => toOutput(item.entry.course)),
    note,
  };
}

module.exports = {
  name,
  label: 'Course finder',
  definition,
  handler,
  loadCatalog,
  searchCatalog,
  buildDisplay,
  QUALIFICATIONS,
};
