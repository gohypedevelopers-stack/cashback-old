'use strict';

/**
 * AI WhatsApp Concierge — module entry (ARCHITECTURE.md §9).
 *
 * Loading this module has no side effects (no DB access, no timers). Engine modules are required
 * lazily by the routes/handlers, so the API keeps booting even while they are being changed.
 */

const aiAssistantRouter = require('./routes');
const { handleWhatsAppWebhook, verifyWhatsAppSignature } = require('./channels/whatsappHandler');
const { getSystemStatus } = require('./services/analyticsService');

let workersStarted = false;

/** Starts background work: store init (+ memory demo seed), default advisors, reminder worker. Never throws. */
const startAiAssistantWorkers = () => {
  if (workersStarted) return;
  workersStarted = true;
  try {
    const { startReminderWorker } = require('./workers/reminderWorker');
    startReminderWorker();
  } catch (error) {
    console.error('[AI Assistant] Reminder worker failed to start:', error);
  }
  Promise.resolve()
    .then(async () => {
      const { getStore } = require('./store');
      const store = await getStore();
      console.log(`[AI Assistant] Store ready: ${store.kind}${store.healthy ? '' : ' (UNHEALTHY)'} — ${store.note}`);
      if (!store.healthy) return;
      const { ensureDefaultAdvisors } = require('./services/bookingService');
      const { listTenants } = require('./tenants');
      for (const tenant of listTenants()) {
        try {
          await ensureDefaultAdvisors(tenant.key, { store });
        } catch (error) {
          console.warn(`[AI Assistant] Could not seed default advisors for ${tenant.key}:`, error.message);
        }
      }
    })
    .catch((error) => console.error('[AI Assistant] Startup tasks failed:', error));
};

/** async () -> System status (§11 /console/system). */
const getAiAssistantStatus = () => getSystemStatus();

module.exports = {
  aiAssistantRouter,
  handleWhatsAppWebhook,
  verifyWhatsAppSignature,
  startAiAssistantWorkers,
  getAiAssistantStatus,
};
