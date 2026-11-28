'use strict';

const runtime = require('./runtime');
const { createLogger } = require('../../config');
const { phoneVariants, withTimeout, toNumber, istDateString, truncate, startOfIstDay } = require('./helpers');
const { isUsableName } = require('../../services/leadService');

const log = createLogger('tool:account');
const name = 'get_my_rewards_account';

const definition = {
  name,
  description:
    "Looks up the Assured Rewards account linked to the WhatsApp number this chat comes from: wallet balance, total " +
    'cashback earned, the last 5 transactions and pending UPI payouts. Use it whenever the customer asks about their own ' +
    'cashback, wallet, balance or withdrawals. Identity comes only from the chat itself - never look up, or accept as ' +
    'identity, a phone number typed in the chat, and never ask for OTPs or passwords. In the web simulator it returns ' +
    'clearly labelled sample data (isSampleData: true): tell the customer it is demo data.',
  strict: true,
  input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
};

const CATEGORY_LABELS = {
  cashback_payout: 'Cashback',
  withdrawal: 'UPI payout',
  refund: 'Refund',
  admin_adjustment: 'Adjustment',
  recharge: 'Wallet top-up',
  qr_purchase: 'QR purchase',
  campaign_payment: 'Campaign payment',
  lock_funds: 'Funds locked',
  locked_spend: 'Locked spend',
  unlock_refund: 'Unlock refund',
  tech_fee_charge: 'Platform fee',
  voucher_fee_charge: 'Voucher fee',
};

const ACCOUNT_INCLUDE = {
  Wallet: {
    include: {
      Transactions: { orderBy: { createdAt: 'desc' }, take: 5 },
      Withdrawals: {
        where: { status: { in: ['pending', 'processing', 'on_hold'] } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      },
    },
  },
};

async function findUser(prisma, conversation) {
  if (conversation.userId) {
    const byId = await prisma.user.findUnique({ where: { id: conversation.userId }, include: ACCOUNT_INCLUDE });
    if (byId) return byId;
  }
  // Only a real phone number identifies the customer. A WhatsApp username contact can have a
  // business-scoped ID ("IN.1349…") as externalUserId — its digits must never be treated as a phone.
  const rawId = String(conversation.externalUserId || '').trim();
  const phone = conversation.contactPhone || (/^\+?\d{10,15}$/.test(rawId) ? rawId : '');
  const variants = phoneVariants(phone);
  if (!variants.length) return null;
  return prisma.user.findFirst({ where: { phoneNumber: { in: variants } }, include: ACCOUNT_INCLUDE });
}

function mapTransaction(t) {
  return {
    date: istDateString(t.createdAt),
    type: t.type,
    category: CATEGORY_LABELS[t.category] || t.category,
    amount: toNumber(t.amount) || 0,
    status: t.status,
    description: t.description ? truncate(t.description, 70) : null,
  };
}

function mapWithdrawal(w) {
  return {
    amount: toNumber(w.amount) || 0,
    status: w.status === 'on_hold' ? 'on hold (under review)' : w.status,
    requestedOn: istDateString(w.createdAt),
  };
}

function sampleAccount(ctx) {
  const now = ctx.now || runtime.now();
  const day = (offset) => istDateString(startOfIstDay(now, offset));
  const contact = ctx.conversation && ctx.conversation.contactName;
  return {
    found: true,
    isSampleData: true,
    note: 'SAMPLE DEMO DATA: the web simulator is not linked to a real account. Tell the customer this is demo data.',
    name: isUsableName(contact) ? contact : 'Demo customer',
    currency: 'INR',
    walletBalance: 1245.5,
    lockedBalance: 0,
    totalCashbackEarned: 3870,
    recentTransactions: [
      { date: day(0), type: 'credit', category: 'Cashback', amount: 50, status: 'success', description: 'Scan & earn: Premium Atta 5 kg' },
      { date: day(-1), type: 'debit', category: 'UPI payout', amount: 500, status: 'pending', description: 'UPI payout to ra****@upi' },
      { date: day(-2), type: 'credit', category: 'Cashback', amount: 120, status: 'success', description: 'Scan & earn: Mixer Grinder 750 W' },
      { date: day(-4), type: 'credit', category: 'Cashback', amount: 25, status: 'success', description: 'Scan & earn: Detergent 2 kg' },
      { date: day(-6), type: 'credit', category: 'Cashback', amount: 75, status: 'success', description: 'Scan & earn: LED Bulb pack' },
    ],
    pendingPayouts: [{ amount: 500, status: 'processing', requestedOn: day(-1) }],
  };
}

async function handler(input, ctx) {
  if (ctx.channel !== 'whatsapp') {
    const sample = sampleAccount(ctx);
    if (ctx.turnState) ctx.turnState.accountLookup = { found: true, isSampleData: true };
    return sample;
  }
  const prisma = runtime.getPrisma();
  if (!prisma || !prisma.user) {
    return { available: false, message: 'Account lookup is unavailable right now. Offer to connect the customer with the team.' };
  }
  try {
    const user = await withTimeout(findUser(prisma, ctx.conversation), 6000, 'account lookup');
    if (!user) {
      if (ctx.turnState) ctx.turnState.accountLookup = { found: false };
      return {
        found: false,
        message:
          'No Assured Rewards account is registered to the WhatsApp number of this chat. Ask the customer to message from ' +
          'their registered number or check the app; offer the team if they need more help.',
      };
    }
    const wallet = user.Wallet || null;
    let totalCashbackEarned = 0;
    if (wallet && prisma.transaction && typeof prisma.transaction.aggregate === 'function') {
      const agg = await withTimeout(
        prisma.transaction.aggregate({
          where: { walletId: wallet.id, type: 'credit', category: 'cashback_payout', status: 'success' },
          _sum: { amount: true },
        }),
        6000,
        'cashback total'
      );
      totalCashbackEarned = toNumber(agg && agg._sum && agg._sum.amount) || 0;
    }
    if (ctx.turnState) ctx.turnState.accountLookup = { found: true, isSampleData: false };
    if (!ctx.conversation.userId && user.id && ctx.turnState) ctx.turnState.linkedUserId = user.id;
    return {
      found: true,
      isSampleData: false,
      name: user.name || null,
      currency: (wallet && wallet.currency) || 'INR',
      walletBalance: wallet ? toNumber(wallet.balance) || 0 : 0,
      lockedBalance: wallet ? toNumber(wallet.lockedBalance) || 0 : 0,
      totalCashbackEarned,
      recentTransactions: wallet ? (wallet.Transactions || []).map(mapTransaction) : [],
      pendingPayouts: wallet ? (wallet.Withdrawals || []).map(mapWithdrawal) : [],
    };
  } catch (err) {
    log.warn(`account lookup failed: ${err && err.message ? err.message.split('\n')[0] : err}`);
    return { available: false, message: 'Account lookup is temporarily unavailable. Offer to connect the customer with the team.' };
  }
}

module.exports = { name, label: 'Rewards account lookup', definition, handler, sampleAccount };
