'use strict';

/**
 * Keyword/regex intent classifier (English + Hindi/Hinglish) and lightweight
 * entity extraction (amounts like "5k", "₹5,000", "1.5L", "2 crore"; years; %; age).
 *
 * classifyIntent(text, tenant, { interactive }) -> intent key (see INTENT_LABELS)
 */

const { detectOptCommand } = require('./guardrails');

const INTENT_LABELS = {
  greeting: 'Greeting',
  account_balance: 'Wallet balance',
  cashback_status: 'Cashback status',
  payout_status: 'Payout status',
  scan_help: 'QR scan help',
  how_it_works: 'How it works',
  brand_onboarding: 'Brand onboarding',
  pricing: 'Pricing',
  redeem_store: 'Gift cards & store',
  sip_info: 'SIP & mutual funds',
  sip_calculation: 'SIP calculation',
  lumpsum: 'Lumpsum investment',
  goal_planning: 'Goal planning',
  retirement: 'Retirement planning',
  tax_saving: 'Tax saving',
  insurance: 'Insurance',
  risk_profile: 'Risk profile',
  savings_schemes: 'Savings schemes',
  market_query: 'Markets & fund choice',
  course_info: 'Courses & programmes',
  eligibility: 'Eligibility',
  fees: 'Fees & payment',
  admission_process: 'Admission process',
  campus_info: 'Campuses & centres',
  placements: 'Placements & jobs',
  scholarships: 'Scholarships & loans',
  career_guidance: 'Career guidance',
  book_call: 'Book a call',
  slot_selection: 'Slot selection',
  cancel_booking: 'Cancel booking',
  human_agent: 'Human agent',
  complaint: 'Complaint',
  thanks: 'Thanks',
  opt_out: 'Opt-out',
  opt_in: 'Opt-in',
  off_topic: 'Off-topic request',
  identity: 'Identity question',
  other: 'Other',
};

const REWARDS_INTENTS = new Set([
  'account_balance',
  'cashback_status',
  'payout_status',
  'scan_help',
  'how_it_works',
  'brand_onboarding',
  'pricing',
  'redeem_store',
]);
const WEALTH_INTENTS = new Set([
  'sip_info',
  'sip_calculation',
  'lumpsum',
  'goal_planning',
  'retirement',
  'tax_saving',
  'insurance',
  'risk_profile',
  'savings_schemes',
  'market_query',
]);
const EDUCATION_INTENTS = new Set([
  'course_info',
  'eligibility',
  'fees',
  'admission_process',
  'campus_info',
  'placements',
  'scholarships',
  'career_guidance',
]);

// Course subjects the education tenant teaches - shared by the course_info / career_guidance rules.
const EDU_SUBJECT =
  '(animation|vfx|visual\\s+effects|gaming|games?\\s+(design|development|art)|ai|artificial\\s+intelligence|machine\\s+learning|' +
  'data\\s+(science|analytics)|analytics|finance|financial\\s+markets?|investment\\s+banking|banking|accounting|management|' +
  'business\\s+management|digital\\s+marketing|marketing|3d|motion\\s+graphics|graphic\\s+design|ui\\s*\\/?\\s*ux|mba|bba|bms|pgdm)';

// [regex, weight]
const RULES = {
  human_agent: [
    [/^\s*(agent|human|humans|operator|representative|executive|real person)\s*(please|pls|plz)?\s*[.!?]*\s*$/i, 12],
    [/\b(talk|speak|chat|connect|transfer)\s+(me\s+)?(to|with)\s+(a\s+|an\s+|the\s+|some\s+|your\s+)?(human|person|real person|someone|somebody|agent|executive|representative|team|customer care|customer support|support team|staff|operator|manager)\b/i, 8],
    [/\b(real|actual|live)\s+(person|human|agent)\b/i, 7],
    [/\b(customer\s+care|customer\s+support|helpline|call\s+cent(re|er))\b/i, 4],
    [/\b(insaan|insan|aadmi|banda|bande)\s+se\s+baat\b|\bkisi\s+se\s+baat\b|\b(human|agent|team)\s+se\s+baat\b|\bkisi\s+(insaan|insan|aadmi|bande)\b|इंसान|किसी\s+से\s+बात/i, 8],
  ],
  book_call: [
    [/\b(book|schedule|fix|arrange|set\s+up)\s+(a\s+|an\s+|my\s+)?(free\s+)?(call|meeting|appointment|consultation|demo|slot|session)\b/i, 7],
    [/\b(talk|speak|consult)\s+(to|with)\s+(an?\s+|the\s+|your\s+)?(advisor|adviser|expert|planner|specialist|consultant|rm|relationship manager)\b/i, 7],
    [/\b(advisor|adviser|expert|planner)\s+(call|se\s+baat|se\s+milna)\b/i, 6],
    [/\b(call\s+me|call\s+back|callback|give\s+me\s+a\s+call|mujhe\s+call|call\s+karo|call\s+kijiye|call\s+kar\s+do|phone\s+karo)\b/i, 7],
    [/\b(i\s+want\s+to|i'd\s+like\s+to|ready\s+to|want\s+to|let's|lets)\s+(invest|start\s+(a\s+|my\s+)?sip|start\s+investing|begin\s+investing)\b/i, 6],
    [/\b(start\s+(a\s+|my\s+)?sip|invest\s+karna\s+hai|nivesh\s+karna|sip\s+(start|shuru)\s+karna)\b/i, 5],
    [/\b(book\s+a\s+demo|demo\s+call|get\s+a\s+demo|see\s+a\s+demo|request\s+a\s+demo)\b/i, 7],
    [/\b(appointment|meeting)\b/i, 2],
    [/\b(advisor|adviser)\b/i, 2],
  ],
  cancel_booking: [
    [/^\s*(cancel|reschedule|cancel\s+it|cancel\s+please|please\s+cancel)\s*[.!]*\s*$/i, 9],
    [/\b(cancel|reschedule|postpone|change)\s+(my\s+|the\s+)?(demo\s+|advisor\s+)?(call|booking|appointment|meeting|slot|demo)\b/i, 9],
    [/\b(call|booking|appointment|meeting)\s+(cancel|reschedule)\b/i, 9],
  ],
  account_balance: [
    [/\b(wallet|balance)\b/i, 4],
    [/\b(my|mera|meri|mere)\s+(account|wallet|balance|points)\b/i, 4],
    [/\bkitna\s+(paisa|paise|balance|cashback)\b|\b(paise|paisa|balance)\s+kitna\b/i, 5],
    [/\bhow\s+much\s+(money|cashback|balance)\s+(do\s+i\s+have|is\s+there)\b/i, 5],
  ],
  cashback_status: [
    [/\bcash\s*back\b/i, 3],
    [/\bcash\s*back\b.*\b(not|nahi|nahin|never|still|yet|pending|kab|when|where|status|credited|received|aaya|mila|aayega|milega|missing)\b/i, 5],
    [/\b(where|kab|kahan)\b.*\bcash\s*back\b/i, 5],
    [/\breward(s)?\s+(not|nahi)\b/i, 4],
  ],
  payout_status: [
    [/\b(withdraw(al)?|payout|pay\s*out|redeem\s+to\s+bank|transfer\s+to\s+bank|bank\s+transfer|upi\s+(transfer|payment|payout))\b/i, 5],
    [/\b(paise|paisa|money)\b.*\b(nahi|not|never)\b.*\b(aaye|aaya|received|credited|came|mila)\b/i, 4],
    [/\b(bank|upi)\b.*\b(not|nahi)\b.*\b(received|credited|aaya|aaye|mila)\b/i, 5],
    [/\bupi\b/i, 2],
  ],
  scan_help: [
    [/\b(scan|scanning|scanned)\b/i, 3],
    [/\bqr\b/i, 2],
    [/\b(qr|scan|code)\b.*\b(not\s+working|error|invalid|failed|fail|problem|issue|nahi\s+ho\s+raha|nahi\s+chal|already\s+(used|scanned)|expired)\b/i, 6],
    [/\b(camera|torn|damaged|faded|blurred|unreadable)\b/i, 2],
  ],
  how_it_works: [
    [/\bhow\s+(does|do|will|is)\s+(it|this|assured\s+rewards|scan\s*(&|and|n)\s*earn|the\s+app|cashback|this\s+app)\s+work/i, 7],
    [/\bscan\s*(&|and|n)\s*earn\b/i, 5],
    [/\bwhat\s+is\s+(assured\s+rewards|this\s+app|this)\b/i, 5],
    [/\b(kaise\s+kaam|kaise\s+kaam\s+karta|kaise\s+use|how\s+to\s+use|explain)\b/i, 4],
    [/\bhow\s+it\s+works\b/i, 6],
  ],
  brand_onboarding: [
    [/\b(i|we)\s+(run|own|have|manage|am\s+from|are\s+from|represent)\s+(a\s+|an\s+|the\s+)?(brand|company|business|d2c|fmcg|manufacturing|startup)\b/i, 8],
    [/\b(i'm|i\s+am|we're|we\s+are)\s+(a\s+|an\s+)?(brand|manufacturer|d2c\s+brand|business\s+owner|founder|marketer)\b/i, 8],
    [/\b(my|our)\s+(brand|company|products?|business)\b/i, 5],
    [/\b(campaigns?|onboard(ing)?|partner(ship)?s?|for\s+brands|brand\s+partner)\b/i, 4],
    [/\b(put|print|add)\s+(qr|qr\s+codes?)\s+(on|in)\b/i, 6],
    [/\b(loyalty\s+program|counterfeit|anti[\s-]?counterfeit|consumer\s+data|retarget)\b/i, 3],
  ],
  pricing: [
    [/\b(price|pricing|cost|costs|charges?|fees?|commission|rates?|plans?|kitna\s+lagega|kitne\s+ka|budget)\b/i, 4],
    [/\bhow\s+much\s+(does\s+it|will\s+it|do\s+you)\s+(cost|charge)\b/i, 7],
  ],
  redeem_store: [
    [/\b(gift\s*cards?|vouchers?|store|shop|shopping|redeem|redemption|amazon|flipkart|myntra|swiggy|zomato|coupon)\b/i, 5],
  ],
  sip_info: [
    [/\bsips?\b|\bsystematic\s+investment\b/i, 5],
    [/\bmutual\s*funds?\b|\bmfs?\b/i, 4],
    [/\b(nav|index\s+funds?|large[\s-]?cap|mid[\s-]?cap|small[\s-]?cap|flexi[\s-]?cap|debt\s+funds?|hybrid\s+funds?|direct\s+plan|regular\s+plan|expense\s+ratio|exit\s+load|step[\s-]?up)\b/i, 4],
    [/\b(sip|mutual\s*fund)\s+(kya|kaise)\b/i, 3],
  ],
  sip_calculation: [
    [/\b(calculate|calculator|calc|compute|estimate|projection|kitna\s+banega|kitna\s+milega|how\s+much\s+will\s+i\s+(get|have|make)|what\s+will\s+i\s+get)\b/i, 4],
    [/\bcalculate\s+my\s+sip\b|\bsip\s+calculator\b/i, 8],
  ],
  lumpsum: [
    [/\b(lump\s*sum|lumpsum|one[\s-]?time\s+investment|ek\s+baar|ek\s+saath|invest\s+once|one\s+shot)\b/i, 7],
  ],
  goal_planning: [
    [/\b(goal|goals|target|plan\s+for|planning\s+for|save\s+for|saving\s+for)\b/i, 4],
    [/\b(house|home|flat|car|bike|wedding|marriage|shaadi|ghar|gaadi|vacation|holiday|trip|child'?s?\s+education|children'?s?\s+education|higher\s+education|college|padhai|study\s+abroad|business\s+fund)\b/i, 4],
    [/\bplan\s+(a|my)\s+goal\b/i, 8],
  ],
  retirement: [
    [/\b(retire|retirement|retired|retiring|pension|after\s+60|budhapa|budhape|corpus)\b/i, 7],
  ],
  tax_saving: [
    [/\b(tax|taxes|80c|80\s*c|80d|elss|tax[\s-]?saving|tax[\s-]?saver|itr|deduction|old\s+regime|new\s+regime|ltcg|stcg|capital\s+gains?)\b/i, 6],
    [/\b(tax\s+bachana|tax\s+bachaye|tax\s+kaise\s+bachaye|कर\s+बचत|टैक्स)\b/i, 6],
  ],
  insurance: [
    [/\b(insurance|insure|term\s+plan|term\s+insurance|health\s+(cover|insurance|plan)|life\s+cover|mediclaim|bima|ulip|critical\s+illness|super\s+top[\s-]?up)\b/i, 7],
  ],
  risk_profile: [
    [/\brisk\s+(profile|appetite|tolerance|capacity|assessment|score)\b/i, 9],
    [/\b(my\s+risk|how\s+much\s+risk|kitna\s+risk|risk\s+kitna|am\s+i\s+(aggressive|conservative))\b/i, 7],
    [/\b(know|check|find)\s+my\s+risk\b/i, 9],
  ],
  savings_schemes: [
    [/\b(ppf|nps|epf|vpf|fd|fds|fixed\s+deposits?|rd|recurring\s+deposits?|sukanya|ssy|post\s+office|nsc|scss|kvp|sgb|sovereign\s+gold|gold\s+bonds?|bonds?|annuity)\b/i, 6],
  ],
  market_query: [
    [/\b(sensex|nifty|stock\s+market|share\s+market|stocks?|shares?|market\s+(crash|fall|today|outlook)|bull|bear|ipo|crypto|bitcoin)\b/i, 5],
    [/\b(which|best|top|good)\s+(mutual\s+)?(fund|funds|scheme|schemes|stock|stocks|share)\s*(should|to|for|is|kaunsa|konsa|buy|choose|pick|invest)?\b/i, 6],
    [/\b(kaunsa|konsa|kon\s+sa|kaun\s+sa)\s+(fund|scheme|stock|share)\b/i, 6],
    [/\bshould\s+i\s+(buy|sell|invest\s+in)\b/i, 5],
  ],
  complaint: [
    [/\b(complain|complaint|worst|fraud|scam|cheat(ed|ing)?|angry|disappointed|frustrat(ed|ing)|pathetic|useless|horrible|terrible|bekar|bakwas|ghatiya|chor|loot)\b/i, 6],
    [/\b(not\s+happy|very\s+bad|bad\s+service|no\s+response|nobody\s+(replies|responds|helps)|kab\s+tak|still\s+waiting|waiting\s+since)\b/i, 5],
    [/\b(refund|money\s+deducted|paise\s+kat|amount\s+deducted)\b/i, 4],
  ],
  thanks: [
    [/^\s*(thanks|thank\s*you|thank\s*u|thx|ty|tysm|shukriya|dhanyavad|dhanyawad|great|awesome|perfect|cool|nice|ok\s+thanks|okay\s+thanks|got\s+it|done|👍|🙏|धन्यवाद|शुक्रिया)[\s!.🙏👍]*$/i, 8],
    [/\b(thanks|thank\s+you|shukriya|dhanyavad)\b/i, 3],
  ],
  identity: [
    [/\b(are|r)\s+(you|u)\s+(a\s+|an\s+|the\s+)?(real|really|bot|robot|human|person|ai|machine|official|genuine|automated|chatbot)\b/i, 7],
    [/\b(is\s+this|am\s+i\s+(talking|chatting|speaking)\s+(to|with))\s+(a\s+|an\s+|the\s+)?(real|bot|robot|human|person|ai|machine|official|genuine|bajaj|assured)\b/i, 7],
    [/\b(who|what)\s+are\s+you\b|\b(aap|tum)\s+kaun\s+(ho|hain)\b|\bkya\s+(aap|tum)\s+(bot|robot|insaan|human|real|asli)\b/i, 7],
    [/\b(are\s+you|is\s+this)\s+(really\s+)?(bajaj|bajaj\s+capital|assured\s+rewards)\b/i, 8],
  ],
  off_topic: [
    [/\b(write|compose|draft)\s+(me\s+)?(an?\s+)?(essay|poem|story|song|letter|code|program|script|email|article|speech|lyrics)\b/i, 8],
    [/\b(python|javascript|java|c\+\+|html|css|sql|leetcode|algorithm|debug\s+my)\b/i, 5],
    [/\b(capital\s+of|who\s+won|cricket\s+score|ipl\s+score|weather|recipe|movie|joke|horoscope|translate\s+this|solve\s+this|homework|chatgpt|gemini)\b/i, 5],
  ],
};

// Education vertical ONLY (tenant.vertical === 'education'). Other tenants never evaluate these rules, so
// their classification is exactly what it was before the education vertical existed. Extra rules for shared
// intents are added to that intent's score; the education intents come after every shared intent (ties go
// to the first intent scored).
const EDUCATION_RULES = {
  book_call: [
    // free counselling sessions with the admissions team
    [/\b(book|schedule|fix|arrange|set\s+up|get)\s+(a\s+|an\s+|my\s+)?(free\s+)?counsel+ing(\s+(session|call|slot|appointment))?\b/i, 7],
    [/\b(talk|speak|consult|connect)\s+(me\s+)?(to|with)\s+(an?\s+|the\s+|your\s+|some\s+)?(admissions?\s+)?(counsell?ors?|counsel+ing\s+team|admissions?\s+(team|desk|office))\b/i, 7],
    [/\b(counsell?ors?|counsel+ing)\s+(call|session|se\s+baat|se\s+milna|chahiye|book|karwa\w*)\b|\bfree\s+counsel+ing\b/i, 6],
  ],
  cancel_booking: [
    [/\b(cancel|reschedule|postpone|change)\s+(my\s+|the\s+)?(counsel+ing\s+)?session\b/i, 9],
  ],
  identity: [
    // Shahani Group / its institutes - but not "is this TSIT course online?" (a course question).
    [/\b(are\s+(you|u)|r\s+u|is\s+this|am\s+i\s+(talking|chatting|speaking)\s+(to|with))\s+(really\s+|actually\s+|truly\s+)?(from\s+)?(the\s+)?(official\s+)?(shahani\s+group|shahani(?!\s+group)|tscfm|tsit)(?!('s)?\s+(course|courses|programmes?|programs?|campus|campuses|fees?|admissions?|diplomas?|degrees?|centres?|centers?|branch|placements?|students?|faculty))\b/i, 8],
    [/\b(shahani(\s+group)?|tscfm|tsit)\s+(ka|ki|ke)\s+(official|asli)\b|\b(official|asli)\s+(shahani(\s+group)?|tscfm|tsit)\b|\b(aap|tum)\s+(sach\s+mein\s+|asli\s+mein\s+|really\s+)?(shahani(\s+group)?|tscfm|tsit)\s+(se|ki|ka|ke)\s+(ho|hain|hai|official)\b/i, 7],
  ],
  course_info: [
    [/\b(courses?|programmes?|programs?|diplomas?|degrees?|certificates?|certifications?|speciali[sz]ations?|curriculum|syllabus)\b/i, 5],
    [/\b(which|what|kaunsa|konsa|kaun\s+sa|kon\s+sa|best|right|suitable|good)\s+(course|courses|programmes?|programs?|diploma|degree)\b/i, 4],
    [new RegExp(`\\b${EDU_SUBJECT}\\b`, 'i'), 3],
    [/\b(do\s+you\s+(offer|teach|run)|what\s+do\s+you\s+(offer|teach)|courses?\s+(after|for|in|on|available)|options?\s+after|what\s+can\s+i\s+(study|learn|do)\s+after|what\s+are\s+(the|my|his|her|our)\s+options)\b/i, 3],
    [/\b(online|offline|classroom|weekend|evening|part[\s-]?time|full[\s-]?time|hybrid)\s+(classes|class|batch|batches|course|courses|mode|option|options)\b|\bmode\s+of\s+(study|learning|classes)\b/i, 4],
    [/\b(tscfm|tsit)\b/i, 2],
    [/\b(learn|study|studies|padhna|padhai|seekhna|sikhna)\b/i, 2],
  ],
  eligibility: [
    [/\b(eligible|eligibility|qualify|criteria|pre-?requisites?)\b/i, 6],
    [/\b(after|post)\s+(10th|12th|class\s+1[02]|ssc|hsc|graduation|my\s+graduation|grad|b\.?com|bcom|b\.?sc|bsc|bba|bms|ba|diploma)\b|\b(10th|12th|graduation|b\.?com|bcom|diploma)\s+ke\s+baad\b/i, 4],
    [/\b(minimum\s+)?(percentage|percent|marks)\s+(required|needed|chahiye|kitne|kitna)\b|\bhow\s+(much|many)\s+(percentage|marks|percent)\b|\b(kitne|kitna)\s+(percent|percentage|marks)\b/i, 6],
    [/\b(can|could|may)\s+i\s+(join|apply|enrol+|enroll|get\s+admission|take\s+admission|do\s+(this|the|a|an)\s+(course|programme|program|diploma)|study)\b/i, 6],
    [/\b(age\s+(limit|criteria|bar)|max(imum)?\s+age|too\s+old)\b/i, 6],
    [/\b(join|admission|apply)\s+(kar|le)\s+(sakta|sakti|sakte)\b|\beligible\s+(hoon|hu|hun|hai|hain)\b|\bkya\s+(main|mai|me|mein)\b.*\b(join|admission|eligible)\b/i, 5],
    [/\b(commerce|science|arts|humanities|pcm|pcb)\s+(student|stream|background|se)\b|\b(from|in|with)\s+(a\s+)?(commerce|science|arts|humanities)\s+(stream|background)\b/i, 3],
    [/\b(requirements?|required\s+qualification)\b/i, 3],
  ],
  fees: [
    [/\b(fees?(?!\s+waivers?)|fee\s+structure|tuition|kitni\s+fees?)\b/i, 7],
    [/\b(course|programme|program|diploma|degree)\s+(cost|price|charges)\b|\bcost\s+of\s+(the\s+|this\s+|a\s+|an\s+)?(course|programme|program|diploma|degree|studying)\b/i, 7],
    [/\b(emi|instal+ments?|pay\s+in\s+(parts|instal+ments)|part\s+payment|payment\s+(plan|options?))\b/i, 3],
    [/\b(kitna\s+(lagega|kharcha)|kitne\s+(paise|rupaye)\s+(lagenge|lagte)|kharcha\s+kitna)\b/i, 5],
  ],
  admission_process: [
    [/\b(admissions?|enrol+(ment)?|enroll(ment)?|dakhila)\b/i, 5],
    [/\bhow\s+(to|do\s+i|can\s+i|should\s+i|do\s+we|can\s+we)\s+(apply|join|enrol+|enroll|get\s+admission|take\s+admission|get\s+in|register\s+for)\b/i, 8],
    [/\b(admission|application)\s+(process|procedure|steps?|forms?|kaise|dates?|deadlines?|status|criteria)\b|\b(documents?\s+(are\s+|is\s+)?(required|needed|list|chahiye)|(required|which|what)\s+documents?|entrance\s+(test|exam)|aptitude\s+test|selection\s+process|next\s+(batch|intake)|batch\s+(starts?|dates?|timings?))\b|\blast\s+date\s+(to|for)\s+(apply|applying|admission|application|registration|enrol)/i, 7],
    [/\bseats?\s+(available|left|availability|hai|hain|bachi|khali)\b|\bavailability\s+of\s+seats\b/i, 6],
    [/\b(i\s+want\s+to|i'd\s+like\s+to|i\s+wish\s+to|ready\s+to|want\s+to|planning\s+to)\s+(join|enrol+|enroll|apply|take\s+admission|get\s+admission)\b/i, 7],
    [/\b(apply|applying)\s+(for|to|online|now|kaise|karna|karu|karun)\b|\b(admission\s+(lena|chahiye|milega|kab)|join\s+karna|apply\s+kaise|form\s+kaise|form\s+kab)\b/i, 5],
  ],
  campus_info: [
    [/\b(campus|campuses|hostels?|accommodation)\b/i, 6],
    [/\b(where\s+(is|are)|kahan\s+(hai|hain|par|pe))\b.*\b(campus|college|institute|centre|center|branch|tscfm|tsit|classes)\b|\b(campus|college|institute|centre|center|branch|tscfm|tsit|classes)\b.*\b(kahan|where)\b/i, 7],
    [/\b(centres?|centers?|branch(es)?|locations?|address|located|nearest|near\s+me)\b/i, 3],
  ],
  placements: [
    [/\b(placements?|recruiters?|recruitment|hiring\s+partners?|internships?)\b/i, 7],
    [/\b(job|jobs|naukri)\s+(after|guarantee|guaranteed|assistance|support|opportunit(y|ies)|prospects|milegi|milega|mil\s+jayegi|lagegi)\b|\b(get|getting)\s+(a\s+)?job\s+after\b/i, 6],
    [/\b(average|highest|starting|expected)\s+(salary|package|ctc)\b|\b(salary|package)\s+(after|kitna|kitni|milega|milegi)\b|\blpa\b/i, 6],
    [/\b(companies\s+(visit|hire|recruit|come)|which\s+companies|top\s+companies)\b/i, 5],
    [/\b(placement|job|naukri)\s+(milega|milegi|hai|hota|hoti|milta|milti)\b/i, 4],
  ],
  scholarships: [
    [/\b(scholarships?|fee\s+waivers?|freeships?|bursary|financial\s+(aid|assistance|help)|stipend)\b/i, 7],
    [/\bfee\s+waivers?\b/i, 3],
    [/\b(education(al)?\s+loans?|student\s+loans?|study\s+loans?|loans?\s+for\s+(the\s+)?(fees?|course|courses|education|studies|studying))\b/i, 7],
    [/\b(discounts?|concessions?|early[\s-]?bird)\b/i, 3],
  ],
  career_guidance: [
    [/\bcareers?\s+(guidance|counsell?ing|advice|options?|paths?|choices?|planning|scope|prospects|opportunit(y|ies)|change|switch|growth|kaise|in)\b/i, 6],
    [/\b(which|what|best|right|good)\s+(career|careers|field|stream|line|profession)\b|\bwhat\s+should\s+i\s+(study|pursue|choose|do\s+after)\b/i, 6],
    [/\b(confused|unsure|not\s+sure|don'?t\s+know|no\s+idea)\b.*\b(career|course|stream|field|what\s+to\s+(do|study|choose|pursue))\b/i, 6],
    [new RegExp(`\\b(scope|future|demand)\\s+(of|in|for)\\s+(the\\s+|a\\s+)?${EDU_SUBJECT}\\b`, 'i'), 6],
    [/\b(kya\s+(padhu|padhun|padhna\s+chahiye)|kaunsa\s+field|konsa\s+field|kaun\s+sa\s+field|career\s+banana|(10th|12th|graduation)\s+ke\s+baad\s+kya)\b/i, 5],
    [/\bcareers?\b/i, 2],
  ],
};

const GREETING_RE =
  /^\s*(hi+|hello+|hey+|hii+|helo|hlo|namaste|namaskar|namaskaar|pranam|salaam|good\s+(morning|afternoon|evening|day)|hola|yo|sup|start|menu|help)\b/i;
// JS \b is ASCII-only, so Devanagari keywords are matched without word boundaries.
const DEVANAGARI_GREETING_RE = /^\s*(नमस्ते|नमस्कार|प्रणाम|हेलो|हैलो)/;

// Devanagari keyword rules (no \b): [intent, regex, weight]
const DEVANAGARI_RULES = [
  ['tax_saving', /टैक्स|कर\s*बचत|आयकर/, 6],
  ['sip_info', /एसआईपी|म्यूचुअल\s*फ़?फंड|म्यूचुअल\s*फ़ंड/, 5],
  ['insurance', /बीमा|इंश्योरेंस|इन्श्योरेंस/, 7],
  ['retirement', /रिटायरमेंट|सेवानिवृत्ति|पेंशन|बुढ़ापे/, 7],
  ['risk_profile', /जोखिम/, 7],
  ['goal_planning', /लक्ष्य|शादी|पढ़ाई|घर\s*(खरीद|लेना)/, 4],
  ['savings_schemes', /पीपीएफ|एफडी|सुकन्या|डाकघर|पोस्ट\s*ऑफिस/, 6],
  ['book_call', /सलाहकार|एडवाइजर|कॉल\s*(करें|करो|कीजिए|कीजिये)/, 6],
  ['cashback_status', /कैशबैक/, 4],
  ['account_balance', /वॉलेट|बैलेंस/, 4],
  ['payout_status', /निकासी|बैंक\s*में\s*नहीं/, 4],
  ['identity', /(आप|तुम)\s*कौन|क्या\s*(आप|तुम)\s*(बॉट|इंसान|असली)/, 7],
];

// Education vertical ONLY - see EDUCATION_RULES.
const EDUCATION_DEVANAGARI_RULES = [
  ['course_info', /कोर्स|पाठ्यक्रम|डिप्लोमा|डिग्री/, 5],
  ['fees', /फ़ीस|फीस|शुल्क/, 7],
  ['admission_process', /एडमिशन|दाखिला|प्रवेश|आवेदन/, 6],
  ['eligibility', /योग्यता|पात्रता|एलिजिबिलिटी/, 6],
  ['placements', /प्लेसमेंट|सैलरी\s*पैकेज/, 7],
  ['scholarships', /स्कॉलरशिप|छात्रवृत्ति|एजुकेशन\s*लोन|शिक्षा\s*ऋण/, 7],
  ['career_guidance', /करियर|कैरियर/, 5],
  ['campus_info', /कैंपस|कैम्पस|हॉस्टल/, 6],
];

// Intent order (= tie order) and rule lists for the education vertical: every shared intent first, with its
// education-only rules appended, then the education intents.
const EDUCATION_RULE_LIST = [...new Set([...Object.keys(RULES), ...Object.keys(EDUCATION_RULES)])].map((intent) => [
  intent,
  [...(RULES[intent] || []), ...(EDUCATION_RULES[intent] || [])],
]);
const EDUCATION_DEVANAGARI_LIST = [...DEVANAGARI_RULES, ...EDUCATION_DEVANAGARI_RULES];

function scoreRules(text, education = false) {
  const scores = {};
  for (const [intent, rules] of education ? EDUCATION_RULE_LIST : Object.entries(RULES)) {
    let s = 0;
    for (const [re, w] of rules) if (re.test(text)) s += w;
    if (s > 0) scores[intent] = s;
  }
  for (const [intent, re, w] of education ? EDUCATION_DEVANAGARI_LIST : DEVANAGARI_RULES) {
    if (re.test(text)) scores[intent] = (scores[intent] || 0) + w;
  }
  return scores;
}

function isGreetingOnly(text, tenant) {
  const t = String(text || '').trim();
  const re = GREETING_RE.test(t) ? GREETING_RE : DEVANAGARI_GREETING_RE.test(t) ? DEVANAGARI_GREETING_RE : null;
  if (!re) return false;
  let rest = t.replace(re, '').toLowerCase();
  const names = tenant ? [tenant.name, tenant.shortName, tenant.assistantName, ...(tenant.whatsapp.switchKeywords || [])] : [];
  for (const n of names) rest = rest.split(String(n).toLowerCase()).join(' ');
  rest = rest
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\b(there|team|ji|sir|madam|mam|all|everyone|again|bot|ria|arth|how\s+are\s+you|kaise\s+ho|kya\s+haal|demo|please|pls)\b/gi, ' ')
    .replace(/जी|सर|आप\s*कैसे\s*हैं/g, ' ');
  return rest.trim().split(/\s+/).filter(Boolean).length === 0;
}

/**
 * @param {string} text
 * @param {object|null} tenant
 * @param {{ interactive?: {id,title}|null, hasEntities?: boolean }} [opts]
 * @returns {string} intent key
 */
function classifyIntent(text, tenant, opts = {}) {
  // Everything education-specific is gated on this flag: for every other tenant (and no tenant) this
  // function behaves exactly as it did before the education vertical was added.
  const education = Boolean(tenant && tenant.vertical === 'education');
  const interactive = opts.interactive || null;
  if (interactive && typeof interactive.id === 'string') {
    if (interactive.id.startsWith('slot_')) return 'slot_selection';
    const m = /^fb_intent_([a-z_]+)$/.exec(interactive.id);
    if (m && INTENT_LABELS[m[1]] && (education || !EDUCATION_INTENTS.has(m[1]))) return m[1];
  }
  const raw = String(text || '').trim();
  if (!raw) return 'other';
  const opt = detectOptCommand(raw);
  if (opt) return opt;
  if (isGreetingOnly(raw, tenant)) return 'greeting';

  const scores = scoreRules(raw, education);
  const entities = extractEntities(raw);
  const hasAmount = entities.amounts.length > 0;

  // Calculation intents need numbers (or an explicit "calculate").
  if (scores.sip_info && (hasAmount || scores.sip_calculation)) scores.sip_calculation = (scores.sip_calculation || 0) + scores.sip_info + 3;
  if (scores.sip_calculation && !scores.sip_info && !hasAmount && !/sip/i.test(raw)) scores.sip_calculation -= 2;
  if (scores.lumpsum && hasAmount) scores.lumpsum += 2;
  if (scores.goal_planning && hasAmount) scores.goal_planning += 2;
  if (scores.retirement && scores.goal_planning) scores.goal_planning -= 3;
  if (scores.tax_saving && scores.sip_info && /\belss\b/i.test(raw)) scores.sip_info -= 3;
  if (scores.market_query && /\b(which|best|kaunsa|konsa)\b/i.test(raw)) scores.market_query += 2;
  if (scores.cashback_status && scores.account_balance && /\bbalance|wallet\b/i.test(raw)) scores.account_balance += 2;
  if (scores.payout_status && scores.cashback_status && /\b(withdraw|payout|bank|upi)\b/i.test(raw)) scores.payout_status += 2;
  if (scores.pricing && scores.brand_onboarding) scores.pricing += 1;
  if (scores.book_call && scores.brand_onboarding && /\bdemo\b/i.test(raw)) scores.book_call += 2;
  if (scores.human_agent && scores.book_call && /\b(advisor|adviser|expert|planner)\b/i.test(raw)) scores.human_agent -= 6;

  const vertical = tenant ? tenant.vertical : null;
  if (education) {
    // "Talk to a counsellor" is a counselling session, like "talk to an advisor".
    if (scores.human_agent && scores.book_call && /\bcounsel+(or|ors|ing)\b/i.test(raw)) scores.human_agent -= 6;
    // "How much does it cost?" / "kitna lagega" are fee questions here.
    if (scores.pricing) scores.fees = (scores.fees || 0) + scores.pricing;
    // ...but "I want a refund of my fees" is a complaint (or a refund-policy question), not a fee question.
    if (scores.complaint && /\brefund\b|paise\s+wapas|money\s+back/i.test(raw)) scores.complaint = Math.max(scores.complaint + 4, (scores.fees || 0) + 1);
    // The fees / eligibility / ... *of a course* is a question about that aspect, not about courses in general.
    if (scores.course_info) {
      for (const k of ['fees', 'eligibility', 'admission_process', 'campus_info', 'placements', 'scholarships']) if (scores[k]) scores[k] += 3;
    }
    // Python, coding or data courses are course questions, not off-topic coding requests.
    if (scores.off_topic && (scores.course_info || scores.career_guidance) && !/\b(write|compose|draft|debug|solve|homework|essay)\b/i.test(raw)) {
      scores.off_topic = Math.max(0, scores.off_topic - 5);
    }
  }
  let best = 'other';
  let bestScore = 0;
  for (const [intent, s0] of Object.entries(scores)) {
    let s = s0;
    if (vertical === 'wealth' && REWARDS_INTENTS.has(intent)) s *= 0.6;
    if (vertical === 'rewards' && WEALTH_INTENTS.has(intent)) s *= 0.6;
    if (education && (REWARDS_INTENTS.has(intent) || WEALTH_INTENTS.has(intent))) s *= 0.6;
    if (s > bestScore) {
      best = intent;
      bestScore = s;
    }
  }
  if (bestScore < 2) {
    if (GREETING_RE.test(raw) && raw.split(/\s+/).length <= 6) return 'greeting';
    return 'other';
  }
  return best;
}

// ------------------------------------------------------------------ entities

const UNIT_MULTIPLIERS = [
  [/^(k|thousand|thousands|hazaa?r|hajaa?r|hzr)$/i, 1e3],
  [/^(l|lk|lkh|lac|lacs|lakh|lakhs|lakhs?)$/i, 1e5],
  [/^(cr|crs|crore|crores|cror|karod|karor)$/i, 1e7],
  [/^(m|mn|million|millions)$/i, 1e6],
];

function unitMultiplier(unit) {
  if (!unit) return 1;
  for (const [re, mult] of UNIT_MULTIPLIERS) if (re.test(unit)) return mult;
  return 1;
}

/** Parses a single amount expression: "5k", "₹5,000", "1.5 lakh", "2cr" -> number | null */
function parseAmount(str) {
  const m = /(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*([a-z]+)?/i.exec(String(str || '').replace(/₹|rs\.?|inr/gi, ' '));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return n * unitMultiplier(m[2]);
}

const NUMBER_RE =
  /(₹|rs\.?|inr|rupees?)?\s*(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(k|thousands?|hazaa?r|hajaa?r|hzr|lakhs?|lacs?|lkh|lk|l|crores?|crs|cr|cror|karod|karor|millions?|mn|m)?(?![\p{L}\d])/giu;

/**
 * @returns {{ amounts:number[], monthly:boolean, years:number|null, percent:number|null, age:number|null,
 *             retirementAge:number|null, stepUpPct:number|null }}
 */
function extractEntities(text) {
  const s = String(text || '');
  const lower = s.toLowerCase();
  const out = { amounts: [], monthly: false, years: null, percent: null, age: null, retirementAge: null, stepUpPct: null };
  out.monthly = /\b(per\s+month|a\s+month|monthly|every\s+month|each\s+month|\/\s*month|\/\s*mo\b|p\.?\s?m\.?\b|har\s+mahin[ae]|mahin[ae]\s+ka|mahin[ae]\s+ke|prati\s+maah|sip\s+of|monthly\s+sip)\b/i.test(lower);
  let m;
  NUMBER_RE.lastIndex = 0;
  while ((m = NUMBER_RE.exec(s)) !== null) {
    const [full, currency, numStr, unit] = m;
    const value = Number(numStr.replace(/,/g, ''));
    if (!Number.isFinite(value)) continue;
    const before = lower.slice(Math.max(0, m.index - 24), m.index);
    const after = lower.slice(m.index + full.length, m.index + full.length + 16);
    if (/^\s*(%|percent|pct|per\s*cent|p\.?a\.?\s*%)/.test(after) || /^%/.test(after)) {
      if (/step[\s-]?up|increase|badhao|top[\s-]?up/.test(before + after)) out.stepUpPct = value;
      else if (out.percent == null) out.percent = value;
      continue;
    }
    // "32 years old", "30 saal ka hoon" are ages; "15 saal ke liye" / "15 saal ka SIP" are durations.
    if (/^\s*(years?\s+old|yrs?\s+old|saal\s+(ka|ki|ke)\s+(hoon|hu|hun|hai|hain|ho)\b)/.test(after) && !unit) {
      if (value >= 10 && value <= 100) out.age = value;
      continue;
    }
    if (/^\s*(years?|yrs?|yr|y\b|saal|sal\b|varsh|baras)/.test(after) && !unit && !currency) {
      if (/(age|aged|umar|umr)\s*(is|of|:)?\s*$/.test(before) && value >= 10 && value <= 100) out.age = value;
      else if (out.years == null && value > 0 && value <= 60) out.years = value;
      continue;
    }
    if (/^\s*(months?|mahin[ae]|mo\b)/.test(after) && !unit && !currency) {
      if (out.years == null && value > 0 && value <= 720) out.years = Math.round((value / 12) * 10) / 10;
      continue;
    }
    if (/(retire|retirement|retiring)\s*(at|by|at\s+age|age|ki\s+age)?\s*(of\s*)?$/.test(before) && !unit && !currency && value >= 35 && value <= 80) {
      out.retirementAge = value;
      continue;
    }
    if (/(age|aged|umar|umr)\s*(is|of|:)?\s*$/.test(before) && !unit && !currency && value >= 10 && value <= 100) {
      out.age = value;
      continue;
    }
    if (/\b(i\s+am|i'm|im|main|mai|me)\s*$/.test(before) && !unit && !currency && value >= 16 && value <= 90) {
      out.age = value;
      continue;
    }
    const amount = value * unitMultiplier(unit);
    if (!currency && !unit && amount < 100) continue; // bare small numbers are not money
    out.amounts.push(amount);
  }
  return out;
}

module.exports = {
  classifyIntent,
  INTENT_LABELS,
  REWARDS_INTENTS,
  WEALTH_INTENTS,
  EDUCATION_INTENTS,
  extractEntities,
  parseAmount,
  isGreetingOnly,
};
