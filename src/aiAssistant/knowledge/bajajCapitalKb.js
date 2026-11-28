"use strict";

/**
 * Bajaj Capital public-facts knowledge base for the concept demo ("Arth").
 * Doc shape: docs/ai-whatsapp-assistant/ARCHITECTURE.md §6.3.
 *
 * Rules followed: only facts Bajaj Capital (or its group companies) state publicly, or that were
 * reported in dated press coverage; every claim is attributed; every doc carries `source` + `asOf`.
 * No invented numbers, phone numbers or offers. Pages were read on 28 Nov 2026. Company figures
 * (clients, locations) are as published by the company and can differ between its own pages.
 * This assistant is an independent concept demo, not an official Bajaj Capital channel.
 */

const AS_OF = "2026-11";
const text = (...parts) => parts.join("\n");

const SRC = {
  aboutUs: "https://www.bajajcapital.com/about-us",
  jaiBajaj: "https://www.bajajcapital.com/about-us/jaibajaj",
  sanjivBajaj: "https://www.bajajcapital.com/about-us/sanjivbajaj",
  helpCentre: "https://www.bajajcapital.com/help-centre",
  legalDisclaimer: "https://www.bajajcapital.com/term-conditions?doc=legal_disclaimer",
  laPremier: "https://www.bajajcapital.com/la-premier",
  insuranceBroking: "https://www.bajajcapitalinsurance.com/",
  npsGrievancePolicy: "https://nps.bajajcapital.com/assets/docs/Grievance%20Redressal%20Policy_NPS.pdf",
  ameyaAppStore: "https://apps.apple.com/in/app/ameya/id6741098441",
  oneAppPlay: "https://play.google.com/store/apps/details?id=com.bajajcapital.oneapp",
  globalMarketsRelease: "https://fintechbiznews.com/finserv-brokerages-wm/bajaj-capital-global-mkts-launched-from-gift-city",
};

module.exports = [
  {
    id: "bc-overview",
    title: "About Bajaj Capital",
    category: "About Bajaj Capital",
    tags: ["bajaj capital", "about bajaj capital", "bajaj capital kya hai", "company profile", "since 1964", "wealth management", "financial planning company", "bajaj capital ltd"],
    content: text(
      "According to Bajaj Capital's website, BajajCapital is 'India's premier investment services group engaged inter-alia in the distribution of mutual funds, insurance, fixed deposits, bonds, loans et al.' Its tagline is 'Creating Crorepatis Since 1964'.",
      "",
      "• Founded in 1964 in New Delhi by K.K. Bajaj, who set up its first 'Investment Centre' to guide individual investors; the company was incorporated in 1965.",
      "• Its website describes it as one of India's oldest and largest wealth management companies, serving over 4.1 million clients.",
      "• It says it follows a need-based, life-stage approach to financial planning, delivered through advisors, branches and digital platforms.",
      "• It states that it is an AMFI-registered mutual fund distributor (ARN 0010); insurance is offered through its group company Bajaj Capital Insurance Broking Ltd.",
      "• Registered office: Mezzanine Floor, 97 Bajaj House, Nehru Place, New Delhi 110019.",
      "",
      "Figures are as published by the company. A Bajaj Capital advisor can confirm current details."
    ),
    source: SRC.aboutUs,
    asOf: AS_OF,
  },
  {
    id: "bc-history",
    title: "Bajaj Capital's history and milestones",
    category: "About Bajaj Capital",
    tags: ["bajaj capital history", "milestones", "1964", "company fixed deposit", "icofp", "bajaj capital journey", "itihas", "60 years"],
    content: text(
      "Milestones as listed on the 'Our Journey' section of Bajaj Capital's website:",
      "• 1964: first Investment Centre opened in New Delhi",
      "• 1965: incorporated; introduced the Company Fixed Deposit",
      "• 1975: began 'need-based' investment solutions, today called financial planning",
      "• 1997: describes itself as India's largest retail mutual fund distributor at the time",
      "• 2000: 'One-stop Financial Supermarket' vision and full-service merchant banking",
      "• 2002: set up the International College of Financial Planning (CFP education)",
      "• 2004: obtained an All India insurance broking licence",
      "• 2007-2008: stock broking and demat services (through a group company) and the Just Trade online platform",
      "• 2020: launched an NPS portfolio management dashboard",
      "• 2022-2023: ET Best Brands awards; an afaqs award for best use of generative AI in social media (2023); a new investing app (2023)",
      "",
      "In 2026, Jai Bajaj took charge as MD & CEO (1 April) and the firm announced Bajaj Capital Global Markets at GIFT City (September), per company announcements."
    ),
    source: SRC.aboutUs,
    asOf: AS_OF,
  },
  {
    id: "bc-leadership",
    title: "Bajaj Capital leadership team",
    category: "About Bajaj Capital",
    tags: ["bajaj capital ceo", "jai bajaj", "rajiv bajaj", "sanjiv bajaj", "k k bajaj", "samir dewan", "leadership", "management team", "bajaj capital ke malik"],
    content: text(
      "As listed on Bajaj Capital's website (November 2026):",
      "• K.K. Bajaj: Founder & Emeritus Chairman; founded the firm in 1964.",
      "• Rajiv Bajaj: Chairman and Managing Director.",
      "• Sanjiv Bajaj: Joint Chairman and Managing Director.",
      "• Jai Bajaj: CEO and Managing Director. He took charge on 1 April 2026 (announced in June 2026). The website describes him as the eldest of the family's third generation and the founder of RTR (Ready to Retire).",
      "• Samir Dewan: Group Chief Executive Officer (appointment reported in September 2026); previously with IndusInd Bank, Royal Bank of Canada and ABN AMRO.",
      "",
      "Others named publicly include Raj Kumar Dhall (Chief Business Officer, Branch Channel) and Uttam Agarwal (Chief Business Officer, La Premiér) on the website, and, per June 2026 announcements, Krishna Giri (Head of Wealth Products), Vishvender Singh (CMO) and Gaurav Gupta (Head of Data Science).",
      "",
      "Bajaj Capital is a separate company from Bajaj Finserv, Bajaj Finance and Bajaj Auto; executives with similar names there are different people."
    ),
    source: SRC.aboutUs,
    asOf: AS_OF,
  },
  {
    id: "bc-services",
    title: "What Bajaj Capital offers: products and services",
    category: "Products & Services",
    tags: ["bajaj capital services", "products", "mutual fund", "insurance", "nps", "fixed deposit", "bonds", "kya kya milta hai", "bajaj capital offerings"],
    content: text(
      "According to Bajaj Capital's website, its offerings include:",
      "• Mutual funds: online platform, the AMEYA app, SIPs and portfolio reviews",
      "• Insurance through Bajaj Capital Insurance Broking: life, health, car, two-wheeler and pet insurance, plus renewals",
      "• National Pension System, for individuals and corporates",
      "• Fixed deposits (including company FDs) and bonds: corporate bonds, capital-gain bonds, floating rate savings bonds, NCDs and tax-free bonds",
      "• Digital gold and silver; IPO applications through UPI",
      "• Loans against securities; real estate",
      "• Global Markets: US stocks and ETFs",
      "• Wealth services for affluent and HNI clients: La Premiér and Global Private Wealth",
      "• Planning services: financial assessment, retirement planning, tax-saving solutions and WealthMax portfolio analytics",
      "• The IndusInd Bank Tiger Credit Card, launched with Tiger Fintech, which the website calls a BajajCapital Group company",
      "",
      "Products and terms change; a Bajaj Capital advisor confirms what is currently offered and what suits you."
    ),
    source: SRC.aboutUs,
    asOf: AS_OF,
  },
  {
    id: "bc-insurance-broking",
    title: "Bajaj Capital Insurance Broking Ltd (insurance arm)",
    category: "Products & Services",
    tags: ["bajaj capital insurance", "insurance broker", "bcibl", "term insurance", "health insurance", "irdai licence", "bima", "insurance renewal"],
    content: text(
      "According to its website, Bajaj Capital Insurance Broking Limited (BCIBL) runs the group's insurance business:",
      "• An IRDAI-licensed composite broker: licence no. 241, licence code CB 042/02, licence dated 09-01-2025 and valid till 08-01-2028 (originally licensed on 09-01-2004 and renewed since).",
      "• A member of the Insurance Brokers Association of India (membership no. 119).",
      "• It shows life (including term), health, car, two-wheeler and pet insurance from insurers it has agreements with, and offers a renewals service.",
      "• Bajaj Capital's homepage says its insurance arm was named 'Brand of the Year 2024-25'.",
      "",
      "As a broker, it helps compare products from several insurers; the insurer issues the policy and settles claims. In its own words: 'Insurance is the subject matter of solicitation.'",
      "For policy-specific questions or claim help, contact a Bajaj Capital advisor or the insurer."
    ),
    source: SRC.insuranceBroking,
    asOf: AS_OF,
  },
  {
    id: "bc-nps-services",
    title: "NPS through Bajaj Capital (Point of Presence)",
    category: "Products & Services",
    tags: ["bajaj capital nps", "nps account", "corporate nps", "point of presence", "pop", "nps kholna", "pension", "nps dashboard"],
    content: text(
      "Bajaj Capital Ltd acts as a Point of Presence (PoP) under the National Pension System, according to its NPS grievance redressal policy.",
      "",
      "What its website lists:",
      "• NPS account opening and contributions for individuals through its NPS portal",
      "• Corporate NPS for employers and employees",
      "• An NPS portfolio management dashboard to invest and track in one place, launched in December 2020, which it described as a first in India",
      "• Published NPS charges, service timelines and a grievance redressal policy",
      "",
      "PoP charges follow PFRDA's framework; check the current charges document before investing. For general NPS rules (tiers, tax benefits, exits), see the NPS notes. A Bajaj Capital advisor can help with account-specific questions."
    ),
    source: SRC.npsGrievancePolicy,
    asOf: AS_OF,
  },
  {
    id: "bc-app-ameya",
    title: "AMEYA app by Bajaj Capital",
    category: "Digital Channels",
    tags: ["ameya app", "bajaj capital app", "mutual fund app", "sip tracking", "portfolio report", "capital gain report", "app download", "online invest"],
    content: text(
      "According to its App Store and Google Play listings (developer: BajajCapital), the AMEYA app lets users:",
      "• Invest online in mutual fund schemes and NFOs, and track orders until units are allotted",
      "• Track running and upcoming SIPs and STPs",
      "• Download portfolio reports, transaction statements, AMC account statements and capital-gain reports",
      "• Keep track of insurance premiums due and folio details",
      "• Use calculators such as retirement, SIP step-up, SIP delay and marriage planning",
      "",
      "Recent update notes mention two-factor authentication, multi-language support, KYC and risk-profile improvements and MF Central integration. In November 2026 the listings showed a 4.7 rating on both stores.",
      "",
      "Download only from official app stores or links on bajajcapital.com. For login or transaction issues, use Bajaj Capital's official support channels."
    ),
    source: SRC.ameyaAppStore,
    asOf: AS_OF,
  },
  {
    id: "bc-app-one",
    title: "One by BajajCapital app (investments and insurance in one place)",
    category: "Digital Channels",
    tags: ["one app", "one by bajajcapital", "bajaj capital app", "portfolio tracker", "insurance tracker", "renewal alerts", "whatsapp alerts", "wealth app"],
    content: text(
      "According to its Google Play listing (updated October 2026), One by BajajCapital is a wealth and insurance companion app:",
      "• One dashboard for investments across mutual funds, Specialised Investment Funds (SIF), NPS, Alternative Investment Funds (AIF) and Portfolio Management Services (PMS)",
      "• Holdings, active transactions and SIP due dates, with a way to connect with an assigned wealth manager",
      "• Life, health, motor, travel and pet insurance policies with documents, renewal dates and premium amounts",
      "• Alerts for renewals and premium deductions, with notification controls for push, WhatsApp and email",
      "• Biometric login and MPIN security",
      "",
      "It is positioned for both new investors and existing clients. For help with the app, use Bajaj Capital's official support channels."
    ),
    source: SRC.oneAppPlay,
    asOf: AS_OF,
  },
  {
    id: "bc-retirement-rtr",
    title: "Retirement planning at Bajaj Capital and RTR (Ready to Retire)",
    category: "Products & Services",
    tags: ["retirement planning", "ready to retire", "rtr", "retirement score", "bajaj capital retirement", "retirement blueprint", "budhapa", "pension planning"],
    content: text(
      "Retirement is a stated focus area for Bajaj Capital:",
      "• Its website offers retirement planning services, a 'Ready to Retire Score' calculator and a 'Quick Retirement Blueprint' that it says takes under 5 minutes to check retirement readiness.",
      "• Its profile of CEO & MD Jai Bajaj describes RTR (Ready to Retire) as an initiative incubated at Bajaj Capital and founded by him: a digital platform to help Indian households plan for retirement, not just save for it. The stated reasoning is that Indians are living longer, families are smaller and more spread out, and many will retire without a pension. It says RTR was at Outlook Money's 40After40 expo in 2026.",
      "• Its About Us page quotes Chairman & MD Rajiv Bajaj with the rule of thumb that retirees need to replace about 70-90% of pre-retirement income.",
      "",
      "For a personalised retirement plan, the next step is a call with an advisor."
    ),
    source: SRC.jaiBajaj,
    asOf: AS_OF,
  },
  {
    id: "bc-contact-channels",
    title: "How to reach Bajaj Capital officially",
    category: "Contact",
    tags: ["bajaj capital contact", "customer care", "toll free number", "whatsapp number", "branch locator", "sampark", "helpline", "office address"],
    content: text(
      "Official contact details published on bajajcapital.com (checked November 2026):",
      "• Toll-free: 1800-313-123123, Monday to Saturday, 10 AM to 6 PM",
      "• Email: contactus@bajajcapital.com",
      "• WhatsApp chat: +91 96677 53599 (shown on the website with 'Scan QR to chat on WhatsApp')",
      "• Branches: the website's branch locator says it has over 110 locations across India; there is also a 'Request Callback' option and relationship-manager matching",
      "• Registered office: Mezzanine Floor, 97 Bajaj House, Nehru Place, New Delhi 110019",
      "• Corporate office: Novus Tower, 1st Floor, East Wing, Plot No. 18, Sector 18, Gurugram, Haryana 122015",
      "",
      "Use only contact details from bajajcapital.com or its official apps, and never share OTPs or PINs with anyone. This demo assistant is not an official Bajaj Capital channel."
    ),
    source: SRC.helpCentre,
    asOf: AS_OF,
  },
  {
    id: "bc-registrations",
    title: "Bajaj Capital's registrations and disclosures",
    category: "About Bajaj Capital",
    tags: ["arn", "amfi registered", "bajaj capital registration", "irdai", "regulated", "disclosure", "pfrda pop", "kya registered hai"],
    content: text(
      "What Bajaj Capital states publicly about its regulatory status:",
      "• Mutual funds: its disclaimer says 'BajajCapital Limited (BCL) is a mutual fund distributor (ARN 0010) registered with AMFI', and that it may give incidental advice on mutual fund products only to its mutual fund distribution clients; material on other products is for information only.",
      "• Insurance: through Bajaj Capital Insurance Broking Ltd, an IRDAI-licensed composite broker (licence no. 241, valid till 08-01-2028).",
      "• NPS: Bajaj Capital Ltd acts as a Point of Presence (PoP).",
      "• Depository services: its website lists DP services, with references to NSDL business rules.",
      "• Corporate identity number (CIN): U67120DL1965PLC004338.",
      "",
      "Its standard line: 'Mutual Fund investments are subject to market risk, read all scheme related documents carefully. The past performance of the scheme is not indicative of future performance.'",
      "Registrations can change; verify them on the AMFI, IRDAI and PFRDA websites."
    ),
    source: SRC.legalDisclaimer,
    asOf: AS_OF,
  },
  {
    id: "bc-global-markets",
    title: "Bajaj Capital Global Markets (GIFT City)",
    category: "Products & Services",
    tags: ["global investing", "us stocks", "gift city", "international funds", "bajaj capital global markets", "videsh mein nivesh", "etf", "nri"],
    content: text(
      "According to a Bajaj Capital release dated 23 September 2026, the firm launched Bajaj Capital Global Markets at India International Exchange (India INX), GIFT City.",
      "• What it offers: access to global equities, global mutual funds, fixed income, ETFs and other international investments through the GIFT IFSC ecosystem, using India INX Global Access (a BSE group platform).",
      "• Target clients: retail, affluent, HNI, private wealth, family offices and institutional clients.",
      "• Bajaj Capital's website promotes it as a 'gateway to US stocks & ETFs'.",
      "• Quoted leaders: Rajiv Bajaj (Chairman & MD), Jai Bajaj (MD & CEO) and Himanshu Saxena (Chief Growth Officer & Head of Global Capital Markets).",
      "",
      "Overseas investing carries currency risk and can be subject to remittance and tax rules. Eligibility and charges should be confirmed with a Bajaj Capital advisor."
    ),
    source: SRC.globalMarketsRelease,
    asOf: AS_OF,
  },
  {
    id: "bc-wealth-hni",
    title: "Wealth services for affluent and HNI clients (La Premiér, Global Private Wealth)",
    category: "Products & Services",
    tags: ["hni", "wealth management", "la premier", "private wealth", "aif", "portfolio review", "wealth manager", "family office"],
    content: text(
      "Bajaj Capital describes several offerings for larger portfolios:",
      "• La Premiér: for 'the elite investor', with a dedicated wealth manager, need-based interactions with fund managers and experts such as tax and estate planners, and investor events. It says its team includes CFPs, chartered accountants, company secretaries, legal experts, MBAs and economists.",
      "• Global Private Wealth: investment, advisory and risk-management solutions for UHNI, HNI, mass-affluent and retail segments.",
      "• Alternative investments: in May 2026 it was reported that Bajaj Capital partnered with Inflection Point Ventures (IPV) so its advisors can offer IPV's Category I AIF (startup investing) to HNIs.",
      "• WealthMax portfolio analytics and portfolio reviews.",
      "",
      "AIFs and similar products are high-risk and have minimum investment and eligibility rules; suitability must be assessed by an advisor."
    ),
    source: SRC.laPremier,
    asOf: AS_OF,
  },
  {
    id: "bc-financial-education",
    title: "Bajaj Capital's financial education initiatives",
    category: "About Bajaj Capital",
    tags: ["financial literacy", "icofp", "cfp", "fintastic talks", "financial education", "workplace", "seminar", "paise ki samajh"],
    content: text(
      "Financial literacy is a long-running theme in Bajaj Capital's public material:",
      "• International College of Financial Planning (ICOFP): set up in 2002. Bajaj Capital's website says ICOFP built the CFP certification curriculum used in India and has trained more than 20,000 industry professionals.",
      "• FINtastic Talks: a video series in which Joint Chairman & MD Sanjiv Bajaj hosts finance leaders (two seasons so far, per the website).",
      "• Workplace programme: in August 2026 the company said its financial awareness initiative works with 250+ corporate partners and has reached 30,000+ working professionals, covering planning, investing, retirement, insurance and emergency funds.",
      "• Calculators on its website include SIP, lumpsum, SWP, Human Life Value, gratuity, Crorepati and the Ready to Retire Score."
    ),
    source: SRC.sanjivBajaj,
    asOf: AS_OF,
  },
  {
    id: "bc-ai-digital-strategy",
    title: "Bajaj Capital's stated technology and AI direction",
    category: "About Bajaj Capital",
    tags: ["ai", "digital", "technology", "bajaj capital app", "innovation", "jai bajaj", "data science", "naya digital"],
    content: text(
      "Public statements in 2026 describe a technology push at Bajaj Capital:",
      "• Its website says CEO & MD Jai Bajaj is leading the firm's modernisation, focused on technology and AI, advisor productivity, geographical expansion, and moving from a distribution-led model to one built around client excellence.",
      "• June 2026 announcements said the firm is investing in digital platforms, customer-experience capabilities and AI-powered intelligence for personalised insights, with human advisors kept at the centre; it named a Head of Data Science.",
      "• Its 2023 milestones include an afaqs award for the best use of generative AI in social media.",
      "• Its newer apps (AMEYA, One by BajajCapital) add digital tracking, alerts and WhatsApp notifications.",
      "",
      "This WhatsApp assistant is an independent concept demo built to show how such AI support could work; it is not a Bajaj Capital product."
    ),
    source: SRC.jaiBajaj,
    asOf: AS_OF,
  },
  {
    id: "bc-demo-disclaimer",
    title: "About this assistant: a concept demo, not an official Bajaj Capital channel",
    category: "About This Assistant",
    tags: ["demo", "disclaimer", "is this official", "bajaj capital official", "concept demo", "kya ye asli hai", "advisor confirm", "arth"],
    content: text(
      "Arth, this WhatsApp assistant, is a concept demonstration built by Assured Rewards to show how an AI financial-planning assistant could work for a firm like Bajaj Capital. It is not an official Bajaj Capital channel, product or service, and it is not endorsed by Bajaj Capital.",
      "",
      "• It shares general financial education and publicly available information about Bajaj Capital, with sources.",
      "• It does not give personalised investment advice or recommend buying or selling any product.",
      "• Anything firm-specific (products currently offered, charges, eligibility, offers, account or policy details) must be confirmed by a Bajaj Capital advisor.",
      "• For official help, use the contact details on bajajcapital.com.",
      "• Never share PAN, Aadhaar, bank details, OTPs or passwords in this chat.",
      "",
      "Mutual fund investments are subject to market risks, read all scheme related documents carefully."
    ),
    source: SRC.helpCentre,
    asOf: AS_OF,
  },
];
