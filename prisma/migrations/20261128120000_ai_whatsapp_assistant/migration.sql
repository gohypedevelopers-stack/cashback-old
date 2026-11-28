-- CreateTable
CREATE TABLE "AiConversation" (
    "id" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "externalUserId" TEXT NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ai_active',
    "assignedAgentName" TEXT,
    "language" TEXT,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastInboundAt" TIMESTAMP(3),
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "tags" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'text',
    "text" TEXT NOT NULL,
    "payload" JSONB,
    "trace" JSONB,
    "engine" TEXT,
    "model" TEXT,
    "latencyMs" INTEGER,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "externalMessageId" TEXT,
    "deliveryStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiLead" (
    "id" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "name" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "city" TEXT,
    "age" INTEGER,
    "occupation" TEXT,
    "company" TEXT,
    "monthlyIncome" DECIMAL(14,2),
    "investmentAmount" DECIMAL(14,2),
    "investmentFrequency" TEXT,
    "investmentHorizonYears" INTEGER,
    "goals" JSONB,
    "riskProfile" TEXT,
    "riskScore" INTEGER,
    "interests" JSONB,
    "intentStage" TEXT NOT NULL DEFAULT 'new',
    "score" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "source" TEXT,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAdvisor" (
    "id" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "languages" JSONB,
    "specialties" JSONB,
    "workingHours" JSONB,
    "slotMinutes" INTEGER NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiAdvisor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiBooking" (
    "id" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "advisorId" TEXT NOT NULL,
    "conversationId" TEXT,
    "leadId" TEXT,
    "customerName" TEXT NOT NULL,
    "customerPhone" TEXT,
    "topic" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'phone',
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "meetingLink" TEXT,
    "notes" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeDoc" (
    "id" TEXT NOT NULL,
    "tenantKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "content" TEXT NOT NULL,
    "tags" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeDoc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiConversation_tenantKey_lastMessageAt_idx" ON "AiConversation"("tenantKey", "lastMessageAt");

-- CreateIndex
CREATE INDEX "AiConversation_channel_externalUserId_lastMessageAt_idx" ON "AiConversation"("channel", "externalUserId", "lastMessageAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiConversation_tenantKey_channel_externalUserId_key" ON "AiConversation"("tenantKey", "channel", "externalUserId");

-- CreateIndex
CREATE UNIQUE INDEX "AiMessage_externalMessageId_key" ON "AiMessage"("externalMessageId");

-- CreateIndex
CREATE INDEX "AiMessage_conversationId_createdAt_idx" ON "AiMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiMessage_createdAt_idx" ON "AiMessage"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiLead_conversationId_key" ON "AiLead"("conversationId");

-- CreateIndex
CREATE INDEX "AiLead_tenantKey_intentStage_score_idx" ON "AiLead"("tenantKey", "intentStage", "score");

-- CreateIndex
CREATE INDEX "AiLead_tenantKey_lastActivityAt_idx" ON "AiLead"("tenantKey", "lastActivityAt");

-- CreateIndex
CREATE INDEX "AiAdvisor_tenantKey_active_idx" ON "AiAdvisor"("tenantKey", "active");

-- CreateIndex
CREATE INDEX "AiBooking_tenantKey_startAt_idx" ON "AiBooking"("tenantKey", "startAt");

-- CreateIndex
CREATE INDEX "AiBooking_advisorId_startAt_idx" ON "AiBooking"("advisorId", "startAt");

-- CreateIndex
CREATE INDEX "AiBooking_status_startAt_idx" ON "AiBooking"("status", "startAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeDoc_tenantKey_active_idx" ON "AiKnowledgeDoc"("tenantKey", "active");

-- AddForeignKey
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiLead" ADD CONSTRAINT "AiLead_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiBooking" ADD CONSTRAINT "AiBooking_advisorId_fkey" FOREIGN KEY ("advisorId") REFERENCES "AiAdvisor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiBooking" ADD CONSTRAINT "AiBooking_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiBooking" ADD CONSTRAINT "AiBooking_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "AiLead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

