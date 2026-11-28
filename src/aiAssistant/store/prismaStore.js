'use strict';

/**
 * Prisma/PostgreSQL implementation of the AI assistant store (ARCHITECTURE.md §5).
 *
 * Mirrors memoryStore.js exactly. Rows leave this module as plain objects:
 * Decimal -> Number, Json columns as parsed values, relations renamed to camelCase
 * (`Advisor` -> `advisor`).
 */

const { Prisma } = require('@prisma/client');
const { shared } = require('./memoryStore');

const {
  CONVERSATION_PATCH_SPEC,
  MESSAGE_CREATE_SPEC,
  MESSAGE_PATCH_SPEC,
  LEAD_SPEC,
  ADVISOR_SPEC,
  BOOKING_CREATE_SPEC,
  BOOKING_PATCH_SPEC,
  KNOWLEDGE_SPEC,
  DELIVERY_ALLOWED_PREVIOUS,
  UUID_RE,
  codeError,
  notFound,
  slotTaken,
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
  statsMessage,
  validateMessageInput,
  nextMessageTime,
  emptyStageCounts,
} = shared;

const JSON_FIELDS = new Set(['tags', 'metadata', 'payload', 'trace', 'goals', 'interests', 'languages', 'specialties', 'workingHours']);

const isDecimal = (value) => value !== null && typeof value === 'object' && typeof value.toNumber === 'function' && !(value instanceof Date);

/** Prisma row -> plain object (Decimal -> number, relations dropped unless mapped by the caller). */
const plain = (row) => {
  if (!row) return null;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (isDecimal(value)) out[key] = value.toNumber();
    else out[key] = value;
  }
  return out;
};

/** Plain data -> Prisma write data (Json null must be DbNull). */
const toWrite = (data) => {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = value === null && JSON_FIELDS.has(key) ? Prisma.DbNull : value;
  }
  return out;
};

const ADVISOR_REF_SELECT = { select: { id: true, name: true, title: true } };

const mapConversation = (row) => {
  if (!row) return null;
  const { Messages, Lead, Bookings, ...rest } = row; // eslint-disable-line no-unused-vars
  return plain(rest);
};

const mapMessage = (row) => {
  if (!row) return null;
  const { Conversation, ...rest } = row; // eslint-disable-line no-unused-vars
  return plain(rest);
};

const mapLead = (row) => {
  if (!row) return null;
  const { Conversation, Bookings, ...rest } = row; // eslint-disable-line no-unused-vars
  return plain(rest);
};

const mapAdvisor = (row) => {
  if (!row) return null;
  const { Bookings, ...rest } = row; // eslint-disable-line no-unused-vars
  return plain(rest);
};

const mapBooking = (row) => {
  if (!row) return null;
  const { Advisor, Conversation, Lead, ...rest } = row; // eslint-disable-line no-unused-vars
  return {
    ...plain(rest),
    advisor: Advisor ? { id: Advisor.id, name: Advisor.name, title: Advisor.title ?? null } : null,
  };
};

const mapKnowledge = (row) => plain(row);

const isSerializationFailure = (error) =>
  Boolean(error) &&
  (error.code === 'P2034' ||
    /could not serialize access|40001|write conflict|deadlock/i.test(String(error.message || '')));

const translateError = (error, what) => {
  if (!error || typeof error !== 'object') return error;
  if (error.code === 'P2025') return notFound(what);
  if (error.code === 'P2002') {
    const target = Array.isArray(error.meta?.target) ? error.meta.target.join(',') : String(error.meta?.target || '');
    if (target.includes('externalMessageId')) {
      return codeError('DUPLICATE_EXTERNAL_ID', 'A message with this externalMessageId already exists', { status: 409, cause: error });
    }
    return codeError('DUPLICATE', `${what} already exists`, { status: 409, cause: error });
  }
  return error;
};

const insensitive = (value) => ({ contains: value, mode: 'insensitive' });

function createPrismaStore(options = {}) {
  // Lazy: requiring the shared client throws when DATABASE_URL is missing; the caller handles it.
  const prisma = options.prisma || require('../../config/prismaClient');
  let warnedRawPreview = false;

  const buildConversationWhere = ({ tenantKey, status, channel, search } = {}) => {
    const where = {};
    if (tenantKey) where.tenantKey = tenantKey;
    const statusFilter = conversationStatusFilter(status);
    if (statusFilter) where.status = statusFilter;
    const channels = listFilter(channel);
    if (channels) where.channel = { in: channels };
    const q = normalizeSearch(search);
    if (q) {
      where.OR = [
        { contactName: insensitive(q) },
        { contactPhone: insensitive(q) },
        { externalUserId: insensitive(q) },
        { Lead: { is: { name: insensitive(q) } } },
        { Lead: { is: { phone: insensitive(q) } } },
        { Lead: { is: { email: insensitive(q) } } },
        { Lead: { is: { company: insensitive(q) } } },
      ];
    }
    return where;
  };

  const buildLeadWhere = ({ tenantKey, search, minScore } = {}) => {
    const where = {};
    if (tenantKey) where.tenantKey = tenantKey;
    if (Number.isFinite(Number(minScore)) && minScore !== null && minScore !== '') where.score = { gte: Number(minScore) };
    const q = normalizeSearch(search);
    if (q) {
      where.OR = [
        { name: insensitive(q) },
        { phone: insensitive(q) },
        { email: insensitive(q) },
        { company: insensitive(q) },
        { city: insensitive(q) },
        { Conversation: { is: { contactName: insensitive(q) } } },
        { Conversation: { is: { contactPhone: insensitive(q) } } },
      ];
    }
    return where;
  };

  /** Last message per conversation in ONE query (DISTINCT ON uses the (conversationId, createdAt) index). */
  const lastMessagesFor = async (ids) => {
    const map = new Map();
    if (!ids.length) return map;
    try {
      const rows = await prisma.$queryRaw`
        SELECT DISTINCT ON ("conversationId") "conversationId", "sender", LEFT("text", 400) AS "text", "createdAt"
        FROM "AiMessage"
        WHERE "conversationId" IN (${Prisma.join(ids)})
        ORDER BY "conversationId", "createdAt" DESC, "id" DESC`;
      for (const row of rows) map.set(row.conversationId, row);
      return map;
    } catch (error) {
      if (!warnedRawPreview) {
        warnedRawPreview = true;
        console.warn('[AI Store] Last-message preview query failed; using per-conversation lookups:', error.message);
      }
      // Bounded by the page size (<= 200 conversations), each an indexed lookup.
      const rows = await Promise.all(
        ids.map((conversationId) =>
          prisma.aiMessage.findFirst({
            where: { conversationId },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: { conversationId: true, sender: true, text: true, createdAt: true },
          }),
        ),
      );
      for (const row of rows) if (row) map.set(row.conversationId, row);
      return map;
    }
  };

  const store = {
    kind: 'prisma',
    healthy: false,
    note: 'Not initialised yet.',
    _initPromise: null,

    /** Idempotent. Probes the AI tables; never throws (sets healthy/note instead). */
    async init() {
      if (!store._initPromise) {
        store._initPromise = (async () => {
          const timeoutMs = Number(options.probeTimeoutMs) || 8000;
          let timer;
          try {
            await Promise.race([
              prisma.aiConversation.count(),
              new Promise((_, reject) => {
                timer = setTimeout(() => reject(codeError('PROBE_TIMEOUT', `Database did not answer within ${timeoutMs} ms`)), timeoutMs);
                if (timer.unref) timer.unref();
              }),
            ]);
            store.healthy = true;
            store.note = 'PostgreSQL via Prisma (shared across all server processes).';
          } catch (error) {
            store.healthy = false;
            if (error && (error.code === 'P2021' || error.code === 'P2022')) {
              store.note =
                'AI tables are missing in the database. Apply prisma/migrations/20261128120000_ai_whatsapp_assistant (prisma migrate deploy).';
            } else {
              // Prisma messages start with a blank line; report the first line that says something.
              const reason =
                String((error && error.message) || error)
                  .split('\n')
                  .map((line) => line.trim())
                  .find(Boolean) || 'unknown error';
              store.note = `Database unreachable for the AI assistant: ${reason.slice(0, 200)}`;
            }
            store.initError = error;
          } finally {
            clearTimeout(timer);
          }
          return store;
        })();
      }
      return store._initPromise;
    },

    conversations: {
      async findOrCreate({ tenantKey, channel, externalUserId, contactName, contactPhone, userId } = {}) {
        if (!tenantKey || !channel || !externalUserId) {
          throw codeError('INVALID_INPUT', 'tenantKey, channel and externalUserId are required', { status: 400 });
        }
        const key = { tenantKey: String(tenantKey), channel: String(channel), externalUserId: String(externalUserId) };
        const where = { tenantKey_channel_externalUserId: key };
        const refresh = async (existing) => {
          const data = {};
          if (contactName && contactName !== existing.contactName) data.contactName = String(contactName);
          if (contactPhone && contactPhone !== existing.contactPhone) data.contactPhone = String(contactPhone);
          if (userId && userId !== existing.userId) data.userId = String(userId);
          if (existing.status === 'closed') {
            data.status = 'ai_active';
            data.assignedAgentName = null;
          }
          if (!Object.keys(data).length) return mapConversation(existing);
          return mapConversation(await prisma.aiConversation.update({ where: { id: existing.id }, data }));
        };
        const existing = await prisma.aiConversation.findUnique({ where });
        if (existing) return refresh(existing);
        try {
          const created = await prisma.aiConversation.create({
            data: {
              ...key,
              contactName: contactName ? String(contactName) : null,
              contactPhone: contactPhone ? String(contactPhone) : null,
              userId: userId ? String(userId) : null,
            },
          });
          return mapConversation(created);
        } catch (error) {
          if (error && error.code === 'P2002') {
            // Lost a creation race with another request/process: use the winner's row.
            const winner = await prisma.aiConversation.findUnique({ where });
            if (winner) return refresh(winner);
          }
          throw translateError(error, 'Conversation');
        }
      },

      async getById(id) {
        if (!id) return null;
        return mapConversation(await prisma.aiConversation.findUnique({ where: { id: String(id) } }));
      },

      async findByExternal({ tenantKey, channel, externalUserId } = {}) {
        if (!tenantKey || !channel || !externalUserId) return null;
        return mapConversation(
          await prisma.aiConversation.findUnique({
            where: {
              tenantKey_channel_externalUserId: {
                tenantKey: String(tenantKey),
                channel: String(channel),
                externalUserId: String(externalUserId),
              },
            },
          }),
        );
      },

      async findLatestForContact({ channel, externalUserId } = {}) {
        if (!channel || !externalUserId) return null;
        return mapConversation(
          await prisma.aiConversation.findFirst({
            where: { channel: String(channel), externalUserId: String(externalUserId) },
            orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }],
          }),
        );
      },

      async update(id, patch) {
        const data = pickFields(patch, CONVERSATION_PATCH_SPEC);
        for (const field of ['status', 'messageCount', 'unreadCount', 'lastMessageAt', 'createdAt']) {
          if (data[field] === null) delete data[field];
        }
        try {
          return mapConversation(await prisma.aiConversation.update({ where: { id: String(id) }, data: toWrite(data) }));
        } catch (error) {
          throw translateError(error, 'Conversation');
        }
      },

      async list({ tenantKey, status, channel, search, limit, offset } = {}) {
        const where = buildConversationWhere({ tenantKey, status, channel, search });
        const take = normalizeLimit(limit, 30, 200);
        const skip = normalizeOffset(offset);
        const now = new Date();
        const [total, rows] = await Promise.all([
          prisma.aiConversation.count({ where }),
          prisma.aiConversation.findMany({
            where,
            orderBy: [{ lastMessageAt: 'desc' }, { id: 'asc' }],
            skip,
            take,
            include: {
              Lead: true,
              Bookings: {
                where: { status: 'confirmed', startAt: { gte: now } },
                orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
                take: 1,
                include: { Advisor: ADVISOR_REF_SELECT },
              },
            },
          }),
        ]);
        const last = await lastMessagesFor(rows.map((row) => row.id));
        const items = rows.map((row) => {
          const lastMessage = last.get(row.id) || null;
          const upcoming = row.Bookings && row.Bookings[0] ? mapBooking(row.Bookings[0]) : null;
          return {
            ...mapConversation(row),
            lastMessagePreview: lastMessage ? previewText(lastMessage.text) : null,
            lastMessageSender: lastMessage ? lastMessage.sender : null,
            lead: leadBrief(mapLead(row.Lead)),
            upcomingBooking: bookingBrief(upcoming),
          };
        });
        return { items, total };
      },
    },

    messages: {
      async create(input) {
        const data = pickFields(input, MESSAGE_CREATE_SPEC);
        validateMessageInput(data);
        try {
          return await prisma.$transaction(async (tx) => {
            const conversation = await tx.aiConversation.findUnique({
              where: { id: data.conversationId },
              select: { id: true, lastMessageAt: true },
            });
            if (!conversation) throw notFound('Conversation');
            const now = new Date();
            const createdAt = data.createdAt || nextMessageTime(conversation.lastMessageAt, now);
            const message = await tx.aiMessage.create({
              data: toWrite({
                conversationId: data.conversationId,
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
                externalMessageId: data.externalMessageId || null,
                deliveryStatus: data.deliveryStatus ?? null,
                createdAt,
              }),
            });
            const inbound = data.direction === 'inbound';
            await tx.aiConversation.update({
              where: { id: data.conversationId },
              data: {
                lastMessageAt: createdAt,
                messageCount: { increment: 1 },
                ...(inbound ? { lastInboundAt: createdAt, unreadCount: { increment: 1 } } : {}),
              },
            });
            return mapMessage(message);
          });
        } catch (error) {
          throw translateError(error, 'Conversation');
        }
      },

      async existsByExternalId(externalMessageId) {
        if (!externalMessageId) return false;
        const row = await prisma.aiMessage.findUnique({
          where: { externalMessageId: String(externalMessageId) },
          select: { id: true },
        });
        return Boolean(row);
      },

      async getById(id) {
        if (!id) return null;
        return mapMessage(await prisma.aiMessage.findUnique({ where: { id: String(id) } }));
      },

      async update(id, patch) {
        const data = pickFields(patch, MESSAGE_PATCH_SPEC);
        if (Object.prototype.hasOwnProperty.call(data, 'externalMessageId')) data.externalMessageId = data.externalMessageId || null;
        try {
          return mapMessage(await prisma.aiMessage.update({ where: { id: String(id) }, data: toWrite(data) }));
        } catch (error) {
          throw translateError(error, 'Message');
        }
      },

      async updateDeliveryStatusByExternalId(externalMessageId, status) {
        const allowed = DELIVERY_ALLOWED_PREVIOUS[status];
        if (!externalMessageId || !allowed) return;
        const previous = allowed.filter((value) => value !== null);
        // Single atomic statement: never moves a status backwards.
        await prisma.aiMessage.updateMany({
          where: {
            externalMessageId: String(externalMessageId),
            OR: [{ deliveryStatus: null }, { deliveryStatus: { in: previous } }],
          },
          data: { deliveryStatus: status },
        });
      },

      async listByConversation(conversationId, { limit, after, before } = {}) {
        if (!conversationId) return [];
        const where = { conversationId: String(conversationId) };
        const afterDate = toDateOrUndefined(after);
        const beforeDate = toDateOrUndefined(before);
        if (afterDate || beforeDate) {
          where.createdAt = {};
          if (afterDate) where.createdAt.gt = afterDate;
          if (beforeDate) where.createdAt.lt = beforeDate;
        }
        const rows = await prisma.aiMessage.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: normalizeLimit(limit, 50, 1000),
        });
        return rows.reverse().map(mapMessage);
      },

      async listRecent({ tenantKey, since, limit } = {}) {
        const where = { createdAt: { gte: toDateOrUndefined(since) || new Date(0) } };
        if (tenantKey) where.Conversation = { is: { tenantKey } };
        const rows = await prisma.aiMessage.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: normalizeLimit(limit, 100, 1000),
          include: { Conversation: { select: { id: true, tenantKey: true, channel: true, contactName: true } } },
        });
        return rows.map((row) => ({
          ...mapMessage(row),
          conversation: row.Conversation
            ? {
                id: row.Conversation.id,
                tenantKey: row.Conversation.tenantKey,
                channel: row.Conversation.channel,
                contactName: row.Conversation.contactName,
              }
            : null,
        }));
      },
    },

    leads: {
      async getByConversation(conversationId) {
        if (!conversationId) return null;
        return mapLead(await prisma.aiLead.findUnique({ where: { conversationId: String(conversationId) } }));
      },

      async getById(id) {
        if (!id) return null;
        return mapLead(await prisma.aiLead.findUnique({ where: { id: String(id) } }));
      },

      async upsertForConversation(conversationId, fields = {}) {
        const data = pickFields(fields, LEAD_SPEC);
        if (data.intentStage === null) delete data.intentStage;
        if (data.score === null) delete data.score;
        if (!data.lastActivityAt) data.lastActivityAt = new Date();
        let tenantKey = fields.tenantKey ? String(fields.tenantKey) : null;
        const run = async () => {
          const existing = await prisma.aiLead.findUnique({ where: { conversationId: String(conversationId) }, select: { id: true } });
          if (existing) {
            return prisma.aiLead.update({ where: { id: existing.id }, data: toWrite(data) });
          }
          if (!tenantKey) {
            const conversation = await prisma.aiConversation.findUnique({
              where: { id: String(conversationId) },
              select: { tenantKey: true },
            });
            if (!conversation) throw notFound('Conversation');
            tenantKey = conversation.tenantKey;
          }
          const createdAt = toDateOrUndefined(fields.createdAt);
          return prisma.aiLead.create({
            data: toWrite({ ...data, tenantKey, conversationId: String(conversationId), ...(createdAt ? { createdAt } : {}) }),
          });
        };
        try {
          return mapLead(await run());
        } catch (error) {
          if (error && error.code === 'P2002') {
            // Concurrent first upsert for the same conversation: the row exists now, update it.
            try {
              return mapLead(await run());
            } catch (retryError) {
              throw translateError(retryError, 'Lead');
            }
          }
          if (error && error.code === 'P2003') throw notFound('Conversation');
          throw translateError(error, 'Lead');
        }
      },

      async update(id, patch) {
        const data = pickFields(patch, LEAD_SPEC);
        for (const field of ['intentStage', 'score', 'lastActivityAt']) if (data[field] === null) delete data[field];
        try {
          return mapLead(await prisma.aiLead.update({ where: { id: String(id) }, data: toWrite(data) }));
        } catch (error) {
          throw translateError(error, 'Lead');
        }
      },

      async list({ tenantKey, stage, search, minScore, limit, offset, sort } = {}) {
        const baseWhere = buildLeadWhere({ tenantKey, search, minScore });
        const stages = listFilter(stage);
        const where = stages ? { ...baseWhere, intentStage: { in: stages } } : baseWhere;
        const orderBy =
          sort === 'recent'
            ? [{ lastActivityAt: 'desc' }, { id: 'asc' }]
            : [{ score: 'desc' }, { lastActivityAt: 'desc' }, { id: 'asc' }];
        const [total, rows, groups] = await Promise.all([
          prisma.aiLead.count({ where }),
          prisma.aiLead.findMany({
            where,
            orderBy,
            skip: normalizeOffset(offset),
            take: normalizeLimit(limit, 50, 200),
            include: {
              Conversation: {
                select: {
                  id: true,
                  tenantKey: true,
                  channel: true,
                  externalUserId: true,
                  contactName: true,
                  contactPhone: true,
                  status: true,
                  lastMessageAt: true,
                  messageCount: true,
                  metadata: true,
                },
              },
            },
          }),
          prisma.aiLead.groupBy({ by: ['intentStage'], where: baseWhere, _count: { _all: true } }),
        ]);
        const stageCounts = emptyStageCounts();
        for (const group of groups) stageCounts[group.intentStage] = group._count._all;
        const items = rows.map((row) => ({ ...mapLead(row), conversation: conversationBrief(row.Conversation) }));
        return { items, total, stageCounts };
      },
    },

    advisors: {
      async list({ tenantKey, activeOnly = true } = {}) {
        const where = {};
        if (tenantKey) where.tenantKey = tenantKey;
        if (activeOnly) where.active = true;
        const rows = await prisma.aiAdvisor.findMany({ where, orderBy: [{ createdAt: 'asc' }, { name: 'asc' }, { id: 'asc' }] });
        return rows.map(mapAdvisor);
      },

      async getById(id) {
        if (!id) return null;
        return mapAdvisor(await prisma.aiAdvisor.findUnique({ where: { id: String(id) } }));
      },

      async create(input = {}) {
        const data = pickFields(input, ADVISOR_SPEC);
        if (!input.tenantKey || !data.name) throw codeError('INVALID_INPUT', 'tenantKey and name are required', { status: 400 });
        const id = typeof input.id === 'string' && UUID_RE.test(input.id) ? input.id.toLowerCase() : undefined;
        const createdAt = toDateOrUndefined(input.createdAt);
        if (data.slotMinutes === null) delete data.slotMinutes;
        if (data.active === null) delete data.active;
        try {
          return mapAdvisor(
            await prisma.aiAdvisor.create({
              data: toWrite({ ...data, tenantKey: String(input.tenantKey), ...(id ? { id } : {}), ...(createdAt ? { createdAt } : {}) }),
            }),
          );
        } catch (error) {
          throw translateError(error, 'Advisor');
        }
      },

      async update(id, patch) {
        const data = pickFields(patch, ADVISOR_SPEC);
        for (const field of ['name', 'slotMinutes', 'active']) if (data[field] === null) delete data[field];
        try {
          return mapAdvisor(await prisma.aiAdvisor.update({ where: { id: String(id) }, data: toWrite(data) }));
        } catch (error) {
          throw translateError(error, 'Advisor');
        }
      },
    },

    bookings: {
      async create(input = {}) {
        const data = pickFields(input, BOOKING_CREATE_SPEC);
        if (!data.tenantKey || !data.advisorId || !data.startAt || !data.endAt || !data.customerName) {
          throw codeError('INVALID_INPUT', 'tenantKey, advisorId, startAt, endAt and customerName are required', { status: 400 });
        }
        if (!(data.endAt > data.startAt)) throw codeError('INVALID_INPUT', 'endAt must be after startAt', { status: 400 });
        const status = data.status || 'confirmed';
        const row = toWrite({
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
          ...(data.createdAt ? { createdAt: data.createdAt } : {}),
        });
        const attempt = () =>
          prisma.$transaction(
            async (tx) => {
              const advisor = await tx.aiAdvisor.findUnique({ where: { id: data.advisorId }, select: { id: true } });
              if (!advisor) throw codeError('ADVISOR_NOT_FOUND', 'Advisor not found', { status: 404 });
              if (status === 'confirmed') {
                const clash = await tx.aiBooking.findFirst({
                  where: {
                    advisorId: data.advisorId,
                    status: 'confirmed',
                    startAt: { lt: data.endAt },
                    endAt: { gt: data.startAt },
                  },
                  select: { id: true },
                });
                if (clash) throw slotTaken();
              }
              return tx.aiBooking.create({ data: row, include: { Advisor: ADVISOR_REF_SELECT } });
            },
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
        try {
          let created;
          try {
            created = await attempt();
          } catch (error) {
            // A serialization failure can be a false positive from an unrelated concurrent booking:
            // retry once (the overlap re-check runs again); a real clash then reports SLOT_TAKEN.
            if (!isSerializationFailure(error)) throw error;
            created = await attempt();
          }
          return mapBooking(created);
        } catch (error) {
          if (error && (error.code === 'SLOT_TAKEN' || isSerializationFailure(error))) throw slotTaken();
          if (error && error.code === 'ADVISOR_NOT_FOUND') throw error;
          if (error && error.code === 'P2003') {
            const field = String(error.meta?.field_name || '');
            if (field.includes('advisor')) throw codeError('ADVISOR_NOT_FOUND', 'Advisor not found', { status: 404 });
            if (field.includes('lead')) throw notFound('Lead');
            throw notFound('Conversation');
          }
          throw translateError(error, 'Booking');
        }
      },

      async getById(id) {
        if (!id) return null;
        return mapBooking(await prisma.aiBooking.findUnique({ where: { id: String(id) }, include: { Advisor: ADVISOR_REF_SELECT } }));
      },

      async update(id, patch) {
        const data = pickFields(patch, BOOKING_PATCH_SPEC);
        for (const field of ['customerName', 'mode', 'status']) if (data[field] === null) delete data[field];
        try {
          return mapBooking(
            await prisma.aiBooking.update({ where: { id: String(id) }, data: toWrite(data), include: { Advisor: ADVISOR_REF_SELECT } }),
          );
        } catch (error) {
          throw translateError(error, 'Booking');
        }
      },

      async list({ tenantKey, status, from, to, advisorId, conversationId, limit, offset } = {}) {
        const where = {};
        if (tenantKey) where.tenantKey = tenantKey;
        const statuses = listFilter(status);
        if (statuses) where.status = { in: statuses };
        if (advisorId) where.advisorId = String(advisorId);
        if (conversationId) where.conversationId = String(conversationId);
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        if (fromDate || toDate) {
          where.startAt = {};
          if (fromDate) where.startAt.gte = fromDate;
          if (toDate) where.startAt.lte = toDate;
        }
        const [total, rows] = await Promise.all([
          prisma.aiBooking.count({ where }),
          prisma.aiBooking.findMany({
            where,
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
            skip: normalizeOffset(offset),
            take: normalizeLimit(limit, 100, 500),
            include: { Advisor: ADVISOR_REF_SELECT },
          }),
        ]);
        return { items: rows.map(mapBooking), total };
      },

      async listConfirmedForAdvisor(advisorId, from, to) {
        const where = { advisorId: String(advisorId), status: 'confirmed' };
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        if (toDate) where.startAt = { lt: toDate };
        if (fromDate) where.endAt = { gt: fromDate };
        const rows = await prisma.aiBooking.findMany({
          where,
          orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
          include: { Advisor: ADVISOR_REF_SELECT },
        });
        return rows.map(mapBooking);
      },

      async listDueForReminder({ from, to } = {}) {
        const where = { status: 'confirmed', reminderSentAt: null };
        const fromDate = toDateOrUndefined(from);
        const toDate = toDateOrUndefined(to);
        if (fromDate || toDate) {
          where.startAt = {};
          if (fromDate) where.startAt.gte = fromDate;
          if (toDate) where.startAt.lte = toDate;
        }
        const rows = await prisma.aiBooking.findMany({
          where,
          orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
          take: 200,
          include: { Advisor: ADVISOR_REF_SELECT },
        });
        return rows.map(mapBooking);
      },

      async claimReminder(id, sentAt = new Date()) {
        const result = await prisma.aiBooking.updateMany({
          where: { id: String(id), reminderSentAt: null },
          data: { reminderSentAt: toDateOrUndefined(sentAt) || new Date() },
        });
        return result.count === 1;
      },
    },

    knowledge: {
      async list({ tenantKey, activeOnly = false } = {}) {
        const where = {};
        if (tenantKey) where.tenantKey = tenantKey;
        if (activeOnly) where.active = true;
        const rows = await prisma.aiKnowledgeDoc.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] });
        return rows.map(mapKnowledge);
      },

      async getById(id) {
        if (!id || !UUID_RE.test(String(id))) return null;
        return mapKnowledge(await prisma.aiKnowledgeDoc.findUnique({ where: { id: String(id) } }));
      },

      async create(input = {}) {
        const data = pickFields(input, KNOWLEDGE_SPEC);
        if (!input.tenantKey || !data.title || !data.content) {
          throw codeError('INVALID_INPUT', 'tenantKey, title and content are required', { status: 400 });
        }
        if (data.active === null) delete data.active;
        return mapKnowledge(await prisma.aiKnowledgeDoc.create({ data: toWrite({ ...data, tenantKey: String(input.tenantKey) }) }));
      },

      async update(id, patch) {
        const data = pickFields(patch, KNOWLEDGE_SPEC);
        for (const field of ['title', 'content', 'active']) if (data[field] === null) delete data[field];
        try {
          return mapKnowledge(await prisma.aiKnowledgeDoc.update({ where: { id: String(id) }, data: toWrite(data) }));
        } catch (error) {
          throw translateError(error, 'Knowledge doc');
        }
      },

      async remove(id) {
        try {
          await prisma.aiKnowledgeDoc.delete({ where: { id: String(id) } });
          return { ok: true };
        } catch (error) {
          throw translateError(error, 'Knowledge doc');
        }
      },
    },

    stats: {
      async window({ tenantKey, from, to } = {}) {
        const fromDate = toDateOrUndefined(from) || new Date(0);
        const toDate = toDateOrUndefined(to) || new Date();
        const tenantWhere = tenantKey ? { tenantKey } : {};
        const range = { gte: fromDate, lte: toDate };
        const [conversations, messages, leads, bookings] = await Promise.all([
          prisma.aiConversation.findMany({
            where: { ...tenantWhere, lastMessageAt: { gte: fromDate }, createdAt: { lte: toDate } },
            orderBy: [{ lastMessageAt: 'desc' }],
          }),
          prisma.aiMessage.findMany({
            where: { createdAt: range, ...(tenantKey ? { Conversation: { is: { tenantKey } } } : {}) },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              id: true,
              conversationId: true,
              direction: true,
              sender: true,
              type: true,
              engine: true,
              latencyMs: true,
              inputTokens: true,
              outputTokens: true,
              createdAt: true,
              trace: true,
              payload: true,
            },
          }),
          prisma.aiLead.findMany({
            where: { ...tenantWhere, OR: [{ createdAt: range }, { lastActivityAt: range }, { updatedAt: range }] },
          }),
          prisma.aiBooking.findMany({
            where: { ...tenantWhere, OR: [{ createdAt: range }, { startAt: { gte: fromDate } }] },
            orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
            include: { Advisor: ADVISOR_REF_SELECT },
          }),
        ]);
        return {
          conversations: conversations.map(mapConversation),
          messages: messages.map((row) => statsMessage(plain(row))),
          leads: leads.map(mapLead),
          bookings: bookings.map(mapBooking),
        };
      },
    },
  };

  return store;
}

module.exports = { createPrismaStore };
