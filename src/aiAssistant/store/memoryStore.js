'use strict';

/**
 * In-memory implementation of the AI assistant store (ARCHITECTURE.md §5).
 *
 * Behaviour mirrors prismaStore.js exactly (sorting, pagination, search, counters,
 * SLOT_TAKEN). Every value handed out is a deep clone, so callers can never mutate
 * the stored state by accident. Per-process only: fine for local demos and tests,
 * not for a PM2 cluster.
 *
 * The field rules below (`shared`) are also used by prismaStore.js so both stores
 * accept and return exactly the same shapes.
 */

const crypto = require('node:crypto');

// ---------------------------------------------------------------------------
// Shared helpers (also used by prismaStore.js)
// ---------------------------------------------------------------------------

const MESSAGE_DIRECTIONS = ['inbound', 'outbound'];
const MESSAGE_SENDERS = ['customer', 'ai', 'agent', 'system'];
const LEAD_STAGES = ['new', 'engaged', 'qualified', 'booked', 'converted', 'lost'];

// Delivery statuses never move "backwards" (a late "delivered" must not overwrite "read").
const DELIVERY_RANK = { received: 0, pending: 1, simulated: 1, sent: 2, delivered: 3, read: 4 };
const DELIVERY_ALLOWED_PREVIOUS = {
  sent: [null, 'pending', 'simulated'],
  delivered: [null, 'pending', 'simulated', 'sent', 'failed'],
  read: [null, 'pending', 'simulated', 'sent', 'delivered', 'failed'],
  failed: [null, 'pending', 'sent'],
};

const codeError = (code, message, extra) => {
  const error = new Error(message || code);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
};

const notFound = (what) => codeError('NOT_FOUND', `${what} not found`, { status: 404 });
const slotTaken = () =>
  codeError('SLOT_TAKEN', 'That slot was just booked by someone else. Please pick another time.', { status: 409 });

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date);

const toDateOrUndefined = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

const toIntOrUndefined = (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return undefined;
  // Postgres INTEGER range
  return Math.max(-2147483648, Math.min(2147483647, Math.round(n)));
};

const toDecimalOrUndefined = (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value.replace(/[,\s₹]/g, '')) : Number(value);
  if (!Number.isFinite(n)) return undefined;
  // Decimal(14, 2): keep inside the column range, 2 decimals.
  const clamped = Math.max(-999999999999.99, Math.min(999999999999.99, n));
  return Math.round(clamped * 100) / 100;
};

const toStringOrUndefined = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'object') return undefined;
  return String(value);
};

const toBoolOrUndefined = (value) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(s)) return true;
  if (['false', '0', 'no', 'off'].includes(s)) return false;
  return undefined;
};

const toJsonOrUndefined = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  try {
    // Normalise to JSON-compatible data (drops undefined, turns Dates into ISO strings),
    // exactly what a JSONB column would hand back.
    return JSON.parse(JSON.stringify(value));
  } catch {
    return undefined;
  }
};

const CONVERTERS = {
  string: toStringOrUndefined,
  int: toIntOrUndefined,
  decimal: toDecimalOrUndefined,
  date: toDateOrUndefined,
  bool: toBoolOrUndefined,
  json: toJsonOrUndefined,
};

/** Keeps only known fields, converted to their column type. Unknown fields and undefined values are dropped. */
const pickFields = (input, spec) => {
  const out = {};
  if (!isPlainObject(input)) return out;
  for (const [field, type] of Object.entries(spec)) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) continue;
    const converted = CONVERTERS[type](input[field]);
    if (converted !== undefined) out[field] = converted;
  }
  return out;
};

const CONVERSATION_PATCH_SPEC = {
  contactName: 'string',
  contactPhone: 'string',
  userId: 'string',
  status: 'string',
  assignedAgentName: 'string',
  language: 'string',
  lastMessageAt: 'date',
  lastInboundAt: 'date',
  messageCount: 'int',
  unreadCount: 'int',
  summary: 'string',
  tags: 'json',
  metadata: 'json',
  createdAt: 'date', // only meaningful for imports / demo seeding
};

const MESSAGE_CREATE_SPEC = {
  conversationId: 'string',
  direction: 'string',
  sender: 'string',
  type: 'string',
  text: 'string',
  payload: 'json',
  trace: 'json',
  engine: 'string',
  model: 'string',
  latencyMs: 'int',
  inputTokens: 'int',
  outputTokens: 'int',
  externalMessageId: 'string',
  deliveryStatus: 'string',
  createdAt: 'date', // optional override (demo seeding); defaults to now
};

const MESSAGE_PATCH_SPEC = {
  externalMessageId: 'string',
  deliveryStatus: 'string',
  payload: 'json',
  trace: 'json',
};

const LEAD_SPEC = {
  name: 'string',
  phone: 'string',
  email: 'string',
  city: 'string',
  age: 'int',
  occupation: 'string',
  company: 'string',
  monthlyIncome: 'decimal',
  investmentAmount: 'decimal',
  investmentFrequency: 'string',
  investmentHorizonYears: 'int',
  goals: 'json',
  riskProfile: 'string',
  riskScore: 'int',
  interests: 'json',
  intentStage: 'string',
  score: 'int',
  notes: 'string',
  source: 'string',
  lastActivityAt: 'date',
};

const ADVISOR_SPEC = {
  name: 'string',
  title: 'string',
  email: 'string',
  phone: 'string',
  languages: 'json',
  specialties: 'json',
  workingHours: 'json',
  slotMinutes: 'int',
  active: 'bool',
};

const BOOKING_CREATE_SPEC = {
  tenantKey: 'string',
  advisorId: 'string',
  conversationId: 'string',
  leadId: 'string',
  customerName: 'string',
  customerPhone: 'string',
  topic: 'string',
  mode: 'string',
  startAt: 'date',
  endAt: 'date',
  status: 'string',
  meetingLink: 'string',
  notes: 'string',
  reminderSentAt: 'date',
  source: 'string',
  createdAt: 'date', // optional override (demo seeding)
};

const BOOKING_PATCH_SPEC = {
  conversationId: 'string',
  leadId: 'string',
  customerName: 'string',
  customerPhone: 'string',
  topic: 'string',
  mode: 'string',
  status: 'string',
  meetingLink: 'string',
  notes: 'string',
  reminderSentAt: 'date',
  source: 'string',
};

const KNOWLEDGE_SPEC = {
  title: 'string',
  category: 'string',
  content: 'string',
  tags: 'json',
  active: 'bool',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const clampInt = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
};

/** limit: undefined/null -> fallback; 0 or negative -> no limit (capped at hardMax). */
const normalizeLimit = (value, fallback, hardMax = 1000) => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return hardMax;
  return Math.min(hardMax, Math.floor(n));
};

const normalizeOffset = (value) => clampInt(value, 0, 0, 1e9);

/** "a,b" | ["a","b"] | "a" -> ["a","b"]; empty -> null */
const listFilter = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const items = (Array.isArray(value) ? value : String(value).split(','))
    .map((item) => String(item).trim())
    .filter(Boolean);
  return items.length ? items : null;
};

/** Conversation status filter; "open" = anything that is not closed. */
const conversationStatusFilter = (value) => {
  const items = listFilter(value);
  if (!items) return null;
  if (items.includes('open')) return { notIn: ['closed'] };
  return { in: items };
};

const normalizeSearch = (value) => {
  const s = String(value ?? '').trim();
  return s ? s.slice(0, 100) : null;
};

const includesCI = (haystack, needle) =>
  typeof haystack === 'string' && haystack.toLowerCase().includes(needle.toLowerCase());

const PREVIEW_MAX = 140;
const previewText = (text) => {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const cps = Array.from(flat);
  return cps.length > PREVIEW_MAX ? `${cps.slice(0, PREVIEW_MAX - 1).join('')}…` : flat;
};

const leadBrief = (lead) =>
  lead
    ? {
        id: lead.id,
        name: lead.name ?? null,
        phone: lead.phone ?? null,
        email: lead.email ?? null,
        company: lead.company ?? null,
        score: lead.score ?? 0,
        intentStage: lead.intentStage ?? 'new',
        riskProfile: lead.riskProfile ?? null,
        investmentAmount: lead.investmentAmount ?? null,
        investmentFrequency: lead.investmentFrequency ?? null,
        goals: lead.goals ?? null,
        lastActivityAt: lead.lastActivityAt ?? null,
      }
    : null;

const bookingBrief = (booking) =>
  booking
    ? {
        id: booking.id,
        advisorId: booking.advisorId,
        advisorName: booking.advisor ? booking.advisor.name : null,
        startAt: booking.startAt,
        endAt: booking.endAt,
        status: booking.status,
        mode: booking.mode,
        topic: booking.topic ?? null,
        meetingLink: booking.meetingLink ?? null,
      }
    : null;

const conversationBrief = (conversation) =>
  conversation
    ? {
        id: conversation.id,
        tenantKey: conversation.tenantKey,
        channel: conversation.channel,
        externalUserId: conversation.externalUserId,
        contactName: conversation.contactName ?? null,
        contactPhone: conversation.contactPhone ?? null,
        status: conversation.status,
        lastMessageAt: conversation.lastMessageAt,
        messageCount: conversation.messageCount ?? 0,
        sample: Boolean(conversation.metadata && conversation.metadata.sample),
      }
    : null;

/** Small, analytics-friendly copy of a trace (drops tool inputs/outputs and KB snippets). */
const reduceTrace = (trace) => {
  if (!isPlainObject(trace)) return null;
  const usage = isPlainObject(trace.usage) ? trace.usage : {};
  return {
    turnId: trace.turnId ?? null,
    intent: typeof trace.intent === 'string' ? trace.intent : null,
    engine: trace.engine ?? null,
    model: trace.model ?? null,
    fallbackReason: trace.fallbackReason ?? null,
    latencyMs: Number.isFinite(Number(trace.latencyMs)) ? Number(trace.latencyMs) : null,
    iterations: Number.isFinite(Number(trace.iterations)) ? Number(trace.iterations) : null,
    usage: {
      inputTokens: Number(usage.inputTokens) || 0,
      outputTokens: Number(usage.outputTokens) || 0,
      costUsd: Number(usage.costUsd) || 0,
    },
    steps: Array.isArray(trace.steps)
      ? trace.steps
          .filter((step) => isPlainObject(step))
          .map((step) => ({ kind: step.kind ?? 'tool', name: step.name ?? null, label: step.label ?? null, ok: step.ok !== false }))
      : [],
    lead: isPlainObject(trace.lead) ? { score: trace.lead.score ?? null, stage: trace.lead.stage ?? null } : null,
    guardrails: Array.isArray(trace.guardrails) ? trace.guardrails.filter((g) => typeof g === 'string') : [],
    needsHuman: Boolean(trace.needsHuman || trace.escalated),
  };
};

/** Row shape of store.stats.window().messages (same for both stores). */
const statsMessage = (message) => ({
  id: message.id,
  conversationId: message.conversationId,
  direction: message.direction,
  sender: message.sender,
  type: message.type,
  engine: message.engine ?? null,
  latencyMs: message.latencyMs ?? null,
  inputTokens: message.inputTokens ?? null,
  outputTokens: message.outputTokens ?? null,
  createdAt: message.createdAt,
  trace: message.trace ? reduceTrace(message.trace) : null,
  // Only system notices carry their payload (takeover/release events).
  payload: message.type === 'notice' && isPlainObject(message.payload) ? message.payload : null,
});

const validateMessageInput = (data) => {
  if (!data.conversationId) throw codeError('INVALID_INPUT', 'conversationId is required', { status: 400 });
  if (!MESSAGE_DIRECTIONS.includes(data.direction)) {
    throw codeError('INVALID_INPUT', `direction must be one of ${MESSAGE_DIRECTIONS.join(', ')}`, { status: 400 });
  }
  if (!MESSAGE_SENDERS.includes(data.sender)) {
    throw codeError('INVALID_INPUT', `sender must be one of ${MESSAGE_SENDERS.join(', ')}`, { status: 400 });
  }
};

/** Monotonic message timestamps per conversation (keeps same-millisecond replies in order). */
const nextMessageTime = (lastMessageAt, now) => {
  const nowMs = now.getTime();
  const lastMs = lastMessageAt instanceof Date ? lastMessageAt.getTime() : NaN;
  if (Number.isFinite(lastMs) && nowMs <= lastMs && lastMs - nowMs < 5000) return new Date(lastMs + 1);
  return now;
};

const deliveryUpdateAllowed = (current, next) => {
  const allowed = DELIVERY_ALLOWED_PREVIOUS[next];
  if (!allowed) return false;
  return allowed.includes(current ?? null);
};

const leadSortComparator = (sort) =>
  sort === 'recent'
    ? (a, b) => b.lastActivityAt - a.lastActivityAt || (a.id < b.id ? -1 : 1)
    : (a, b) => b.score - a.score || b.lastActivityAt - a.lastActivityAt || (a.id < b.id ? -1 : 1);

const emptyStageCounts = () => Object.fromEntries(LEAD_STAGES.map((stage) => [stage, 0]));

const shared = {
  LEAD_STAGES,
  DELIVERY_RANK,
  DELIVERY_ALLOWED_PREVIOUS,
  CONVERSATION_PATCH_SPEC,
  MESSAGE_CREATE_SPEC,
  MESSAGE_PATCH_SPEC,
  LEAD_SPEC,
  ADVISOR_SPEC,
  BOOKING_CREATE_SPEC,
  BOOKING_PATCH_SPEC,
  KNOWLEDGE_SPEC,
  UUID_RE,
  codeError,
  notFound,
  slotTaken,
  isPlainObject,
  pickFields,
  toDateOrUndefined,
  normalizeLimit,
  normalizeOffset,
  listFilter,
  conversationStatusFilter,
  normalizeSearch,
  previewText,
  leadBrief,
  bookingBrief,
  conversationBrief,
  reduceTrace,
  statsMessage,
  validateMessageInput,
  nextMessageTime,
  deliveryUpdateAllowed,
  emptyStageCounts,
};

// ---------------------------------------------------------------------------
// Memory store
// ---------------------------------------------------------------------------

const clone = (value) => (value === undefined || value === null ? value ?? null : structuredClone(value));
const newId = () => crypto.randomUUID();
const keyOf = (tenantKey, channel, externalUserId) => `${tenantKey}\u0000${channel}\u0000${externalUserId}`;

const inRange = (date, from, to) => {
  if (!(date instanceof Date)) return false;
  if (from && date < from) return false;
  if (to && date > to) return false;
  return true;
};

function createMemoryStore(options = {}) {
  const conversations = new Map();
  const conversationByKey = new Map();
  const messages = new Map();
  const messagesByConversation = new Map(); // conversationId -> Message[] (createdAt asc)
  const messageByExternalId = new Map();
  const leads = new Map();
  const leadByConversation = new Map();
  const advisors = new Map();
  const bookings = new Map();
  const knowledge = new Map();

  const advisorRef = (advisorId) => {
    const advisor = advisors.get(advisorId);
    return advisor ? { id: advisor.id, name: advisor.name, title: advisor.title ?? null } : null;
  };

  const outBooking = (booking) => (booking ? clone({ ...booking, advisor: advisorRef(booking.advisorId) }) : null);

  const conversationMatchesSearch = (conversation, search) => {
    if (!search) return true;
    const lead = leads.get(leadByConversation.get(conversation.id));
    return (
      includesCI(conversation.contactName, search) ||
      includesCI(conversation.contactPhone, search) ||
      includesCI(conversation.externalUserId, search) ||
      Boolean(lead && (includesCI(lead.name, search) || includesCI(lead.phone, search) || includesCI(lead.email, search) || includesCI(lead.company, search)))
    );
  };

  const leadMatchesSearch = (lead, search) => {
    if (!search) return true;
    const conversation = conversations.get(lead.conversationId);
    return (
      includesCI(lead.name, search) ||
      includesCI(lead.phone, search) ||
      includesCI(lead.email, search) ||
      includesCI(lead.company, search) ||
      includesCI(lead.city, search) ||
      Boolean(conversation && (includesCI(conversation.contactName, search) || includesCI(conversation.contactPhone, search)))
    );
  };

  const insertMessageSorted = (list, message) => {
    let i = list.length;
    while (i > 0 && list[i - 1].createdAt > message.createdAt) i -= 1;
    list.splice(i, 0, message);
  };

  const store = {
    kind: 'memory',
    healthy: true,
    note: options.note || 'In-memory store (per process; data resets on restart).',

    async init() {
      return store;
    },

    conversations: {
      async findOrCreate({ tenantKey, channel, externalUserId, contactName, contactPhone, userId } = {}) {
        if (!tenantKey || !channel || !externalUserId) {
          throw codeError('INVALID_INPUT', 'tenantKey, channel and externalUserId are required', { status: 400 });
        }
        const key = keyOf(tenantKey, channel, String(externalUserId));
        const now = new Date();
        const existingId = conversationByKey.get(key);
        if (existingId) {
          const conversation = conversations.get(existingId);
          let changed = false;
          if (contactName && contactName !== conversation.contactName) {
            conversation.contactName = String(contactName);
            changed = true;
          }
          if (contactPhone && contactPhone !== conversation.contactPhone) {
            conversation.contactPhone = String(contactPhone);
            changed = true;
          }
          if (userId && userId !== conversation.userId) {
            conversation.userId = String(userId);
            changed = true;
          }
          if (conversation.status === 'closed') {
            conversation.status = 'ai_active';
            conversation.assignedAgentName = null;
            changed = true;
          }
          if (changed) conversation.updatedAt = now;
          return clone(conversation);
        }
        const conversation = {
          id: newId(),
          tenantKey: String(tenantKey),
          channel: String(channel),
          externalUserId: String(externalUserId),
          contactName: contactName ? String(contactName) : null,
          contactPhone: contactPhone ? String(contactPhone) : null,
          userId: userId ? String(userId) : null,
          status: 'ai_active',
          assignedAgentName: null,
          language: null,
          lastMessageAt: now,
          lastInboundAt: null,
          messageCount: 0,
          unreadCount: 0,
          summary: null,
          tags: null,
          metadata: null,
          createdAt: now,
          updatedAt: now,
        };
        conversations.set(conversation.id, conversation);
        conversationByKey.set(key, conversation.id);
        messagesByConversation.set(conversation.id, []);
        return clone(conversation);
      },

      async getById(id) {
        return clone(conversations.get(id) || null);
      },

      // Not in the §5 list: exact lookup without creating (simulator history/reset).
      async findByExternal({ tenantKey, channel, externalUserId } = {}) {
        const id = conversationByKey.get(keyOf(tenantKey, channel, String(externalUserId)));
        return clone(id ? conversations.get(id) : null);
      },

      async findLatestForContact({ channel, externalUserId } = {}) {
        let best = null;
        for (const conversation of conversations.values()) {
          if (conversation.channel !== channel || conversation.externalUserId !== String(externalUserId)) continue;
          if (!best || conversation.lastMessageAt > best.lastMessageAt) best = conversation;
        }
        return clone(best);
      },

      async update(id, patch) {
        const conversation = conversations.get(id);
        if (!conversation) throw notFound('Conversation');
        const data = pickFields(patch, CONVERSATION_PATCH_SPEC);
        if (data.status === null) delete data.status;
        if (data.messageCount === null) delete data.messageCount;
        if (data.unreadCount === null) delete data.unreadCount;
        if (data.lastMessageAt === null) delete data.lastMessageAt;
        if (data.createdAt === null) delete data.createdAt;
        Object.assign(conversation, data, { updatedAt: new Date() });
        return clone(conversation);
      },

      async list({ tenantKey, status, channel, search, limit, offset } = {}) {
        const statusFilter = conversationStatusFilter(status);
        const channels = listFilter(channel);
        const q = normalizeSearch(search);
        const take = normalizeLimit(limit, 30, 200);
        const skip = normalizeOffset(offset);
        const filtered = [...conversations.values()].filter((conversation) => {
          if (tenantKey && conversation.tenantKey !== tenantKey) return false;
          if (statusFilter && statusFilter.in && !statusFilter.in.includes(conversation.status)) return false;
          if (statusFilter && statusFilter.notIn && statusFilter.notIn.includes(conversation.status)) return false;
          if (channels && !channels.includes(conversation.channel)) return false;
          return conversationMatchesSearch(conversation, q);
        });
        filtered.sort((a, b) => b.lastMessageAt - a.lastMessageAt || (a.id < b.id ? -1 : 1));
        const now = new Date();
        const items = filtered.slice(skip, skip + take).map((conversation) => {
          const list = messagesByConversation.get(conversation.id) || [];
          const last = list[list.length - 1] || null;
          const lead = leads.get(leadByConversation.get(conversation.id)) || null;
          let upcoming = null;
          for (const booking of bookings.values()) {
            if (booking.conversationId !== conversation.id || booking.status !== 'confirmed' || booking.startAt < now) continue;
            if (!upcoming || booking.startAt < upcoming.startAt) upcoming = booking;
          }
          return clone({
            ...conversation,
            lastMessagePreview: last ? previewText(last.text) : null,
            lastMessageSender: last ? last.sender : null,
            lead: leadBrief(lead),
            upcomingBooking: upcoming ? bookingBrief({ ...upcoming, advisor: advisorRef(upcoming.advisorId) }) : null,
          });
        });
        return { items, total: filtered.length };
      },
    },

    messages: {
      async create(input) {
        const data = pickFields(input, MESSAGE_CREATE_SPEC);
        validateMessageInput(data);
        const conversation = conversations.get(data.conversationId);
        if (!conversation) throw notFound('Conversation');
        const externalMessageId = data.externalMessageId || null;
        if (externalMessageId && messageByExternalId.has(externalMessageId)) {
          throw codeError('DUPLICATE_EXTERNAL_ID', 'A message with this externalMessageId already exists', { status: 409 });
        }
        const now = new Date();
        const createdAt = data.createdAt || nextMessageTime(conversation.lastMessageAt, now);
        const message = {
          id: newId(),
          conversationId: conversation.id,
          direction: data.direction,
          sender: data.sender,
          type: data.type || 'text',
          text: data.text ?? '',
          payload: data.payload ?? null,
          trace: data.trace ?? null,
          engine: data.engine ?? null,
          model: data.model ?? null,
          latencyMs: data.latencyMs ?? null,
          inputTokens: data.inputTokens ?? null,
          outputTokens: data.outputTokens ?? null,
          externalMessageId,
          deliveryStatus: data.deliveryStatus ?? null,
          createdAt,
        };
        messages.set(message.id, message);
        insertMessageSorted(messagesByConversation.get(conversation.id), message);
        if (externalMessageId) messageByExternalId.set(externalMessageId, message.id);
        conversation.lastMessageAt = createdAt;
        conversation.messageCount += 1;
        if (message.direction === 'inbound') {
          conversation.lastInboundAt = createdAt;
          conversation.unreadCount += 1;
        }
        conversation.updatedAt = now;
        return clone(message);
      },

      async existsByExternalId(externalMessageId) {
        return Boolean(externalMessageId) && messageByExternalId.has(String(externalMessageId));
      },

      async getById(id) {
        return clone(messages.get(id) || null);
      },

      async update(id, patch) {
        const message = messages.get(id);
        if (!message) throw notFound('Message');
        const data = pickFields(patch, MESSAGE_PATCH_SPEC);
        if (Object.prototype.hasOwnProperty.call(data, 'externalMessageId')) {
          const next = data.externalMessageId || null;
          if (next && next !== message.externalMessageId && messageByExternalId.has(next)) {
            throw codeError('DUPLICATE_EXTERNAL_ID', 'A message with this externalMessageId already exists', { status: 409 });
          }
          if (message.externalMessageId) messageByExternalId.delete(message.externalMessageId);
          if (next) messageByExternalId.set(next, message.id);
          data.externalMessageId = next;
        }
        Object.assign(message, data);
        return clone(message);
      },

      async updateDeliveryStatusByExternalId(externalMessageId, status) {
        const id = externalMessageId ? messageByExternalId.get(String(externalMessageId)) : null;
        if (!id) return;
        const message = messages.get(id);
        if (message && deliveryUpdateAllowed(message.deliveryStatus, status)) message.deliveryStatus = status;
      },

      async listByConversation(conversationId, { limit, after, before } = {}) {
        let list = messagesByConversation.get(conversationId) || [];
        const afterDate = toDateOrUndefined(after);
        const beforeDate = toDateOrUndefined(before);
        if (afterDate) list = list.filter((m) => m.createdAt > afterDate);
        if (beforeDate) list = list.filter((m) => m.createdAt < beforeDate);
        const take = normalizeLimit(limit, 50, 1000);
        if (list.length > take) list = list.slice(list.length - take);
        return list.map((m) => clone(m));
      },

      async listRecent({ tenantKey, since, limit } = {}) {
        const sinceDate = toDateOrUndefined(since) || new Date(0);
        const take = normalizeLimit(limit, 100, 1000);
        const rows = [];
        for (const message of messages.values()) {
          if (message.createdAt < sinceDate) continue;
          const conversation = conversations.get(message.conversationId);
          if (!conversation || (tenantKey && conversation.tenantKey !== tenantKey)) continue;
          rows.push({ message, conversation });
        }
        rows.sort((a, b) => b.message.createdAt - a.message.createdAt || (a.message.id < b.message.id ? -1 : 1));
        return rows.slice(0, take).map(({ message, conversation }) =>
          clone({
            ...message,
            conversation: {
              id: conversation.id,
              tenantKey: conversation.tenantKey,
              channel: conversation.channel,
              contactName: conversation.contactName,
            },
          }),
        );
      },
    },

    leads: {
      async getByConversation(conversationId) {
        return clone(leads.get(leadByConversation.get(conversationId)) || null);
      },

      async getById(id) {
        return clone(leads.get(id) || null);
      },

      async upsertForConversation(conversationId, fields = {}) {
        const conversation = conversations.get(conversationId);
        if (!conversation) throw notFound('Conversation');
        const data = pickFields(fields, LEAD_SPEC);
        if (data.intentStage === null) delete data.intentStage;
        if (data.score === null) delete data.score;
        const now = new Date();
        if (!data.lastActivityAt) data.lastActivityAt = now;
        const existingId = leadByConversation.get(conversationId);
        if (existingId) {
          const lead = leads.get(existingId);
          Object.assign(lead, data, { updatedAt: now });
          return clone(lead);
        }
        const createdAt = toDateOrUndefined(fields.createdAt) || now;
        const lead = {
          id: newId(),
          tenantKey: fields.tenantKey ? String(fields.tenantKey) : conversation.tenantKey,
          conversationId,
          name: null,
          phone: null,
          email: null,
          city: null,
          age: null,
          occupation: null,
          company: null,
          monthlyIncome: null,
          investmentAmount: null,
          investmentFrequency: null,
          investmentHorizonYears: null,
          goals: null,
          riskProfile: null,
          riskScore: null,
          interests: null,
          intentStage: 'new',
          score: 0,
          notes: null,
          source: null,
          ...data,
          createdAt,
          updatedAt: now,
        };
        leads.set(lead.id, lead);
        leadByConversation.set(conversationId, lead.id);
        return clone(lead);
      },

      async update(id, patch) {
        const lead = leads.get(id);
        if (!lead) throw notFound('Lead');
        const data = pickFields(patch, LEAD_SPEC);
        if (data.intentStage === null) delete data.intentStage;
        if (data.score === null) delete data.score;
        if (data.lastActivityAt === null) delete data.lastActivityAt;
        Object.assign(lead, data, { updatedAt: new Date() });
        return clone(lead);
      },

      async list({ tenantKey, stage, search, minScore, limit, offset, sort } = {}) {
        const stages = listFilter(stage);
        const q = normalizeSearch(search);
        const min = Number.isFinite(Number(minScore)) && minScore !== null && minScore !== '' ? Number(minScore) : null;
        const take = normalizeLimit(limit, 50, 200);
        const skip = normalizeOffset(offset);
        const base = [...leads.values()].filter((lead) => {
          if (tenantKey && lead.tenantKey !== tenantKey) return false;
          if (min !== null && lead.score < min) return false;
          return leadMatchesSearch(lead, q);
        });
        const stageCounts = emptyStageCounts();
        for (const lead of base) {
          if (Object.prototype.hasOwnProperty.call(stageCounts, lead.intentStage)) stageCounts[lead.intentStage] += 1;
          else stageCounts[lead.intentStage] = 1;
        }
        const filtered = stages ? base.filter((lead) => stages.includes(lead.intentStage)) : base;
        filtered.sort(leadSortComparator(sort));
        const items = filtered
          .slice(skip, skip + take)
          .map((lead) => clone({ ...lead, conversation: conversationBrief(conversations.get(lead.conversationId)) }));
        return { items, total: filtered.length, stageCounts };
      },
    },

    advisors: {
      async list({ tenantKey, activeOnly = true } = {}) {
        return [...advisors.values()]
          .filter((advisor) => (!tenantKey || advisor.tenantKey === tenantKey) && (!activeOnly || advisor.active))
          .sort((a, b) => a.createdAt - b.createdAt || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1))
          .map((advisor) => clone(advisor));
      },

      async getById(id) {
        return clone(advisors.get(id) || null);
      },

      async create(input = {}) {
        const data = pickFields(input, ADVISOR_SPEC);
        if (!input.tenantKey || !data.name) throw codeError('INVALID_INPUT', 'tenantKey and name are required', { status: 400 });
        const id = typeof input.id === 'string' && UUID_RE.test(input.id) ? input.id.toLowerCase() : newId();
        if (advisors.has(id)) throw codeError('DUPLICATE', 'Advisor already exists', { status: 409 });
        const now = new Date();
        const advisor = {
          id,
          tenantKey: String(input.tenantKey),
          name: data.name,
          title: data.title ?? null,
          email: data.email ?? null,
          phone: data.phone ?? null,
          languages: data.languages ?? null,
          specialties: data.specialties ?? null,
          workingHours: data.workingHours ?? null,
          slotMinutes: data.slotMinutes || 30,
          active: data.active ?? true,
          createdAt: toDateOrUndefined(input.createdAt) || now,
          updatedAt: now,
        };
        advisors.set(id, advisor);
        return clone(advisor);
      },

      async update(id, patch) {
        const advisor = advisors.get(id);
        if (!advisor) throw notFound('Advisor');
        const data = pickFields(patch, ADVISOR_SPEC);
        if (data.name === null) delete data.name;
        if (data.slotMinutes === null) delete data.slotMinutes;
        if (data.active === null) delete data.active;
        Object.assign(advisor, data, { updatedAt: new Date() });
        return clone(advisor);
      },
    },

    bookings: {
      async create(input = {}) {
        const data = pickFields(input, BOOKING_CREATE_SPEC);
        if (!data.tenantKey || !data.advisorId || !data.startAt || !data.endAt || !data.customerName) {
          throw codeError('INVALID_INPUT', 'tenantKey, advisorId, startAt, endAt and customerName are required', { status: 400 });
        }
        if (!(data.endAt > data.startAt)) throw codeError('INVALID_INPUT', 'endAt must be after startAt', { status: 400 });
        if (!advisors.has(data.advisorId)) throw codeError('ADVISOR_NOT_FOUND', 'Advisor not found', { status: 404 });
        if (data.conversationId && !conversations.has(data.conversationId)) throw notFound('Conversation');
        if (data.leadId && !leads.has(data.leadId)) throw notFound('Lead');
        const status = data.status || 'confirmed';
        if (status === 'confirmed') {
          for (const other of bookings.values()) {
            if (
              other.advisorId === data.advisorId &&
              other.status === 'confirmed' &&
              other.startAt < data.endAt &&
              other.endAt > data.startAt
            ) {
              throw slotTaken();
            }
          }
        }
        const now = new Date();
        const booking = {
          id: newId(),
          tenantKey: data.tenantKey,
          advisorId: data.advisorId,
          conversationId: data.conversationId ?? null,
          leadId: data.leadId ?? null,
          customerName: data.customerName,
          customerPhone: data.customerPhone ?? null,
          topic: data.topic ?? null,
          mode: data.mode || 'phone',
          startAt: data.startAt,
          endAt: data.endAt,
          status,
          meetingLink: data.meetingLink ?? null,
          notes: data.notes ?? null,
          reminderSentAt: data.reminderSentAt ?? null,
          source: data.source ?? null,
          createdAt: data.createdAt || now,
          updatedAt: now,
        };
        bookings.set(booking.id, booking);
        return outBooking(booking);
      },

      async getById(id) {
        return outBooking(bookings.get(id) || null);
      },

      async update(id, patch) {
        const booking = bookings.get(id);
        if (!booking) throw notFound('Booking');
        const data = pickFields(patch, BOOKING_PATCH_SPEC);
        for (const field of ['customerName', 'mode', 'status']) if (data[field] === null) delete data[field];
        Object.assign(booking, data, { updatedAt: new Date() });
        return outBooking(booking);
      },

      async list({ tenantKey, status, from, to, advisorId, conversationId, limit, offset } = {}) {
        const statuses = listFilter(status);
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        const take = normalizeLimit(limit, 100, 500);
        const skip = normalizeOffset(offset);
        const filtered = [...bookings.values()].filter((booking) => {
          if (tenantKey && booking.tenantKey !== tenantKey) return false;
          if (statuses && !statuses.includes(booking.status)) return false;
          if (advisorId && booking.advisorId !== advisorId) return false;
          if (conversationId && booking.conversationId !== conversationId) return false;
          if (fromDate && booking.startAt < fromDate) return false;
          if (toDate && booking.startAt > toDate) return false;
          return true;
        });
        filtered.sort((a, b) => a.startAt - b.startAt || (a.id < b.id ? -1 : 1));
        return { items: filtered.slice(skip, skip + take).map(outBooking), total: filtered.length };
      },

      async listConfirmedForAdvisor(advisorId, from, to) {
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        return [...bookings.values()]
          .filter(
            (booking) =>
              booking.advisorId === advisorId &&
              booking.status === 'confirmed' &&
              (!toDate || booking.startAt < toDate) &&
              (!fromDate || booking.endAt > fromDate),
          )
          .sort((a, b) => a.startAt - b.startAt)
          .map(outBooking);
      },

      async listDueForReminder({ from, to } = {}) {
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        return [...bookings.values()]
          .filter((booking) => booking.status === 'confirmed' && !booking.reminderSentAt && inRange(booking.startAt, fromDate, toDate))
          .sort((a, b) => a.startAt - b.startAt)
          .map(outBooking);
      },

      // Not in the §5 list: atomic "claim" used by the reminder worker (true = this caller won).
      async claimReminder(id, sentAt = new Date()) {
        const booking = bookings.get(id);
        if (!booking || booking.reminderSentAt) return false;
        booking.reminderSentAt = toDateOrUndefined(sentAt) || new Date();
        booking.updatedAt = new Date();
        return true;
      },
    },

    knowledge: {
      async list({ tenantKey, activeOnly = false } = {}) {
        return [...knowledge.values()]
          .filter((doc) => (!tenantKey || doc.tenantKey === tenantKey) && (!activeOnly || doc.active))
          .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
          .map((doc) => clone(doc));
      },

      async getById(id) {
        return clone(knowledge.get(id) || null);
      },

      async create(input = {}) {
        const data = pickFields(input, KNOWLEDGE_SPEC);
        if (!input.tenantKey || !data.title || !data.content) {
          throw codeError('INVALID_INPUT', 'tenantKey, title and content are required', { status: 400 });
        }
        const now = new Date();
        const doc = {
          id: newId(),
          tenantKey: String(input.tenantKey),
          title: data.title,
          category: data.category ?? null,
          content: data.content,
          tags: data.tags ?? null,
          active: data.active ?? true,
          createdAt: now,
          updatedAt: now,
        };
        knowledge.set(doc.id, doc);
        return clone(doc);
      },

      async update(id, patch) {
        const doc = knowledge.get(id);
        if (!doc) throw notFound('Knowledge doc');
        const data = pickFields(patch, KNOWLEDGE_SPEC);
        for (const field of ['title', 'content', 'active']) if (data[field] === null) delete data[field];
        Object.assign(doc, data, { updatedAt: new Date() });
        return clone(doc);
      },

      async remove(id) {
        if (!knowledge.delete(id)) throw notFound('Knowledge doc');
        return { ok: true };
      },
    },

    stats: {
      async window({ tenantKey, from, to } = {}) {
        const fromDate = toDateOrUndefined(from) || new Date(0);
        const toDate = toDateOrUndefined(to) || new Date();
        const tenantOk = (row) => !tenantKey || row.tenantKey === tenantKey;
        const conversationRows = [...conversations.values()].filter(
          (c) => tenantOk(c) && c.lastMessageAt >= fromDate && c.createdAt <= toDate,
        );
        const messageRows = [];
        for (const message of messages.values()) {
          if (!inRange(message.createdAt, fromDate, toDate)) continue;
          const conversation = conversations.get(message.conversationId);
          if (!conversation || !tenantOk(conversation)) continue;
          messageRows.push(statsMessage(message));
        }
        messageRows.sort((a, b) => a.createdAt - b.createdAt);
        const leadRows = [...leads.values()].filter(
          (l) =>
            tenantOk(l) &&
            (inRange(l.createdAt, fromDate, toDate) || inRange(l.lastActivityAt, fromDate, toDate) || inRange(l.updatedAt, fromDate, toDate)),
        );
        const bookingRows = [...bookings.values()].filter(
          (b) => tenantOk(b) && (inRange(b.createdAt, fromDate, toDate) || b.startAt >= fromDate),
        );
        return {
          conversations: conversationRows.map((c) => clone(c)),
          messages: messageRows.map((m) => clone(m)),
          leads: leadRows.map((l) => clone(l)),
          bookings: bookingRows.sort((a, b) => a.startAt - b.startAt).map(outBooking),
        };
      },
    },
  };

  return store;
}

module.exports = { createMemoryStore, shared };
