const express = require('express');
const router = express.Router();

// Used for webhook verification by Meta
router.get('/', (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const verifyToken = String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();

  if (mode === "subscribe" && token === verifyToken) {
    console.log("[WhatsApp Webhook] Verified successfully.");
    res.status(200).send(challenge);
  } else {
    res.status(403).json({ message: "Verification failed." });
  }
});

// Hands the payload to the AI WhatsApp Concierge after Meta has its 200 OK.
// The handler verifies the signature, ignores everything unless AI_WHATSAPP_AUTOREPLY=true,
// and never throws; this wrapper only guards against the module failing to load.
const forwardToAiAssistant = (req) => {
  const body = req.body;
  const meta = {
    rawBody: req.rawBody,
    signature: req.get('x-hub-signature-256') || '',
  };
  setImmediate(() => {
    let handleWhatsAppWebhook;
    try {
      ({ handleWhatsAppWebhook } = require('../aiAssistant'));
    } catch (error) {
      console.error('[WhatsApp Webhook] AI assistant unavailable:', error.message);
      return;
    }
    Promise.resolve()
      .then(() => handleWhatsAppWebhook(body, meta))
      .catch((error) => console.error('[WhatsApp Webhook] AI assistant handler failed:', error));
  });
};

// Receives real-time message statuses and inbound customer messages
router.post('/', (req, res) => {
  const value = req.body?.entry?.[0]?.changes?.[0]?.value;
  
  if (value?.statuses?.[0]) {
    const status = value.statuses[0];
    const recipient = String(status.recipient_id || "");
    const recipientMask = recipient ? "***" + recipient.slice(-4) : "unknown";
    const details = {
      status: status.status,
      recipient: recipientMask,
      messageId: status.id,
      errors: status.errors?.map((error) => ({
        code: error.code,
        title: error.title,
        details: error.details
      }))
    };

    if (status.status === "failed") {
      console.error("[WhatsApp Webhook] Delivery failed", details);
    } else {
      console.info("[WhatsApp Webhook] Delivery status", details);
    }
  }
  
  res.sendStatus(200);
  forwardToAiAssistant(req);
});

module.exports = router;
