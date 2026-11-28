require('dotenv').config({ override: true });
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
// const { connectDB } = require('./config/database'); // Removed
// const { sequelize } = require('./models'); // Removed
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const vendorRoutes = require('./routes/vendorRoutes');
const publicRoutes = require('./routes/publicRoutes');
const userRoutes = require('./routes/userRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const uploadRoutes = require('./routes/uploadRoutes');
const walletRoutes = require('./routes/walletRoutes');
const claimRoutes = require('./routes/claimRoutes');
const iciciRoutes = require('./routes/iciciRoutes');
const healthRoutes = require('./routes/healthRoutes');
const whatsappWebhookRoutes = require('./routes/whatsappWebhookRoutes');
const rblWebhookRoutes = require('./routes/rblWebhookRoutes');
const path = require('path');

const { startBulkExportWorker } = require('./services/bulkQrExportService');
const { startRblPayoutWorker } = require('./services/rblPayoutService');

// AI WhatsApp Concierge (docs/ai-whatsapp-assistant/ARCHITECTURE.md). Loaded defensively:
// if the module fails to load, the rest of the API keeps running without the AI routes.
let aiAssistant = null;
try {
    aiAssistant = require('./aiAssistant');
} catch (error) {
    console.error('[AI Assistant] Module failed to load; AI routes are disabled:', error);
}

const app = express();

const normalizeOrigin = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return null;

    const candidate = raw.replace(/\/+$/, '');

    if (candidate === '*') {
        return '*';
    }

    try {
        const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`);
        return `${url.protocol}//${url.host}`;
    } catch {
        return null;
    }
};

const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:5173',
    'https://bulkcoupon.vercel.app',
    'https://bulkcoupon.assuredrewards.in',
    ...String(process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map(normalizeOrigin)
        .filter(Boolean),
];

const allowedOriginSet = new Set(allowedOrigins.map(normalizeOrigin).filter(Boolean));

const corsOptions = {
    origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps or curl)
        if (!origin) return callback(null, true);

        const normalizedOrigin = normalizeOrigin(origin);

        if (
            allowedOriginSet.has('*') ||
            (normalizedOrigin && allowedOriginSet.has(normalizedOrigin))
        ) {
            callback(null, true);
        } else {
            const error = new Error('Not allowed by CORS');
            error.status = 403; // Forbidden
            callback(error);
        }
    },
    credentials: true,
    maxAge: 86400,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-AI-Console-Key'],
    exposedHeaders: ['Content-Disposition']
};

// Middleware
app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" } // Allow accessing images from other domains/frontend
}));
app.use(cors(corsOptions));
app.use(express.json({
    // Keep the exact bytes of WhatsApp webhook calls so their X-Hub-Signature-256 can be verified.
    verify: (req, res, buf) => {
        if (req.originalUrl && req.originalUrl.startsWith('/api/webhooks/whatsapp')) {
            req.rawBody = Buffer.from(buf);
        }
    },
}));
app.use(express.urlencoded({ extended: true }));

// Serve Uploads Static Folder
// Static folder for public assets ONLY (if any). Sensitive uploads are now served via /api/upload/:filename
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/user', userRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/upload', uploadRoutes); // New Route
app.use('/api/wallet', walletRoutes); // Wallet & Payout Routes
app.use('/api/claim', claimRoutes); // Claim QR routes
app.use('/api/icici', iciciRoutes); // ICICI Payment Callback
app.use('/api/health', healthRoutes); // Health Check Endpoint
app.use('/api/webhooks/whatsapp', whatsappWebhookRoutes); // WhatsApp Webhook Endpoint
app.use('/api/webhooks/rbl', rblWebhookRoutes); // RBL UPI payout alerts
if (aiAssistant) {
    app.use('/api/ai-assistant', aiAssistant.aiAssistantRouter); // AI WhatsApp Concierge (simulator + advisor console)
}


// Error Handling Middleware
app.use((err, req, res, next) => {
    console.error('GLOBAL ERROR:', err);
    res.status(err.status || 500).json({
        message: err.message || 'Internal Server Error',
        error: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
});

app.get('/', (req, res) => {
    res.send('Coupon Cashback API is running...');
});

// Database Connection (Prisma connects lazily, but we can test connection)
const prisma = require('./config/prismaClient');

const startAiAssistant = () => {
    if (!aiAssistant || typeof aiAssistant.startAiAssistantWorkers !== 'function') return;
    try {
        aiAssistant.startAiAssistantWorkers();
    } catch (error) {
        console.error('[AI Assistant] Failed to start workers:', error);
    }
};

const startServer = async () => {
    try {
        try {
            await prisma.$connect();
            console.log('Database Connected Successfully');
        } catch (dbError) {
            // Offline demo mode: AI_STORE=memory + AI_DEMO_ALLOW_NO_DB=true lets the AI assistant
            // (simulator + console) run on a laptop with no database. Everything else still needs the DB.
            const offlineDemo =
                String(process.env.AI_STORE || '').trim().toLowerCase() === 'memory' &&
                String(process.env.AI_DEMO_ALLOW_NO_DB || '').trim().toLowerCase() === 'true';
            if (!offlineDemo) throw dbError;
            console.warn('[AI Assistant] Database unavailable — starting in offline demo mode (AI routes only).', dbError.message);
            startAiAssistant();
            const PORT = process.env.PORT || 5000;
            app.listen(PORT, () => {
                console.log(`Server running on port ${PORT} (offline AI demo mode)`);
            });
            return;
        }
        startBulkExportWorker();
        startRblPayoutWorker();
        startAiAssistant();

        const PORT = process.env.PORT || 5000;
        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });
    } catch (error) {
        console.error('Failed to start server:', error);
        process.exit(1);
    }
};

startServer();

 
