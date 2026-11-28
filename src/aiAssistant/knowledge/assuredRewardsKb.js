"use strict";

/**
 * Assured Rewards built-in knowledge base for the AI WhatsApp concierge ("Ria").
 * Doc shape: docs/ai-whatsapp-assistant/ARCHITECTURE.md §6.3.
 *
 * Every fact below comes from this codebase: frontend views/components (src/...),
 * backend controllers/services/schema (cashback backend/cashback/...), and
 * ASSURED_REWARDS_WORKING_FLOW.md. Where the code and marketing copy disagree,
 * the implemented backend behaviour wins. `source` paths are relative to the
 * repository root (cashback/). Content is plain text so it can be quoted on WhatsApp.
 */

const AS_OF = "2026-11";
const text = (...parts) => parts.join("\n");

module.exports = [
  // ---------------------------------------------------------------------------
  // Getting Started
  // ---------------------------------------------------------------------------
  {
    id: "ar-what-is-assured-rewards",
    title: "What is Assured Rewards and how does it work?",
    category: "Getting Started",
    tags: ["assured rewards", "what is assured rewards", "kya hai", "how it works", "kaise kaam karta hai", "qr cashback", "scan and earn", "cashback wallet", "no app download", "loyalty program"],
    content: text(
      "Assured Rewards is a QR-based cashback and customer loyalty platform in India.",
      "• Partner brands put a unique Assured Rewards QR code on their products (some stores also display one at the counter).",
      "• After you buy, you scan the QR, sign in and claim. The cashback is credited to your Assured Rewards wallet.",
      "• Every scan is checked against the Assured Rewards database, which also helps you confirm the product is genuine.",
      "• You can withdraw your wallet balance to your bank account through UPI, or use it in the Rewards Store.",
      "It's a web-based platform, so there's no app to download: you just need a smartphone with internet. Brands use Assured Rewards to run QR cashback campaigns that reward buyers and bring them back.",
      "Learn more: https://assuredrewards.in/about-us"
    ),
    source: "src/components/HomeSeoContent.jsx; src/views/AboutUs.jsx; src/views/HelpSupport.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-create-account",
    title: "How do I create an Assured Rewards account?",
    category: "Getting Started",
    tags: ["sign up", "register", "account kaise banaye", "naya account", "new user", "create account", "whatsapp number", "otp", "signup", "complete profile"],
    content: text(
      "Creating an account takes about a minute:",
      "1. Open https://assuredrewards.in/signup or https://assuredrewards.in/signin (you're also asked to sign in when you claim a QR).",
      "2. Enter your 10-digit WhatsApp number (+91) and tap Continue. Prefer email? Tap 'Use Email Verification'. You can also tap 'Continue with Google'.",
      "3. Type the 6-digit code you receive on WhatsApp (or email) and tap 'Verify & Connect Wallet'.",
      "4. On 'Complete Profile', enter your full name (email is optional if you used your phone; a WhatsApp number is required if you used email) and tap 'Save & Continue'.",
      "Your account is created only after the code is verified, and your wallet is then ready to receive cashback. You must be at least 18 to use Assured Rewards, and by continuing you agree to the Terms: https://assuredrewards.in/terms"
    ),
    source: "src/components/wallet/WalletAuth.jsx; cashback backend/cashback/src/controllers/authController.js; src/views/TermsConditions.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-partner-brands-offers",
    title: "Which brands and products give cashback?",
    category: "Getting Started",
    tags: ["brands", "offers", "kaunse brand", "partner brands", "cashback offer", "kitna cashback", "products", "up to inr", "brand list"],
    content: text(
      "Cashback is available on products from Assured Rewards partner brands that carry an Assured Rewards QR code.",
      "• Browse partner brands at https://assuredrewards.in/brands. A brand's page lists its products, the running campaign and the offer, shown as 'Up to INR X' (or a range like 'Up to INR 10 - 50' when a campaign has several cashback values).",
      "• The exact amount for your pack is shown when you open its QR: the reward page shows the brand, campaign, end date and 'Cashback Value' before you claim.",
      "• Each brand sets its own cashback per QR, so amounts differ by product and campaign.",
      "Only campaigns that are active and within their start and end dates pay cashback."
    ),
    source: "cashback backend/cashback/src/controllers/publicController.js; src/views/Brands.jsx; src/views/RedeemQr.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Scan & Earn
  // ---------------------------------------------------------------------------
  {
    id: "ar-scan-and-earn-steps",
    title: "How do I scan a QR code and earn cashback? (step by step)",
    category: "Scan & Earn",
    tags: ["qr scan", "scan kaise kare", "cashback kaise milega", "scan and earn", "claim cashback", "how to scan", "steps", "qr code", "scratch and scan"],
    content: text(
      "Scan & earn in a few steps:",
      "1. Find the Assured Rewards QR on the partner product. If it's under a scratch panel, gently scratch it off first.",
      "2. Scan it with your phone camera. It opens the Assured Rewards reward page showing the brand, campaign, end date and cashback value ('You've found a reward!').",
      "3. Tap 'Claim Cashback Now'.",
      "4. Sign in with your WhatsApp number and OTP if asked; you're brought back to the same QR afterwards.",
      "5. Allow location access when the browser asks. It's required to claim.",
      "6. You'll see a success message with the amount, and the cashback is credited to your Assured Rewards wallet.",
      "Alternative: open https://assuredrewards.in/scan, allow camera access and point it at the QR. After sign-in the claim runs automatically and shows 'Success! ₹X credited to your wallet'.",
      "Each QR can be claimed only once."
    ),
    source: "src/views/RedeemQr.jsx; src/views/CameraScan.jsx; src/views/QRScanPage.jsx; src/components/HowItWorks.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-camera-location-permissions",
    title: "The scanner won't open, or it says location is required. How do I fix it?",
    category: "Scan & Earn",
    tags: ["camera permission", "location permission", "scan nahi ho raha", "location kyu chahiye", "scanner not working", "enable location", "gps", "camera error", "permission denied"],
    content: text(
      "Camera (in-site scanner at https://assuredrewards.in/scan):",
      "• 'Camera Error' or 'Could not access camera': allow camera permission for assuredrewards.in in your browser, then tap 'Retry Camera'.",
      "• Hold steady and align the QR inside the frame, in good light. Or simply scan the QR with your phone's normal camera app; it opens the reward page directly.",
      "Location (needed to claim):",
      "• 'Location access is required for redemption. Please enable location and try again.' or 'Please enable location access to claim your cashback.' means location was off or blocked.",
      "• Turn on your phone's location/GPS, allow location for assuredrewards.in (if you blocked it earlier, change it in the browser's site settings and reload), then tap 'Claim Cashback Now' again.",
      "Why location: it's recorded with each redemption for security and fraud prevention, and brands see where their QRs were redeemed (map and city/state) in their dashboard. Details: https://assuredrewards.in/privacy-policy"
    ),
    source: "src/views/CameraScan.jsx; cashback backend/cashback/src/controllers/redemptionController.js; src/views/RedeemQr.jsx; src/views/PrivacyPolicy.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-qr-authenticity",
    title: "How do I know my product is genuine? (QR verification)",
    category: "Scan & Earn",
    tags: ["genuine product", "asli ya nakli", "fake product", "verify product", "authentic", "anti counterfeit", "verification", "original", "nakli"],
    content: text(
      "Each Assured Rewards QR carries a unique code. When you scan it, the code is matched against the Assured Rewards database (the anti-counterfeit check):",
      "• Valid and unused: the page says 'You've found a reward!' and 'Scan verified successfully', and shows the brand, campaign, end date and cashback value. You can then claim the cashback.",
      "• 'Invalid QR Code': the code isn't in the Assured Rewards system.",
      "• 'Already Redeemed: This reward has already been claimed': the code was used before.",
      "If a product you just bought shows an invalid or already-used code, or anything looks suspicious, report it at https://assuredrewards.in/product-report so the brand can take action.",
      "How it works: https://assuredrewards.in/how-verify-works"
    ),
    source: "src/views/HowVerifyWorks.jsx; src/views/RedeemQr.jsx; cashback backend/cashback/src/controllers/redemptionController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-when-cashback-credited",
    title: "Cashback kab aayega? When is my cashback credited?",
    category: "Scan & Earn",
    tags: ["cashback kab aayega", "when credited", "kitne time me", "instant cashback", "paisa kab milega", "wallet credit", "cashback time", "credited"],
    content: text(
      "Cashback is credited the moment your claim succeeds. There's no waiting period.",
      "• You'll see 'Cashback of INR X sent to Wallet Balance' or, in the in-site scanner, 'Success! ₹X credited to your wallet' with your updated wallet balance.",
      "• It appears in your wallet as 'Cashback for Campaign: <campaign name>'. Check https://assuredrewards.in/wallet or https://assuredrewards.in/history.",
      "• If your account has a primary UPI ID saved, the result names your UPI instead of 'Wallet Balance': the cashback is recorded as an instant payout to that UPI.",
      "• Moving wallet money to your bank is a separate step: Wallet > Transfer to Bank (UPI).",
      "No success message? Then the claim didn't go through; check the message shown (for example already redeemed, campaign ended or location required). Per the Terms, rewards stay subject to validation and can be reversed for fraud, duplicates or misuse."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; src/views/QRResultPage.jsx; src/views/RedeemQr.jsx; src/views/TermsConditions.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-qr-already-redeemed",
    title: "Why does my QR say 'QR Code already redeemed'?",
    category: "Scan & Earn",
    tags: ["already redeemed", "pehle se use", "qr used", "already claimed", "scan again", "dobara scan", "qr scan error", "used qr"],
    content: text(
      "Each Assured Rewards QR can be claimed only once. 'QR Code already redeemed' (shown on the reward page as 'Already Redeemed: This reward has already been claimed') means an account has already claimed this code, yours or someone else's.",
      "Check first:",
      "• Did you or someone in your family already claim it? Your successful claims are listed at https://assuredrewards.in/history under 'Scan & Redemption History'.",
      "• After the first successful claim, scanning the same QR again, even from the same account, always shows 'already redeemed'.",
      "If you never claimed it and the pack is new, the code may have been used before you bought it. Report it at https://assuredrewards.in/product-report, or contact support with the brand, product, store name and scan time: WhatsApp https://wa.me/918368926325, email support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; src/views/RedeemQr.jsx; src/views/History.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-qr-invalid-not-valid",
    title: "Why does my QR say 'Invalid QR Code', 'QR Code not active' or 'QR Code is not valid'?",
    category: "Scan & Earn",
    tags: ["invalid qr", "qr not active", "not valid", "insufficient vendor balance", "budget exhausted", "qr galat", "qr kaam nahi kar raha", "scan error"],
    content: text(
      "What each message means:",
      "• 'Invalid QR Code': the code isn't in the Assured Rewards system (not an Assured Rewards QR, a misread scan, or a code the brand has removed).",
      "• 'QR Code not active': the code exists but isn't open for redemption, for example it hasn't been activated, or it was voided, blocked or expired.",
      "• 'QR Code is not valid': no cashback amount is set on the code.",
      "• 'QR Code is not valid (Insufficient Vendor Balance)': on a pay-as-you-go campaign, the brand's wallet can't cover the cashback right now.",
      "• 'Locked budget exhausted for this campaign' or 'Campaign budget is not active': the budget reserved for that batch of QRs is used up or closed.",
      "In all these cases no cashback is credited and the code is not marked as used. Budget or balance issues may clear later, so you can retry the same QR. Rescan carefully (fully scratched, good light). If a genuine product keeps failing, contact support with a photo of the QR (and the QR ID printed under it, if any), brand and product: support@assuredrewards.in or WhatsApp https://wa.me/918368926325."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; cashback backend/cashback/prisma/schema.prisma; cashback backend/cashback/src/controllers/vendorController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-campaign-expired",
    title: "What does 'Campaign expired or not started' or 'Campaign is ended' mean?",
    category: "Scan & Earn",
    tags: ["campaign expired", "campaign ended", "offer khatam", "expired qr", "not started", "better luck next time", "end date", "validity"],
    content: text(
      "A QR pays cashback only while its brand's campaign is running. You'll see 'Campaign expired or not started' (on the reward page: 'Campaign is ended. Better luck next time') when:",
      "• the campaign's end date has passed, or its start date hasn't come yet;",
      "• the brand has paused the campaign; or",
      "• the campaign has ended, been cancelled or is otherwise not active.",
      "Campaign dates are set by each brand. When a QR is valid, the reward page shows the campaign's End Date, so claim before it.",
      "A paused campaign can start working again once the brand resumes it. If you're sure the campaign was running when you scanned, contact support with the brand, product, store name and scan time: WhatsApp https://wa.me/918368926325 or support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; src/views/RedeemQr.jsx; cashback backend/cashback/src/controllers/vendorController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-cashback-not-received",
    title: "Paise nahi aaye: I scanned but didn't get my cashback",
    category: "Scan & Earn",
    tags: ["paise nahi aaye", "cashback nahi mila", "cashback not received", "missing cashback", "scan failed", "complaint", "cashback missing", "help"],
    content: text(
      "Please check:",
      "1. Did you see a success message ('Cashback of INR X sent to ...' or 'Success! ₹X credited to your wallet')? If you saw an error instead (already redeemed, invalid, campaign ended, location required), no cashback was credited.",
      "2. Were your internet and location on during the claim?",
      "3. Was the campaign still running? The reward page shows its end date.",
      "4. Look for a 'Cashback for Campaign: ...' credit at https://assuredrewards.in/wallet/transactions or https://assuredrewards.in/history.",
      "5. If the message named your UPI ID instead of 'Wallet Balance', the cashback was recorded as an instant payout to that UPI rather than kept in the wallet.",
      "Still missing? Contact support with your registered mobile number, scan date and time, store name, brand/product and a screenshot: WhatsApp https://wa.me/918368926325, email support@assuredrewards.in, phone +91 83689 26325. The Help Center says most such cases are resolved within 24 hours."
    ),
    source: "src/views/HelpSupport.jsx; src/views/QRResultPage.jsx; cashback backend/cashback/src/controllers/redemptionController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-report-fake-product",
    title: "How do I report a fake or suspicious product?",
    category: "Scan & Earn",
    tags: ["fake product", "nakli product", "duplicate", "report product", "counterfeit", "shikayat", "product report", "complaint"],
    content: text(
      "Found a suspicious or unauthorised item, or a QR that looks tampered with or already used on a new pack? Report it so the brand can take action:",
      "1. Sign in and open https://assuredrewards.in/product-report (starting from a brand page pre-fills the brand and product).",
      "2. Enter a short issue summary and describe the problem: where you bought it, what the QR showed and when you scanned.",
      "3. Tap 'Submit Report'. You'll see 'Product report submitted. Admin team has been notified.'",
      "Your reports stay listed on that page with their status (Open, In Progress, Resolved or Closed) and any support response. When the brand and product are identified, the report is also linked to that brand's account."
    ),
    source: "src/views/ProductReport.jsx; cashback backend/cashback/src/controllers/userController.js; src/components/HomeSeoContent.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-claim-links",
    title: "What is a reward claim link (/claim)?",
    category: "Scan & Earn",
    tags: ["claim link", "claim reward", "reward link", "link expired", "claim kaise kare", "token", "claim already redeemed", "claim"],
    content: text(
      "Besides product QRs, Assured Rewards can issue a reward claim link (https://assuredrewards.in/claim?token=...). It opens 'Claim your reward' with the claim amount and token status.",
      "• Sign in (WhatsApp OTP, email OTP or Google). The reward is then claimed automatically, or tap 'Claim Reward Now'. You'll see 'Reward credited to wallet.' and the credit shows as 'QR claim reward'.",
      "• Claim links are short-lived: by default they expire 10 minutes after they're created. An expired link shows 'This claim link has expired. Please request a new QR.'",
      "• Each link can be claimed by one account only. If another account has claimed it you'll see 'Claim already redeemed'; reopening your own claimed link shows 'Already claimed. Wallet updated.'"
    ),
    source: "src/views/Claim.jsx; cashback backend/cashback/src/controllers/claimController.js",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Wallet & Payouts
  // ---------------------------------------------------------------------------
  {
    id: "ar-wallet-balance",
    title: "How do I check my wallet balance?",
    category: "Wallet & Payouts",
    tags: ["wallet balance", "balance kitna hai", "paisa kitna", "my wallet", "check balance", "available balance", "wallet", "rs balance"],
    content: text(
      "Sign in and open https://assuredrewards.in/wallet. The 'Assured Rewards Wallet' card shows your balance in Rs, and 'Recent Activity' lists your latest credits and debits (tap 'View All' for the full list).",
      "From the wallet you can:",
      "• Transfer to Bank: withdraw to your UPI ID.",
      "• Redeem in Store: use your balance in the Rewards Store.",
      "Good to know:",
      "• The payout page https://assuredrewards.in/wallet/redeem shows your 'Available Balance', which leaves out any amount reserved for a payout that is still in progress.",
      "• The Rewards Store also shows 'Your Balance'.",
      "• All wallet amounts are in Indian Rupees (INR)."
    ),
    source: "src/views/Wallet.jsx; src/views/RedeemPage.jsx; cashback backend/cashback/src/controllers/walletController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-history-and-transactions",
    title: "Where can I see my scan history and wallet transactions?",
    category: "Wallet & Payouts",
    tags: ["history", "transactions", "statement", "passbook", "purane scan", "len den", "credit debit", "wallet history", "kitna kamaya"],
    content: text(
      "Scan history: https://assuredrewards.in/history shows tiles for Scans, total Earned (₹) and Transactions, then 'Scan & Redemption History' (brand and campaign, date and time, start of the QR code, cashback amount, status) and 'Wallet Activity'.",
      "All transactions: https://assuredrewards.in/wallet/transactions lets you filter by type (Credit/Debit), status (Success/Pending/Failed) and date range. Each entry shows date and time, amount, status, category and a reference ('Ref: ...') where available.",
      "Common entries:",
      "• 'Cashback for Campaign: <name>': cashback from a QR scan",
      "• 'QR claim reward': credit from a claim link",
      "• 'UPI Payout to <UPI ID>': a completed withdrawal",
      "• 'Instant payout to UPI: ...': cashback recorded as paid to your primary UPI at scan time",
      "• 'Store redeem: <item>': a Rewards Store redemption (orders: https://assuredrewards.in/orders)",
      "Share the reference with support if you have a query."
    ),
    source: "src/views/History.jsx; src/views/TransactionHistory.jsx; cashback backend/cashback/src/controllers/redemptionController.js; cashback backend/cashback/src/services/rblPayoutService.js",
    asOf: AS_OF,
  },
  {
    id: "ar-withdraw-to-upi",
    title: "How do I withdraw my cashback to my bank account (UPI)?",
    category: "Wallet & Payouts",
    tags: ["withdraw", "withdraw kaise kare", "paisa nikalna", "bank transfer", "transfer to bank", "upi transfer", "payout", "upi", "bank me kaise bheje"],
    content: text(
      "Withdraw from your wallet to a UPI ID:",
      "1. Open https://assuredrewards.in/wallet and tap 'Transfer to Bank'.",
      "2. In 'Withdraw Funds', choose UPI, enter the amount and your UPI ID (for example name@okhdfcbank).",
      "3. Tap 'Withdraw'. You'll see 'Withdrawal of INR X requested successfully.' or the reason it couldn't be processed.",
      "The money is sent through UPI to the bank account linked to that UPI ID, and the UPI ID is saved to your account for next time (your first one becomes your primary).",
      "Already have a saved UPI ID? You can also use https://assuredrewards.in/wallet/redeem ('Redeem to UPI'): enter the amount, select the UPI ID and tap 'Request Payout' to see a live payout status page.",
      "Limits: minimum ₹10 per request, up to ₹5,000 per day, and never more than your available balance. Payouts are made only through UPI."
    ),
    source: "src/views/Wallet.jsx; src/components/wallet/WithdrawCard.jsx; src/views/RedeemPage.jsx; cashback backend/cashback/src/controllers/walletController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-upi-id-setup",
    title: "How do I add, change or remove my UPI ID?",
    category: "Wallet & Payouts",
    tags: ["upi id", "upi add", "upi change", "upi badalna", "galat upi", "primary upi", "vpa", "delete upi", "upi kaise jode"],
    content: text(
      "Add a UPI ID: just enter it when you withdraw (Wallet > Transfer to Bank > UPI). It's saved to your account and reused next time; the first UPI ID you save becomes your primary.",
      "Format: name@bank, with letters, numbers, dots, dashes or underscores before the @. Use the UPI ID of the bank account where you want the money.",
      "Pay to a different UPI ID: type the new UPI ID in the Withdraw form. The payout goes to the UPI ID you enter.",
      "Manage saved UPI IDs: https://assuredrewards.in/profile/upi ('Manage UPI IDs'). Tap 'Set Primary' to choose your default, or the delete icon to remove one. A UPI ID with a payout that's pending, processing or on hold can't be deleted ('Cannot delete UPI ID with pending withdrawals').",
      "Before money is sent, the UPI ID is verified with the bank. If it isn't valid, the payout fails with 'Invalid UPI ID' and the amount stays in your wallet. Payouts go only to UPI IDs."
    ),
    source: "src/components/wallet/WithdrawCard.jsx; src/views/ManageUPI.jsx; cashback backend/cashback/src/controllers/walletController.js; cashback backend/cashback/src/controllers/payoutController.js; cashback backend/cashback/src/services/rblPayoutService.js",
    asOf: AS_OF,
  },
  {
    id: "ar-payout-limits",
    title: "What is the minimum withdrawal amount and the daily limit?",
    category: "Wallet & Payouts",
    tags: ["minimum withdrawal", "kam se kam kitna", "daily limit", "withdrawal limit", "max withdrawal", "10 rupees", "5000 limit", "payout limit"],
    content: text(
      "Current payout limits for customer wallets:",
      "• Minimum per request: ₹10 ('Minimum payout amount is ₹10').",
      "• Daily limit: ₹5,000 in total per day. Payouts that are pending, processing, on hold or completed that day all count; failed ones don't. Going over shows 'Daily limit of ₹5000 exceeded. You've withdrawn ₹X today.'",
      "• Balance: you can't withdraw more than your available balance ('Insufficient balance'). Available balance = wallet balance minus any amount reserved for a payout in progress.",
      "• Method: UPI only.",
      "These limits are shown on https://assuredrewards.in/wallet/redeem ('Min: ₹10', 'Daily limit: ₹5000'). The Terms allow Assured Rewards to change withdrawal limits and processing timelines."
    ),
    source: "cashback backend/cashback/src/controllers/walletController.js; src/views/RedeemPage.jsx; src/views/TermsConditions.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-payout-statuses",
    title: "What do payout statuses mean? (pending, processing, on hold, completed, failed)",
    category: "Wallet & Payouts",
    tags: ["payout status", "withdrawal status", "pending", "processing", "on hold", "completed", "failed", "status kya hai"],
    content: text(
      "Each withdrawal has one of these statuses:",
      "• pending ('Request Pending'): the request is created and the amount is reserved in your wallet.",
      "• processing ('Processing Payment: Transferring funds to your UPI'): the transfer has been sent to the bank and the system is waiting for the bank's confirmation, re-checking automatically.",
      "• completed ('Payment Successful: ₹X sent to your UPI'): the amount is deducted from your wallet and a 'UPI Payout to <UPI ID>' entry appears with a reference ID.",
      "• failed ('Payment Failed', with the reason, for example 'Invalid UPI ID'): the reserved amount is released back to your wallet.",
      "• on_hold (under review): the bank's result is being verified before it's finalised. It ends as completed or failed.",
      "Requesting from https://assuredrewards.in/wallet/redeem opens the payout status page, which refreshes by itself while the payout is pending or processing. A payout under review may show there as 'Unknown Status: Please contact support'."
    ),
    source: "cashback backend/cashback/src/services/rblPayoutService.js; src/views/PayoutStatus.jsx; cashback backend/cashback/src/controllers/walletController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-payout-timeline",
    title: "How long does a UPI payout take?",
    category: "Wallet & Payouts",
    tags: ["payout time", "kitne time me aayega", "paise kab aayenge", "how long", "upi transfer time", "withdrawal delay", "payout delay", "kab tak"],
    content: text(
      "Your payout is sent to the bank through UPI as soon as you request it. Then:",
      "• It shows as processing ('Transferring funds to your UPI') until the bank confirms. The system checks the bank's status automatically, first within about a minute and then every few hours, and marks it completed or failed.",
      "• Occasionally, when the bank's result is unclear, the payout goes under review (on hold) while it's verified with the bank.",
      "• Once completed, a 'UPI Payout to <UPI ID>' entry appears in https://assuredrewards.in/wallet/transactions.",
      "The Help Center says UPI transfers are typically processed within a few hours, but there's no guaranteed time. If a payout is still processing or under review after that, contact support with the amount, UPI ID and request time: WhatsApp https://wa.me/918368926325 or support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/services/rblPayoutService.js; cashback backend/cashback/src/controllers/walletController.js; src/views/PayoutStatus.jsx; src/views/HelpSupport.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-payout-failed",
    title: "My payout failed. What should I do?",
    category: "Wallet & Payouts",
    tags: ["payout failed", "withdrawal failed", "transfer failed", "paise wapas", "failed", "try again", "upi failed", "refund to wallet"],
    content: text(
      "If a payout fails, your money isn't lost: the reserved amount is released back to your Assured Rewards wallet (the status page says 'Transfer failed. Balance refunded.' when no specific reason is given).",
      "Common reasons (you may see 'Payout failed: <reason>') and what to do:",
      "• 'Invalid UPI ID': the UPI ID couldn't be verified with the bank. Check it in your UPI app (it looks like name@bank) and try again with the correct one.",
      "• 'Amount exceeds per-transaction limit': try a smaller amount.",
      "• 'Payment gateway unavailable, please try again': a temporary issue, so retry after some time.",
      "• 'Bank reported failure' or 'Payment request rejected by bank': the bank declined it; retry later or use another UPI ID.",
      "To retry: Wallet > Transfer to Bank, or https://assuredrewards.in/wallet/redeem ('Try Again' on the failed payout page).",
      "If the amount isn't back in your available balance, or it keeps failing, contact support with the amount, UPI ID and time: WhatsApp https://wa.me/918368926325, support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/services/rblPayoutService.js; cashback backend/cashback/src/controllers/walletController.js; src/views/PayoutStatus.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-payout-under-review",
    title: "My payout is under review (on hold). What does that mean?",
    category: "Wallet & Payouts",
    tags: ["under review", "on hold", "payout hold", "ruka hua payout", "payout stuck", "verification", "bank verify", "unknown status"],
    content: text(
      "A payout under review (status on_hold) means the bank's result for your transfer isn't clear yet, so it's being verified with the bank before it's finalised. A payout with an unknown outcome is never failed automatically; this avoids paying twice or wrongly failing a transfer that went through.",
      "Typical triggers: the bank reports the same amount was already paid to the same UPI ID that day, the bank can't find the transaction after retries, or confirmation is taking unusually long.",
      "What to do:",
      "• Please don't submit the same payout again while it's under review.",
      "• The amount stays reserved. After verification it's either completed (sent to your UPI) or failed (released back to your wallet).",
      "• The payout status page may show it as 'Unknown Status: Please contact support'.",
      "For an update, contact support with the amount, UPI ID and request time: WhatsApp https://wa.me/918368926325, support@assuredrewards.in, +91 83689 26325."
    ),
    source: "cashback backend/cashback/src/services/rblPayoutService.js; cashback backend/cashback/src/controllers/walletController.js; src/views/PayoutStatus.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-balance-reserved-during-payout",
    title: "I requested a withdrawal. Why does my wallet still show the amount?",
    category: "Wallet & Payouts",
    tags: ["balance not deducted", "paise kat gaye", "amount reserved", "locked balance", "available balance", "wallet balance same", "pending withdrawal", "deducted"],
    content: text(
      "When you request a payout, the amount is reserved (locked) for it rather than deducted straight away:",
      "• Your wallet card can still show the full balance, but the reserved part can't be withdrawn again. The payout page https://assuredrewards.in/wallet/redeem shows the lower 'Available Balance'.",
      "• When the bank confirms, the payout is completed: the amount is deducted and a 'UPI Payout to <UPI ID>' entry appears in https://assuredrewards.in/wallet/transactions.",
      "• If the payout fails, the reservation is released and the full amount is available again.",
      "So if the money has reached your bank, the wallet updates once the payout is marked completed. If it hasn't reached your bank and the payout is still processing or under review, wait for the update or contact support: WhatsApp https://wa.me/918368926325, support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/services/rblPayoutService.js; cashback backend/cashback/src/controllers/walletController.js; src/views/Wallet.jsx; src/views/RedeemPage.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-paid-to-upi-on-scan",
    title: "My scan result names my UPI instead of 'Wallet Balance'. Where is my cashback?",
    category: "Wallet & Payouts",
    tags: ["paid to upi", "upi me nahi aaya", "instant payout", "primary upi", "bank me nahi aaya", "wallet balance nahi badha", "scan payout", "cashback upi"],
    content: text(
      "The success message after a scan shows where the cashback went:",
      "• 'Cashback of INR X sent to Wallet Balance' (or 'Paid to: Wallet Balance' in the in-site scanner): it's in your Assured Rewards wallet. Withdraw anytime via Wallet > Transfer to Bank.",
      "• Your UPI details in place of 'Wallet Balance': your account has a primary UPI ID saved, so the scan was recorded as an instant payout to that UPI. Your wallet then shows a 'Cashback for Campaign: ...' credit and a matching 'Instant payout to UPI' debit, which is why the wallet balance doesn't go up.",
      "Your first saved UPI ID becomes your primary automatically; saved UPI IDs are managed at https://assuredrewards.in/profile/upi.",
      "If the result named your UPI but the amount hasn't reached your bank account, contact support with the scan time, amount, brand and your UPI ID: WhatsApp https://wa.me/918368926325, support@assuredrewards.in, +91 83689 26325."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; src/views/QRResultPage.jsx; src/views/RedeemQr.jsx; cashback backend/cashback/src/controllers/walletController.js",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Gift Cards & Store
  // ---------------------------------------------------------------------------
  {
    id: "ar-rewards-store",
    title: "How do I use my wallet balance in the Rewards Store?",
    category: "Gift Cards & Store",
    tags: ["rewards store", "redeem store", "store", "wallet se kharido", "redeem kaise kare", "product redeem", "low balance", "out of stock", "reward products"],
    content: text(
      "Use your wallet balance for reward items in the Rewards Store:",
      "1. Open https://assuredrewards.in/store (or Wallet > 'Redeem in Store') and sign in to see 'Your Balance'.",
      "2. Pick an item. Each shows the amount required (₹) and the stock left.",
      "3. Tap 'REDEEM', enter your delivery address (street, city, district/state, 6-digit pin code) and tap 'Confirm Address & Scratch'.",
      "4. Scratch the card to reveal and confirm your item. The amount is deducted and you'll see 'Order Placed!'. Tap 'View My Orders' to track it.",
      "Button labels: LOGIN (sign in first), LOW BALANCE (your balance is below the item's amount: 'Insufficient wallet balance'), OUT OF STOCK or SOLD OUT (none left), REDEEM (ready).",
      "The wallet entry shows as 'Store redeem: <item>'. Items, prices and stock are set by Assured Rewards and can change. Reward redemptions aren't reversible once completed, so check the item and address before confirming."
    ),
    source: "src/views/Store.jsx; src/components/ScratchCardModal.jsx; cashback backend/cashback/src/controllers/userController.js; src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-store-order-tracking",
    title: "How do I track my Rewards Store order?",
    category: "Gift Cards & Store",
    tags: ["order status", "track order", "mera order", "order kab aayega", "delivery", "shipped", "delivered", "my orders"],
    content: text(
      "See your store orders at https://assuredrewards.in/orders (also Profile > My Orders). Tap an order to see its timeline:",
      "• Order Placed: the redemption succeeded and the amount was deducted from your wallet.",
      "• Processing: the order is being prepared.",
      "• Shipped: the item is on its way to your delivery address.",
      "• Delivered.",
      "The Assured Rewards team updates each order's status, and you get an email for each update if your account has an email address (add one in Profile > Edit Profile).",
      "Problem with an order (wrong address, delay, damaged item)? Contact support with the item name and order date: WhatsApp https://wa.me/918368926325 or support@assuredrewards.in."
    ),
    source: "src/views/Orders.jsx; cashback backend/cashback/src/controllers/adminController.js; src/views/Profile.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-gift-cards",
    title: "Can I get gift cards with my cashback?",
    category: "Gift Cards & Store",
    tags: ["gift card", "gift cards", "voucher", "e-gift card", "gift card kaise le", "coupon", "redeem gift card", "gift"],
    content: text(
      "You can use your wallet balance in the Rewards Store, and the site also lists gift cards:",
      "• The Gift Cards section (https://assuredrewards.in/gift-cards) opens the Rewards Store, where you redeem your wallet balance for the items currently listed; orders are tracked at https://assuredrewards.in/orders.",
      "• Gift card listings (https://assuredrewards.in/gift-cards-list) show each card's discount, minimum and maximum amount, validity, delivery type and terms and conditions.",
      "• The terms for each card (validity, where it can be used, and whether it can be cancelled or refunded) are shown on that card's page.",
      "What's available changes over time. If you can't find a gift card or have a question about one, contact support: WhatsApp https://wa.me/918368926325 or support@assuredrewards.in."
    ),
    source: "src/views/GiftCards.jsx; src/views/GiftCardsList.jsx; src/views/GiftCardInfo.jsx; src/components/HomeSeoContent.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-level-rewards",
    title: "What are Level Rewards? (Bronze, Silver, Gold, Platinum)",
    category: "Gift Cards & Store",
    tags: ["level rewards", "levels", "bronze", "silver", "gold", "platinum", "points", "level kaise badhaye", "tier"],
    content: text(
      "The Level Rewards page (https://assuredrewards.in/level-rewards) shows four loyalty levels based on points:",
      "• Bronze: 0–500 points",
      "• Silver: 501–2,000 points",
      "• Gold: 2,001–5,000 points",
      "• Platinum: 5,000+ points",
      "Higher levels appear locked until you reach them.",
      "The page doesn't yet publish how points are earned or what each level unlocks, and cashback, wallet and UPI withdrawals currently work the same at every level. For the latest on level benefits, contact support: WhatsApp https://wa.me/918368926325 or support@assuredrewards.in."
    ),
    source: "src/views/LevelRewards.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Account & Security
  // ---------------------------------------------------------------------------
  {
    id: "ar-sign-in-otp",
    title: "How do I sign in? (WhatsApp OTP, email OTP or Google)",
    category: "Account & Security",
    tags: ["login", "sign in", "login kaise kare", "otp", "whatsapp otp", "email otp", "google login", "verify code", "password"],
    content: text(
      "Customers sign in without a password:",
      "• WhatsApp OTP (default): at https://assuredrewards.in/signin enter your 10-digit Indian mobile number (starting with 6–9; +91 is added for you) and tap Continue. A 6-digit code arrives on WhatsApp.",
      "• Email OTP: tap 'Use Email Verification' and enter your email.",
      "• Google: tap 'Continue with Google'.",
      "Enter the code and tap 'Verify & Connect Wallet'. Codes are valid for 5 minutes, and you can ask for a new one after 30 seconds ('Resend code in Xs', then 'Didn't receive the code? Resend').",
      "New here? The same steps create your account. You stay signed in on that device for up to 30 days, so log out (Profile > Logout) on shared phones."
    ),
    source: "src/components/wallet/WalletAuth.jsx; cashback backend/cashback/src/controllers/authController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-otp-problems",
    title: "OTP nahi aaya: OTP not received, expired or invalid",
    category: "Account & Security",
    tags: ["otp nahi aaya", "otp not received", "otp expired", "invalid otp", "resend otp", "code nahi aaya", "whatsapp code", "login problem"],
    content: text(
      "If the code doesn't arrive or doesn't work:",
      "• The code is sent as a WhatsApp message (not SMS) to the number you entered. Check WhatsApp on that number and make sure you're online.",
      "• Wait 30 seconds, then tap 'Didn't receive the code? Resend'. Asking too soon shows 'Please wait N seconds before requesting a new OTP.'",
      "• 'OTP Expired': codes last 5 minutes, so request a new one.",
      "• 'Invalid OTP': enter all 6 digits of the latest code you received.",
      "• No WhatsApp on that number? Tap 'Use Email Verification' to get the code by email, or use 'Continue with Google'.",
      "Still stuck? Email support@assuredrewards.in or call +91 83689 26325.",
      "Never share your OTP with anyone, including people who say they're from Assured Rewards or a brand."
    ),
    source: "cashback backend/cashback/src/controllers/authController.js; src/components/wallet/WalletAuth.jsx; cashback backend/cashback/src/utils/whatsappService.js",
    asOf: AS_OF,
  },
  {
    id: "ar-change-mobile-number",
    title: "Can I change my registered mobile number or profile details?",
    category: "Account & Security",
    tags: ["number change", "mobile number badalna", "change phone number", "new number", "edit profile", "email change", "naam badalna", "profile update"],
    content: text(
      "You can update these yourself in Profile > Edit Profile (https://assuredrewards.in/profile): full name, email address, date of birth and profile photo. Name and email are required, and an email that belongs to another account can't be used ('Email already in use').",
      "Mobile number: it can't be changed in the app. Edit Profile shows 'Phone number cannot be changed'. If you've changed your number or lost access to it, contact support for help: support@assuredrewards.in or +91 83689 26325.",
      "Your payout UPI IDs are separate from your mobile number; manage them at https://assuredrewards.in/profile/upi."
    ),
    source: "src/views/Profile.jsx; cashback backend/cashback/src/controllers/userController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-security-tips",
    title: "How do I keep my account safe? (Never share your OTP)",
    category: "Account & Security",
    tags: ["otp share", "never share otp", "fraud", "scam", "dhokha", "security", "account safe", "fake call", "suraksha"],
    content: text(
      "Security tips:",
      "• Never share your OTP. The 6-digit code on WhatsApp or email is only for you to enter on assuredrewards.in. Don't give it to anyone, including people who say they're from Assured Rewards or a brand.",
      "• Sign in only at https://assuredrewards.in.",
      "• Double-check your UPI ID before withdrawing: payouts go to the UPI ID you enter.",
      "• On a shared phone, log out after use (Profile > Logout); otherwise you stay signed in for up to 30 days.",
      "• Keep your login confidential and report any unauthorised use immediately.",
      "• Don't create multiple accounts or manipulate scans. The Terms prohibit it, and it can lead to suspension and forfeiture of pending rewards.",
      "Report anything suspicious: support@assuredrewards.in, +91 83689 26325, WhatsApp https://wa.me/918368926325."
    ),
    source: "src/views/TermsConditions.jsx; src/components/wallet/WalletAuth.jsx; cashback backend/cashback/src/controllers/authController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-delete-account",
    title: "How do I delete my account or my data? ('Your account is inactive')",
    category: "Account & Security",
    tags: ["delete account", "account band karna", "deactivate", "account inactive", "account blocked", "data delete", "close account", "remove data"],
    content: text(
      "Delete your account: open https://assuredrewards.in/profile, tap 'Delete Account' and confirm with 'Confirm Deletion'. Your account is deactivated and you're logged out. The app warns: 'This action is permanent. You will lose access to your wallet, rewards, and transaction history.' So withdraw or use your balance first.",
      "'Your account is inactive. Please contact support.' (or 'blocked') appears when an account has been deactivated or restricted, for example after deletion or for a Terms violation. Contact support@assuredrewards.in or +91 83689 26325.",
      "Your data: under the Privacy Policy you can ask support to access, correct or delete your personal information; it's deleted or anonymised subject to legal requirements. Personal data is otherwise kept only as long as needed for accounts, legal compliance and disputes."
    ),
    source: "src/views/Profile.jsx; cashback backend/cashback/src/controllers/userController.js; cashback backend/cashback/src/middleware/authMiddleware.js; src/views/PrivacyPolicy.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Support
  // ---------------------------------------------------------------------------
  {
    id: "ar-contact-support",
    title: "How do I contact Assured Rewards customer support?",
    category: "Support",
    tags: ["contact", "customer care", "support number", "helpline", "email", "whatsapp support", "sampark", "complaint", "office address"],
    content: text(
      "Assured Rewards Support:",
      "• WhatsApp chat: https://wa.me/918368926325 (Help page > 'Start Chat')",
      "• Phone: +91 83689 26325",
      "• Email: support@assuredrewards.in",
      "• Business hours (Contact Us page): Monday to Friday, 9:00 AM–6:00 PM IST",
      "• Office: D-6/1, Pocket D, Okhla Phase II, Okhla Industrial Estate, New Delhi, Delhi 110020",
      "The Contact page says the team responds within 24 hours.",
      "To get it resolved faster, share your registered mobile number, what happened, the date and time, and any amount, reference ID or screenshot. Missing cashback: add the store name, brand/product and a photo of the QR. Payout issue: add the amount, UPI ID and the status shown.",
      "Help & FAQs: https://assuredrewards.in/help. Contact page: https://assuredrewards.in/contact"
    ),
    source: "src/views/ContactUs.jsx; src/views/HelpSupport.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-merchant-support-contacts",
    title: "How do brands and vendors contact Assured Rewards support?",
    category: "Support",
    tags: ["vendor support", "merchant support", "brand support", "partner support", "vendor helpline", "business support", "partnerships email", "vendor faq"],
    content: text(
      "Partner support desk: https://assuredrewards.in/vendor/contact",
      "• Phone support: +91 83689 26325 (Monday to Saturday, 9:00 AM–7:00 PM IST)",
      "• WhatsApp chat: +91 83689 26325, available 7 days a week, including emergency QR scan & POS support",
      "• Merchant support email: vendor.support@assuredrewards.in",
      "• Retail partnerships (enterprise, multi-store & POS integrations): partnerships@assuredrewards.in",
      "• Legal & compliance: legal@assuredrewards.in",
      "In the Vendor Portal, the Support section (https://assuredrewards.in/vendor/support) lets you raise and track tickets (Open, In Progress, Resolved, Closed) and lists admin support at support@assuredrewards.in and +91 83689 26325.",
      "Vendor FAQs: https://assuredrewards.in/vendor/faqs"
    ),
    source: "src/views/VendorContact.jsx; src/components/vendor/VendorSupport.jsx; src/views/VendorPrivacyPolicy.jsx; src/views/VendorFAQs.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-qr-not-scanning",
    title: "My customers say the QR isn't working. How do I troubleshoot?",
    category: "Support",
    tags: ["customer complaint", "qr not working", "scan issue", "vendor troubleshooting", "qr error", "cashback failed", "brand help", "qr problem"],
    content: text(
      "Match the customer's message to the cause:",
      "• 'Campaign expired or not started': the campaign is paused, ended, or outside its start/end dates. Check it in Campaigns and resume it if needed.",
      "• 'QR Code is not valid (Insufficient Vendor Balance)': a Flow Plan campaign and your available wallet balance is too low. Recharge via Razorpay.",
      "• 'Locked budget exhausted for this campaign': that batch's prepaid budget is used up, so fund more QRs.",
      "• 'QR Code not active': the code isn't activated or was voided (for example the campaign was deleted).",
      "• 'Invalid QR Code': the code isn't in the system (a deleted batch or not an Assured Rewards code).",
      "• 'QR Code already redeemed': each code works once.",
      "• Won't scan at all: faded or damaged print. Re-download the campaign QR PDF and reprint. Customers also need to allow location to claim.",
      "Still stuck? vendor.support@assuredrewards.in or +91 83689 26325 (WhatsApp support for urgent QR scan issues runs 7 days a week)."
    ),
    source: "cashback backend/cashback/src/controllers/redemptionController.js; src/views/VendorFAQs.jsx; src/views/VendorContact.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Policies
  // ---------------------------------------------------------------------------
  {
    id: "ar-refund-policy",
    title: "What is Assured Rewards' return and refund policy?",
    category: "Policies",
    tags: ["refund policy", "return policy", "refund", "paise wapas", "non refundable", "money back", "refund milega", "policy"],
    content: text(
      "Return & Refund Policy summary (effective 25 February 2026):",
      "• Assured Rewards is a cashback and rewards facilitation platform. Transactions involving reward credits, cashback validation, promotional benefits or wallet processing are generally non-refundable once processed, confirmed or delivered. Refunds aren't automatic; each request is reviewed.",
      "• Refunds may be considered for: a verified technical malfunction, critical system errors blocking purchased services, a duplicate payment for the same transaction, or a verified billing error.",
      "• Not refundable: cashback already processed or credited; digital code generation or activation costs; wallet processing, platform usage or transaction fees; subscription fees once billed; promotional or bonus rewards.",
      "• No refunds for dissatisfaction with merchant policies, cashback validation delays caused by partner merchants, or misunderstood eligibility rules.",
      "• Partial refunds may be offered in some verified cases; Assured Rewards' decision is final.",
      "Full policy: https://assuredrewards.in/return-refund"
    ),
    source: "src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-refund-request-process",
    title: "How do I request a refund and how long does it take?",
    category: "Policies",
    tags: ["refund request", "refund kaise le", "refund time", "refund kab milega", "30 days", "refund status", "duplicate payment", "billing error"],
    content: text(
      "Email support@assuredrewards.in within 30 days of the original transaction; later requests aren't considered. Include:",
      "• Full name and registered email address",
      "• Transaction reference number",
      "• Date of the transaction",
      "• A detailed explanation of the issue",
      "• Supporting documents: screenshots, error messages or payment confirmation",
      "The team reviews each request and may ask for more details; approval is at Assured Rewards' discretion after verification.",
      "If approved, the refund goes to the original payment method. Approved refunds are typically initiated within 24–48 business hours; the credit to your bank, card or payment method can take longer depending on the provider.",
      "Policy: https://assuredrewards.in/return-refund"
    ),
    source: "src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-privacy-basics",
    title: "What personal data does Assured Rewards collect and how is it used?",
    category: "Policies",
    tags: ["privacy", "privacy policy", "personal data", "data safe", "meri jankari", "data sharing", "cookies", "location data"],
    content: text(
      "Privacy Policy highlights (effective 25 Feb 2026):",
      "• Collected: name, mobile number, email, date of birth, postal address and details needed for verification or reward processing; for withdrawals, fraud prevention or compliance, ID and payment details.",
      "• Collected automatically: IP address, browser and device details, operating system, access times, referring URLs, GPS location, pages viewed and session data, for security, fraud prevention and improving the service. Cookies are used; you can turn them off in your browser, though some features may not work.",
      "• Used to: run your account, verify identity, process cashback and withdrawals, prevent fraud, send updates, resolve disputes and provide support.",
      "• Shared with: trusted service providers (payment gateways, hosting, analytics, support) under confidentiality; partner merchants and brands strictly for verification and reward validation; authorities when the law requires.",
      "• Assured Rewards does not sell or rent personal information for third-party marketing. The platform isn't meant for anyone under 18.",
      "Full policy: https://assuredrewards.in/privacy-policy"
    ),
    source: "src/views/PrivacyPolicy.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-terms-highlights",
    title: "What are the key Terms & Conditions?",
    category: "Policies",
    tags: ["terms", "terms and conditions", "niyam", "rules", "eligibility", "18 years", "prohibited", "account suspension", "jurisdiction"],
    content: text(
      "Terms & Conditions highlights (effective 25 Feb 2026):",
      "• Eligibility: 18+ and legally able to enter a binding agreement.",
      "• Your account: give accurate information, keep your login confidential and report unauthorised use immediately. False information or suspicious or fraudulent activity can lead to suspension or termination.",
      "• Prohibited: fraud, manipulating transactions to generate rewards, multiple accounts to exploit promotions, interfering with platform security, or unauthorised access to systems or other accounts. Violations can mean suspension or termination and forfeiture of pending rewards.",
      "• Merchants: purchases are between you and the merchant; reward eligibility stays subject to merchant confirmation and validation.",
      "• The service is provided 'as is'. The Terms may be updated, with changes posted on the page.",
      "• Governing law: India; New Delhi courts have exclusive jurisdiction.",
      "Full terms: https://assuredrewards.in/terms (vendors: https://assuredrewards.in/vendor/terms)"
    ),
    source: "src/views/TermsConditions.jsx; src/views/VendorTerms.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-rewards-validation-expiry",
    title: "Can my cashback be reversed, withheld or expire?",
    category: "Policies",
    tags: ["cashback reversed", "cashback expire", "validity", "withheld", "forfeit", "cashback kat gaya", "kab tak valid", "reversal"],
    content: text(
      "Per the Terms & Conditions:",
      "• All rewards are subject to transaction validation and confirmation.",
      "• Rewards may be delayed, reversed or withheld for cancellations, returns, chargebacks, fraudulent activity, duplicate transactions, misuse of promotions or Terms violations.",
      "• Rewards or wallet balances may have a validity period counted from the date they're credited. You're responsible for redeeming or withdrawing within that time; expired rewards may be forfeited at Assured Rewards' discretion.",
      "• Assured Rewards may change reward structures, eligibility, withdrawal limits, processing timelines or redemption policies.",
      "• If an account is suspended or terminated, unverified or pending rewards may be forfeited.",
      "The Terms don't specify a fixed validity period, so it's a good idea to withdraw or use your balance regularly. Questions about a specific credit: support@assuredrewards.in."
    ),
    source: "src/views/TermsConditions.jsx; src/views/PrivacyPolicy.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-vendor-plan-refund-terms",
    title: "Refund terms for brands: Instant Plan, Flow Plan and the QR technology fee",
    category: "Policies",
    tags: ["vendor refund", "brand refund policy", "instant plan refund", "flow plan dues", "tech fee refund", "prepaid balance", "billing cycle", "non refundable"],
    content: text(
      "From the Return & Refund Policy (section 6) for vendors:",
      "• Instant Plan (prepaid): you pay in advance before QR-based cashback generation or related services are activated, and cashback is processed only against your prepaid balance. Amounts credited to the vendor wallet are non-refundable; unused prepaid balance stays available for future eligible transactions but can't be withdrawn as cash unless Assured Rewards explicitly approves it.",
      "• Flow Plan (postpaid): you generate QR cashback first and pay based on actual usage. Outstanding dues must be settled within the billing cycle; late payment can lead to suspended services, restricted QR generation or termination. Amounts are non-refundable once cashback is generated or services are used.",
      "• QR generation technology fee: applies under both plans, covers infrastructure, processing, validation and maintenance, may be revised with notice, and is non-refundable once the QR is generated or activated.",
      "In the Vendor Portal, deleting a campaign returns its unredeemed locked cashback to your available wallet balance; fees aren't refunded."
    ),
    source: "src/views/ReturnRefund.jsx; cashback backend/cashback/src/controllers/vendorController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-vendor-privacy",
    title: "How does Assured Rewards handle my business (vendor) data?",
    category: "Policies",
    tags: ["vendor privacy", "business data", "brand data", "gst pan", "data security", "confidential", "vendor policy", "data sharing"],
    content: text(
      "Vendor Privacy Policy highlights (last updated 23 Feb 2026): https://assuredrewards.in/vendor/privacy",
      "• Collected: business name, address and registration details (GST/PAN), the authorised representative's contact details, bank details for payouts, brand assets (logos, product images, descriptions) and store location coordinates for QR verification.",
      "• Used to: validate business authenticity and eligibility, show your campaigns to customers, process transactions and wallet settlements, provide analytics on customer scan behaviour and send platform updates.",
      "• Protection: secure storage of financial and registration documents, encrypted communications, role-based access to dashboard data and monitoring for suspicious activity.",
      "• Sharing: public store info is shown to customers for scans; aggregate campaign metrics may be used for platform benchmarking; payment gateways get bank details for payouts; compliance data goes to regulators when required.",
      "• Your rights: update business and brand details, access your campaign and transaction history, and request deactivation (subject to pending settlements).",
      "Contacts: vendor.support@assuredrewards.in; legal & compliance: legal@assuredrewards.in."
    ),
    source: "src/views/VendorPrivacyPolicy.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // For Brands
  // ---------------------------------------------------------------------------
  {
    id: "ar-brands-what-we-offer",
    title: "What does Assured Rewards offer brands and businesses?",
    category: "For Brands",
    tags: ["for brands", "brand partnership", "vendor", "business", "loyalty program", "qr campaign", "retailer", "benefits", "why assured rewards"],
    content: text(
      "Assured Rewards lets brands and retailers run QR-based cashback and loyalty programs, with no app, cards or extra hardware needed:",
      "• A unique QR per product (or at the counter): each scan confirms a genuine product and credits instant cashback to the customer's wallet.",
      "• Campaigns you control: cashback per QR, quantities, start and end dates; pause or resume anytime; run several campaigns at once.",
      "• Two billing plans: Instant (prepaid, cashback budget locked upfront) or Flow (pay as you go, charged as QRs are redeemed).",
      "• Print-ready QR PDFs with bulk export, plus optional digital voucher designs or printed QR assistance.",
      "• Real-time analytics: redemptions, unique and repeat customers, top cities, a locations map, CSV exports and invoices.",
      "• Customer payouts handled by the platform: customers withdraw to UPI or use the Rewards Store.",
      "Built for retail stores, brands (FMCG, cosmetics, electricals, paints, dairy, auto spare parts, clothing and more) and growing businesses. Details and demo video: https://assuredrewards.in/vendor"
    ),
    source: "src/views/VendorLandingPage.jsx; cashback backend/cashback/src/controllers/vendorController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-how-campaigns-work",
    title: "How does a QR cashback campaign work for my brand?",
    category: "For Brands",
    tags: ["how it works", "campaign process", "campaign kaise chalta hai", "qr cashback", "brand campaign", "customer scan", "flow", "steps"],
    content: text(
      "Campaign lifecycle on Assured Rewards:",
      "1. Set rewards: create a campaign for a product with the cashback per QR and the number of QRs.",
      "2. Fund and activate: pay from your vendor wallet ('Pay & Activate'). The campaign goes live and its QR codes are generated.",
      "3. Print and place: download the QR PDF and print the codes on packs or vouchers, or display one at the counter.",
      "4. Customer scans: after purchase the customer scans, signs in (WhatsApp OTP, email OTP or Google) and claims. The code is verified, marked used (one claim per QR) and the cashback is credited instantly to their Assured Rewards wallet.",
      "5. Track: each redemption sends you a 'QR redeemed' notification and shows up in your Redemptions, Customers and Locations analytics.",
      "Customers then withdraw via UPI or use the Rewards Store, which gives them a reason to come back and buy again. Demo video: https://assuredrewards.in/vendor ('Watch Demo')."
    ),
    source: "src/views/VendorLandingPage.jsx; ASSURED_REWARDS_WORKING_FLOW.md; cashback backend/cashback/src/controllers/redemptionController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-onboarding",
    title: "How do I register my brand on Assured Rewards?",
    category: "For Brands",
    tags: ["register brand", "brand registration", "vendor signup", "onboarding", "join assured rewards", "get started", "account kaise banaye", "start free"],
    content: text(
      "Ways to get started:",
      "• Brand registration wizard: https://assuredrewards.in/brand-registration ('Get Started'). Steps: Choose Plan (Instant or Flow) → Account (contact name, designation, 10-digit mobile, email, username, password of 6+ characters, verified with an OTP) → Brand Identity (company and brand name, website) → Industry → Brand Details (description, logo up to 5 MB, address, city, state, pin code; GST number optional) → Review & Submit.",
      "• Vendor sign-up form: https://assuredrewards.in/vendor-signup. Your vendor account and brand are created as pending for admin review ('Your vendor account is pending admin approval'); you can log in once approved.",
      "Each vendor account has one brand. Until your vendor account is active, campaign, QR, product, analytics and billing features stay locked ('Please wait for admin approval').",
      "Want guided onboarding? Book a demo with the partnerships team right here on WhatsApp, or email partnerships@assuredrewards.in. Registration issues: vendor.support@assuredrewards.in."
    ),
    source: "src/views/BrandRegistration.jsx; src/views/VendorSignup.jsx; cashback backend/cashback/src/controllers/authController.js; cashback backend/cashback/src/middleware/authMiddleware.js",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-account-statuses",
    title: "What do vendor, brand and campaign statuses mean?",
    category: "For Brands",
    tags: ["vendor status", "approval status", "pending approval", "rejected", "paused", "campaign status", "brand status", "account status"],
    content: text(
      "Vendor account:",
      "• pending: awaiting admin review; campaign, QR, product, analytics and billing features are locked ('Please wait for admin approval').",
      "• active: fully enabled.",
      "• paused or expired: access restricted; contact support.",
      "• rejected: 'Your application was rejected. Please contact support.'",
      "While a vendor account isn't active, its login is disabled too ('Your account is inactive. Please contact support.').",
      "Brand: pending, active, inactive or rejected, set by the Assured Rewards admin. Some brand details can only be changed by the admin, so contact support for edits.",
      "Campaign:",
      "• pending: created, waiting for payment ('Campaign created and pending activation').",
      "• active: paid and live; its QRs can be redeemed between the start and end dates.",
      "• paused: stopped by you or the admin; scans show 'Campaign expired or not started'.",
      "• completed: ended or deleted.",
      "• rejected: rejected by the admin."
    ),
    source: "cashback backend/cashback/src/middleware/authMiddleware.js; cashback backend/cashback/src/controllers/adminController.js; cashback backend/cashback/prisma/schema.prisma; ASSURED_REWARDS_WORKING_FLOW.md",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-create-campaign",
    title: "How do I create and activate a cashback campaign?",
    category: "For Brands",
    tags: ["create campaign", "campaign kaise banaye", "new campaign", "activate campaign", "pay and activate", "cashback amount", "qr quantity", "launch campaign"],
    content: text(
      "In the Vendor Portal (https://assuredrewards.in/vendor/campaigns):",
      "1. Create Campaign: enter a title (e.g. 'Diwali Cashback'), choose a product (or '+ Add New Product') and an optional short summary.",
      "2. Allocations: for each row enter the cashback per QR in ₹ and the 'Number of QRs Required'; add rows to mix values (say 900 QRs at ₹10 and 100 at ₹50). On the Flow Plan you enter only quantities and set cashback later per sheet.",
      "3. Pick the Start Date and End Date (default: today to 3 months ahead) and tap 'Create Campaign'. It's saved as pending.",
      "4. Pay & Activate: choose a voucher type (Digital Voucher, Printed QR or No Voucher), review the breakdown (cashback subtotal, QR generation fees, voucher fees, 18% GST, total payable vs wallet balance) and confirm.",
      "The total is debited from your vendor wallet, the campaign turns active, its QR codes are allocated and a QR PDF export is queued automatically. If your available balance is short, payment fails ('Insufficient available wallet balance'), so recharge first. Your brand must be active and your vendor account approved."
    ),
    source: "src/views/VendorDashboard.jsx; cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/services/walletService.js",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-manage-campaigns",
    title: "Can I pause, end or run multiple campaigns? What happens to unused budget?",
    category: "For Brands",
    tags: ["pause campaign", "resume campaign", "delete campaign", "multiple campaigns", "unused budget", "refund budget", "campaign band karna", "add more qr"],
    content: text(
      "Managing campaigns:",
      "• Multiple campaigns: run several at once (e.g. a year-round loyalty campaign plus a festive offer). Each has its own QR codes and is tracked separately.",
      "• Pause or resume: switch between active and paused anytime. While paused, customer scans show 'Campaign expired or not started'.",
      "• Dates: QRs pay out only between the start and end dates.",
      "• More QRs: buy an extra QR batch for an active campaign (quantity and cashback per QR), paid from your wallet.",
      "• Prepaid budget: cashback is locked at activation and spent only as customers redeem. When a batch's locked budget runs out, further scans fail with 'Locked budget exhausted for this campaign'.",
      "• Delete: unredeemed QRs are voided and the unspent locked cashback returns to your available wallet balance with a refund receipt ('Campaign deleted and locked funds refunded'). Technology and voucher fees aren't refunded."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/controllers/redemptionController.js; src/views/HelpSupport.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-products",
    title: "How do I add products for my campaigns?",
    category: "For Brands",
    tags: ["add product", "product kaise add kare", "bulk import", "sku", "mrp", "product catalog", "products", "delete product"],
    content: text(
      "Campaigns are linked to products, so add yours first at https://assuredrewards.in/vendor/products, or choose '+ Add New Product' while creating a campaign.",
      "• Details: name, SKU, MRP, variant, category, description, pack size, warranty and image.",
      "• Bulk import: add many products in one go; rows without a name are skipped and duplicates are ignored ('N products imported').",
      "• Active products appear on your public brand page (https://assuredrewards.in/brands) with your running campaign and offer ('Up to INR X').",
      "• Deleting a product also cancels its campaigns: unredeemed QRs are voided and locked cashback is refunded to your available wallet balance ('Product deleted and campaign funds refunded')."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/controllers/publicController.js; src/views/VendorDashboard.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-qr-printing",
    title: "How do I download and print my QR codes? (PDF, bulk export, voucher types)",
    category: "For Brands",
    tags: ["qr pdf", "print qr", "download qr", "bulk export", "qr sheet", "printing", "voucher type", "zip file"],
    content: text(
      "When a campaign is activated, a print-ready QR PDF export is queued automatically, and you can download the campaign's QR PDF again anytime.",
      "• Each QR opens the customer reward page and carries a unique code. Sheets show the campaign, product, sheet number and QR range, with a short QR ID under each code; codes already used are marked 'CLAIMED' when you re-download.",
      "• Bulk export runs in the background (Queued → Processing → Ready, or Failed). Exports over 50,000 QRs are split into parts and zipped. Download links stay available for 72 hours, and you can cancel or delete export jobs.",
      "Voucher types (chosen at Pay & Activate):",
      "• Digital Voucher: ₹0.20/QR + GST; the card design matches your brand style.",
      "• Printed QR: ₹0.50/QR + GST; Assured Rewards assists with high-quality physical prints.",
      "• No Voucher: a plain PDF sheet of QR codes, with no voucher fee.",
      "Faded or damaged prints are hard to scan, so re-download and reprint if needed."
    ),
    source: "cashback backend/cashback/src/services/bulkQrExportService.js; cashback backend/cashback/src/utils/qrPdfGenerator.js; src/views/VendorDashboard.jsx; src/components/vendor/BulkExportQueue.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-analytics",
    title: "What analytics and reports do brands get?",
    category: "For Brands",
    tags: ["analytics", "reports", "dashboard", "redemption report", "customer data", "repeat customers", "location map", "csv export"],
    content: text(
      "The Vendor Portal tracks redemptions in real time:",
      "• Summary: total scans (successful redemptions), unique customers, repeat customers, top city and a daily trend.",
      "• Redemptions: each redeemed QR with the customer (masked name and phone), campaign and cashback; filter by campaign and dates; export to CSV.",
      "• Customers: who redeemed and how often, with export.",
      "• Locations: a map of where QRs were redeemed, with city/state, customer count and amount per point.",
      "• Filters: date range, campaign, product, QR batch, city/state, and your own test scans vs real customer scans.",
      "• Wallet transactions (exportable) and Billing (invoices as PDF).",
      "You also get notifications for every redemption ('QR redeemed') and for wallet and campaign events. Sections: https://assuredrewards.in/vendor/overview, /vendor/customers and /vendor/locations."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; src/components/vendor/VendorRedemptions.jsx; src/components/VendorAnalytics.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-vendor-login",
    title: "How do I log in to the Vendor Portal or reset my password?",
    category: "For Brands",
    tags: ["vendor login", "portal login", "forgot password", "password reset", "vendor dashboard", "login nahi ho raha", "username", "change password"],
    content: text(
      "Vendor Portal: https://assuredrewards.in/vendor-dashboard (or 'Login' on https://assuredrewards.in/vendor).",
      "• Sign in with your email or username and password ('Sign In to Dashboard').",
      "• Forgot Password? Tap it, enter your registered email, get an OTP by email (valid for 10 minutes) and set a new password of at least 6 characters.",
      "• To change your password while logged in, use 'Update Password' in settings ('Forgot old password? Use OTP' if needed).",
      "Login messages:",
      "• 'Invalid credentials': check your email/username and password.",
      "• 'Your account is inactive. Please contact support.': your vendor account isn't approved yet or has been restricted.",
      "• 'Your vendor account is pending. Please wait for admin approval.': your sign-up is still under review.",
      "Help: vendor.support@assuredrewards.in or +91 83689 26325."
    ),
    source: "src/views/VendorDashboard.jsx; cashback backend/cashback/src/controllers/authController.js; cashback backend/cashback/src/middleware/authMiddleware.js",
    asOf: AS_OF,
  },
  {
    id: "ar-brands-book-demo",
    title: "How do I book a demo with the Assured Rewards partnerships team?",
    category: "For Brands",
    tags: ["book demo", "demo", "schedule call", "meeting", "partnerships team", "sales", "baat karni hai", "call book karo", "demo chahiye"],
    content: text(
      "You can book a demo with the Assured Rewards partnerships team right here in this WhatsApp chat:",
      "1. Say 'book a demo'.",
      "2. Share your name, company or brand, what you sell, and roughly how many products or QR codes you plan to run.",
      "3. Pick one of the available slots (IST working hours). The booking is confirmed in the chat with the date and time.",
      "On the call the team can walk you through campaigns, Instant vs Flow plans, per-QR fees, QR printing and analytics, and help with onboarding.",
      "Prefer email? Write to partnerships@assuredrewards.in (retail partnerships, multi-store and POS integrations). You can also watch the product demo video at https://assuredrewards.in/vendor ('Watch Demo') or start registering at https://assuredrewards.in/brand-registration."
    ),
    source: "docs/ai-whatsapp-assistant/ARCHITECTURE.md; src/views/VendorContact.jsx; src/views/VendorLandingPage.jsx",
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Pricing
  // ---------------------------------------------------------------------------
  {
    id: "ar-pricing-overview",
    title: "How does Assured Rewards pricing work for brands? (cashback budget, per-QR fee, GST)",
    category: "Pricing",
    tags: ["pricing", "kitna kharcha", "cost", "charges", "fees", "per qr fee", "tech fee", "kitne paise lagenge", "gst"],
    content: text(
      "What a campaign costs, as charged in the Vendor Portal:",
      "• Cashback budget: what your customers receive (cashback per QR × number of QRs). Instant Plan: locked upfront from your wallet and spent only when QRs are redeemed. Flow Plan: debited from your wallet as each QR is redeemed. No GST on cashback.",
      "• QR generation (technology) fee: per QR generated, standard ₹1.50 per QR plus 18% GST (₹1.77 incl. GST), unless a custom per-QR rate is set for your account. It applies on both plans, is charged once at activation, and is non-refundable once QRs are generated.",
      "• Voucher fee (optional, per QR): Digital Voucher ₹0.20, Printed QR ₹0.50, No Voucher ₹0; plus 18% GST.",
      "Fees are paid from your vendor wallet when you activate a campaign or buy an extra QR batch, and a tax invoice is generated. Top up the wallet online via Razorpay. The 'Pay & Activate' screen shows the exact breakdown and total before you pay.",
      "For a custom per-QR rate or a walkthrough, book a demo with the partnerships team."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; src/views/VendorDashboard.jsx; src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-pricing-plans",
    title: "Instant Plan vs Flow Plan: which billing plan should I choose?",
    category: "Pricing",
    tags: ["instant plan", "flow plan", "prepaid", "postpaid", "plan difference", "billing plan", "kaunsa plan", "pay as you go", "plan price"],
    content: text(
      "You choose a billing plan when you register your brand ('Choose your billing plan'), and your campaigns use it.",
      "Instant Plan (prepaid): 'Pay upfront, get full control. Lock your cashback budget before launching campaigns.' Best for fixed budgets, no risk of overspending, instant QR activation. At activation you pay the full cashback budget (locked in your wallet) plus fees.",
      "Flow Plan (postpaid): 'Pay as you go. No upfront budget lock, pay only when QR codes are redeemed.' Maximum flexibility, pay only for results, pay according to sheet. At activation you pay only the QR generation and voucher fees; cashback per sheet is set later and debited from your wallet at each redemption. Keep enough balance: if it runs short, customers see 'QR Code is not valid (Insufficient Vendor Balance)'.",
      "Plan pricing shown on the registration page: Instant Plan FREE (struck-through ₹25,000); Flow Plan ₹20,000 (struck-through ₹50,000). Please confirm current plan pricing with the partnerships team."
    ),
    source: "src/views/BrandRegistration.jsx; cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/controllers/redemptionController.js",
    asOf: AS_OF,
  },
  {
    id: "ar-pricing-example",
    title: "Example: what does a 1,000-QR campaign cost?",
    category: "Pricing",
    tags: ["cost example", "calculation", "kitna lagega", "1000 qr", "estimate", "budget", "total cost", "example"],
    content: text(
      "Illustration at standard rates: Instant Plan, 1,000 QRs, ₹10 cashback each, Digital Voucher.",
      "• Cashback budget: 1,000 × ₹10 = ₹10,000 (locked in your wallet, spent only as customers redeem; no GST)",
      "• QR generation fee: 1,000 × ₹1.50 = ₹1,500 + 18% GST ₹270 = ₹1,770",
      "• Digital Voucher fee: 1,000 × ₹0.20 = ₹200 + 18% GST ₹36 = ₹236",
      "• Total payable at activation: ₹12,006",
      "With No Voucher the total is ₹11,770; with Printed QR (₹0.50/QR) it's ₹12,360.",
      "On the Flow Plan you'd pay only the fees at activation (₹1,770 plus any voucher fee), and the ₹10 cashback is debited from your wallet each time a QR is redeemed.",
      "If you delete the campaign later, the unredeemed part of the ₹10,000 returns to your available wallet balance. Your exact figures appear on the 'Pay & Activate' screen before you confirm."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; src/views/VendorDashboard.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-pricing-wallet-recharge",
    title: "How do I recharge my vendor wallet? (Razorpay)",
    category: "Pricing",
    tags: ["wallet recharge", "recharge", "add money", "razorpay", "top up", "paise kaise dale", "vendor wallet", "payment"],
    content: text(
      "Campaign costs are paid from your vendor wallet, so top it up first:",
      "1. Open the Wallet section of the Vendor Portal (https://assuredrewards.in/vendor/wallet).",
      "2. Enter the amount and pay through the Razorpay checkout.",
      "3. Once the payment is verified, the wallet is credited ('Wallet recharged successfully') and you get a 'Wallet recharged' notification. Each payment is verified before credit and is never credited twice.",
      "Notes:",
      "• A single payment can be up to ₹5,00,000; split larger amounts into several payments.",
      "• Closing the checkout early shows 'Payment was cancelled before completion'.",
      "• The wallet shows total, locked (prepaid cashback reserved for campaigns) and available balance; fees and new budgets use the available balance.",
      "Per the Return & Refund Policy, prepaid amounts credited to the vendor wallet are non-refundable and can't be withdrawn as cash unless explicitly approved."
    ),
    source: "src/views/VendorDashboard.jsx; cashback backend/cashback/src/controllers/paymentController.js; cashback backend/cashback/src/services/walletService.js; src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-pricing-flow-plan-sheets",
    title: "How does Flow Plan (postpaid) billing work? (sheets, pay on redemption)",
    category: "Pricing",
    tags: ["flow plan", "postpaid", "sheet", "sheet cashback", "pay on redemption", "usage based", "batches", "postpaid billing"],
    content: text(
      "On the Flow Plan, cashback isn't locked upfront:",
      "• At activation you pay the QR generation fee (and any voucher fee) plus GST from your wallet.",
      "• The campaign's QRs are grouped into sheets. Sheet size depends on campaign size: up to 25,000 QRs, 25 per sheet; up to 1,00,000, 100; up to 5,00,000, 500; up to 10,00,000, 1,000; larger, 2,500.",
      "• Assign a cashback value per sheet (or per batch range) whenever you're ready. Only unused QRs are updated; redeemed ones keep their value. 'No upfront payment required. Sheet cashback is saved and vendor wallet will be charged only on QR redemption.'",
      "• Each time a customer redeems a QR, its cashback is debited from your available wallet balance.",
      "• Keep the wallet topped up: if it's short, the scan fails with 'QR Code is not valid (Insufficient Vendor Balance)' and the customer gets nothing until you recharge.",
      "Per the Return & Refund Policy, Flow Plan dues must be settled within the billing cycle and are non-refundable once cashback is generated."
    ),
    source: "cashback backend/cashback/src/utils/postpaidSheet.js; cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/controllers/redemptionController.js; src/views/ReturnRefund.jsx",
    asOf: AS_OF,
  },
  {
    id: "ar-pricing-invoices",
    title: "Where do I find invoices, GST and billing records?",
    category: "Pricing",
    tags: ["invoice", "gst invoice", "tax invoice", "bill", "receipt", "billing", "download invoice", "statement"],
    content: text(
      "Billing records are in the Vendor Portal's Billing section (https://assuredrewards.in/vendor/billing):",
      "• A fee tax invoice for each campaign activation or extra QR batch. It lists the cashback locked (no tax), the technology fee and any voucher fee, with 18% GST on the fees.",
      "• A refund receipt when a deleted campaign's locked cashback is returned to your wallet.",
      "• Download any invoice as a PDF, or create a share link that's valid for 72 hours.",
      "• Wallet transactions (recharges, fee charges, cashback locks and spends, refunds) can be viewed and exported from the Wallet section.",
      "Keep your business details (address, GSTIN) up to date in your vendor profile. Billing questions: vendor.support@assuredrewards.in."
    ),
    source: "cashback backend/cashback/src/controllers/vendorController.js; cashback backend/cashback/src/services/invoiceService.js",
    asOf: AS_OF,
  },
];
