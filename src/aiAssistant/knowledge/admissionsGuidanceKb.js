"use strict";

/**
 * General admissions and career guidance for the Shahani Group concept demo ("Disha").
 * Doc shape: docs/ai-whatsapp-assistant/ARCHITECTURE.md §6.3. Ids are prefixed `ag-`.
 *
 * Evergreen, NOT institute-specific: written the way a careful, honest counsellor would explain
 * things. Deliberately contains no salary figures, statistics, rates, limits or legal/tax/regulatory
 * specifics, and never implies guaranteed admission, placement, scholarship or salary. Institute
 * facts (TSCFM, TSIT) live in shahaniGroupKb.js. Content is plain text for WhatsApp, each doc under
 * 900 characters so search_knowledge_base returns it whole.
 */

const AS_OF = "2026-12";
const SOURCE = "General admissions guidance (not institute-specific)";
const text = (...parts) => parts.join("\n");

module.exports = [
  // ---------------------------------------------------------------------------
  // Choosing a course
  // ---------------------------------------------------------------------------
  {
    id: "ag-choosing-a-course",
    title: "How to choose the right course",
    category: "Choosing a Course",
    tags: ["which course suits me", "which course", "konsa course", "konsa course lu", "course selection", "how to choose course", "best course for me", "right course", "career choice", "confused about career", "kya karu", "career guidance"],
    content: text(
      "A simple way to shortlist a course:",
      "• Interests: what do you enjoy doing for hours: creating, analysing, talking to people, building things?",
      "• Aptitude: what are you good at? Aptitude or interest tests and honest feedback from teachers help.",
      "• Career path: look at the jobs the course leads to and what people in those jobs do every day.",
      "• Qualification: degree, diploma or certificate? Check who awards it and whether it fits your plans (further study, jobs, abroad).",
      "• Budget: the total cost, not just the first instalment, plus loan or EMI options.",
      "• Location and schedule: commute, full-time or weekend, and whether you can study alongside college or a job.",
      "• Proof: ask for the syllabus, faculty details and what placement support includes, and talk to current students if you can.",
      "",
      "A counselling session helps you compare two or three options side by side."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-after-12th-options",
    title: "Options after 12th: how to think about them",
    category: "Choosing a Course",
    tags: ["after 12th", "12th ke baad", "12th ke baad kya kare", "career after 12th", "commerce ke baad", "arts ke baad", "science ke baad", "options after hsc", "degree or skill course", "after 10th", "gap year"],
    content: text(
      "After 12th, the main paths are:",
      "• A 3-4 year bachelor's degree, the usual base for further study and many careers",
      "• A diploma or a shorter skill-focused certificate, for faster job-readiness in one field",
      "• A degree plus a short skill course alongside it, which many students do",
      "",
      "Your stream matters, but perhaps less than you think: some courses in management, digital marketing, design, animation and AI accept students from any stream, while others need specific subjects (often maths for technical courses). Always check each course's eligibility.",
      "",
      "How to decide: shortlist two or three fields you enjoy, look at the jobs they lead to, and compare duration, total cost, recognition and the practical work involved. Talking to a counsellor and to people already working in those fields helps."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-degree-vs-diploma-vs-certificate",
    title: "Degree vs PG diploma vs certificate: what's the difference?",
    category: "Choosing a Course",
    tags: ["degree vs diploma", "diploma vs certificate", "pg diploma", "pgdm", "certificate course", "degree or diploma", "which is better", "recognised course", "is it valid", "kya fark hai", "difference", "qualification types"],
    content: text(
      "In general terms in India:",
      "• Degree (e.g. B.Sc., BBA, MBA): awarded by a university, or by an institution authorised to award degrees. A bachelor's usually takes 3-4 years and a master's about 2 years. Further study and many formal job requirements generally ask for a degree.",
      "• Diploma or PG diploma: may be awarded by a university or by an institute. Its value depends on the awarding body, its approvals and how employers in your field view it.",
      "• Certificate course: usually shorter and skill-focused, issued by the training institute or a certifying body. Good for job-ready skills or upskilling, but it is not a degree.",
      "",
      "What matters most: check exactly who awards the qualification and how it is recognised for your goal (higher study, government jobs, work abroad) before you pay."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-counselling-questions",
    title: "Questions to ask in a counselling session",
    category: "Choosing a Course",
    tags: ["questions to ask", "counselling session", "what to ask counsellor", "admission questions", "before admission", "checklist", "kya puchna chahiye", "counselling call", "campus visit"],
    content: text(
      "Useful questions to ask the admissions counsellor:",
      "• Eligibility: am I eligible with my marks and stream? Is there a test or interview?",
      "• Qualification: is it a degree, diploma or certificate, who awards it, and how is it recognised?",
      "• Schedule: start date, class timings, full-time or weekend, attendance rules",
      "• Fees: the total cost with a break-up, instalment dates, EMI or loan options, any extra charges (exams, software, materials)",
      "• Refunds: what is the refund policy, in writing?",
      "• Learning: who teaches, how much is practical, and what projects or portfolio will I finish with?",
      "• Careers: what does placement support include, and which roles have recent students moved into?",
      "• Campus: where exactly are classes held, and can I visit before paying?",
      "",
      "Write the answers down, and get key commitments by email."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-study-modes",
    title: "Classroom, weekend, online or blended: choosing a study mode",
    category: "Choosing a Course",
    tags: ["online vs offline", "weekend classes", "part time", "full time", "distance learning", "hybrid", "blended learning", "classroom", "study while working", "job ke saath padhai", "evening classes"],
    content: text(
      "How the common formats compare:",
      "• Full-time classroom: the most structure, peer learning and faculty contact; hardest to combine with a job.",
      "• Weekend or part-time: fits around work or college, but needs steady self-discipline over a longer period.",
      "• Online: flexible and saves commuting; works best if you are self-motivated and the course includes live interaction and feedback.",
      "• Blended: a mix of online and in-person sessions.",
      "",
      "For practical fields such as animation, design or coding, regular hands-on practice with feedback matters, whatever the format.",
      "",
      "Check whether the mode changes the qualification you receive, what the batch timings are, and what help is available if you miss a class."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-pathway-programmes",
    title: "Pathway and top-up programmes to foreign degrees: what to check",
    category: "Choosing a Course",
    tags: ["top up", "top-up degree", "pathway programme", "uk degree", "foreign degree", "study abroad", "international mba", "global mba", "videsh degree", "twinning programme"],
    content: text(
      "Some programmes let you study the first part in India and finish with a foreign university (a pathway or 'top-up'). Before you join, ask:",
      "• Which institution awards the final degree, and what do I get if I stop after the first stage?",
      "• Where is the top-up stage studied: in India, online or abroad? Would it need travel or a visa?",
      "• What is the total cost, including the final stage, exams and any travel?",
      "• What are the entry conditions for the final stage (marks, experience, English requirements)?",
      "• How is the final qualification recognised for your goals in India and abroad?",
      "",
      "Get the full pathway, costs and conditions in writing before you pay."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Career guidance by field
  // ---------------------------------------------------------------------------
  {
    id: "ag-careers-animation-vfx-gaming",
    title: "Careers in animation, VFX and gaming",
    category: "Career Guidance",
    tags: ["animation career", "vfx career", "gaming career", "animation scope", "vfx jobs", "game artist", "3d artist", "animator", "compositor", "animation mein career", "is animation a good career", "showreel", "demo reel", "portfolio", "freelancing"],
    content: text(
      "Animation, VFX and gaming studios hire for many specialist roles, for example:",
      "• 3D modeller, texturing or look-development artist, rigger, animator, lighting artist",
      "• Compositor, rotoscopy/paint artist, matchmove artist, FX artist",
      "• Motion graphics designer, video editor",
      "• Game environment or character artist, concept artist",
      "Work comes from films, web series, TV, advertising, games and e-learning.",
      "",
      "Why the showreel matters: studios usually judge your demo reel or portfolio more than your marks. Keep it short, put your best shot first, and show the specialisation you want.",
      "",
      "Tips: practise regularly outside class, build art basics (observation, composition, lighting), and be open to entry-level or freelance work at first. Ask any institute which software, projects and portfolio reviews its course includes."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-careers-ai-data",
    title: "Careers in AI and data",
    category: "Career Guidance",
    tags: ["ai career", "data science career", "ai jobs", "machine learning jobs", "data analyst", "ai engineer", "ai mein career", "scope of ai", "is ai a good career", "python", "power bi", "automation jobs", "ai/ml", "will ai take jobs"],
    content: text(
      "AI and data work spans several kinds of roles, for example:",
      "• Data or business analyst, MIS or reporting analyst (Excel, SQL, Power BI)",
      "• Machine learning or AI engineer, data scientist (Python, statistics, ML)",
      "• Automation or RPA developer, AI operations roles",
      "• Roles that use AI inside other fields: marketing, finance, HR, design",
      "",
      "What helps:",
      "• Strong basics: logic, maths and statistics, programming (usually Python) and clear communication",
      "• A portfolio of real projects (for example on GitHub) that shows how you solved a problem",
      "• Continuous learning, as tools change quickly",
      "• Responsible use of data: privacy, accuracy and checking AI outputs",
      "",
      "Many people start in analyst or support roles and grow with experience. Ask any institute how much hands-on project work its course includes."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-careers-banking-finance",
    title: "Careers in banking, finance and wealth management",
    category: "Career Guidance",
    tags: ["banking career", "bank job", "finance career", "wealth management career", "investment banking career", "bfsi jobs", "bank mein job kaise milegi", "relationship manager", "commerce career", "insurance jobs", "finance jobs"],
    content: text(
      "Banking, financial services and insurance (BFSI) roles include, for example:",
      "• Customer-facing: relationship manager, personal banker, sales of loans, insurance or investments",
      "• Operations and support: branch and back-office operations, KYC, credit processing",
      "• Analysis: credit analyst, financial analyst, research, risk",
      "• Wealth management: advising clients on investments, usually alongside senior advisors",
      "• Investment banking: deals, capital raising and related analysis, mainly in larger cities",
      "",
      "What helps: comfort with numbers, clear communication, honesty, product knowledge and customer service. Some roles need specific industry certifications, so ask which ones a course prepares you for.",
      "",
      "Many people start in sales or operations roles and move up with experience and further study."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-careers-digital-marketing",
    title: "Careers in digital marketing",
    category: "Career Guidance",
    tags: ["digital marketing career", "digital marketing jobs", "social media manager", "seo", "performance marketing", "content marketing", "digital marketing scope", "is digital marketing a good career", "marketing career", "freelancing"],
    content: text(
      "Digital marketing roles include, for example:",
      "• Social media executive or manager, content writer or creator",
      "• SEO (search engine optimisation) executive",
      "• Performance or paid-ads executive (search and social ads)",
      "• Email, CRM and marketing-automation roles",
      "• Marketing analytics and reporting",
      "Work is available in agencies, in-house brand teams, start-ups and as a freelancer.",
      "",
      "What helps:",
      "• A portfolio: campaigns, social pages or a blog you ran, with results you can explain",
      "• Platform knowledge and willingness to keep learning, since tools change fast",
      "• Writing, creativity and comfort with data",
      "",
      "When comparing courses, check how much live-project or internship work is included and which tools you will practise on."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-careers-design-ui-ux-video",
    title: "Careers in graphic design, UI/UX and video editing",
    category: "Career Guidance",
    tags: ["graphic design career", "ui ux career", "ux designer", "video editor career", "designer jobs", "freelance designer", "design scope", "content creator", "youtube editor", "will ai replace designers", "design portfolio"],
    content: text(
      "Design and video roles include, for example:",
      "• Graphic designer, visual or brand designer, social media designer",
      "• UI designer, UX designer or researcher, product designer",
      "• Video editor, motion graphics artist, content creator",
      "Work is available in agencies, brands, media houses, start-ups and as a freelancer.",
      "",
      "What helps:",
      "• A portfolio that shows your thinking, not just final images: the brief, your process and the result",
      "• Fundamentals (layout, typography, colour, storytelling) matter more than any single software",
      "• For UX: understanding users, research and testing",
      "",
      "AI tools are speeding up some tasks, so pair tool skills with judgement, creativity and communication. Ask any institute how many portfolio projects its course includes."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-careers-management-mba",
    title: "Management (MBA) careers and when work experience helps",
    category: "Career Guidance",
    tags: ["mba career", "mba scope", "mba after graduation", "mba for freshers", "work experience before mba", "is mba worth it", "which mba specialisation", "mba jobs", "mba ke baad job", "executive mba", "fresher mba"],
    content: text(
      "An MBA can lead to roles in marketing and sales, finance, HR, operations, business analysis, consulting or your own business. The specialisation you choose shapes your first roles.",
      "",
      "Straight after graduation, or work first?",
      "• Going straight keeps momentum and suits people who are clear about their goals.",
      "• A few years of work first often helps you choose a specialisation, contribute more in class and connect learning to real situations.",
      "• Executive MBAs are designed for working professionals and often ask for experience.",
      "",
      "Before choosing an MBA, check:",
      "• Who awards the degree and how it is recognised",
      "• Specialisations actually offered in your batch",
      "• Total cost against your budget and career plans",
      "• What placement support includes, and recent roles students moved into",
      "• Full-time or weekend formats if you are working"
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-placement-assistance-meaning",
    title: "What 'placement assistance' usually means",
    category: "Career Guidance",
    tags: ["placement assistance", "100% placement", "placement guarantee", "job guarantee", "guaranteed job", "placement support", "placement record", "placement milega", "job pakki", "campus placement"],
    content: text(
      "'Placement assistance' or 'placement support' usually means help to get a job, such as:",
      "• Resume and portfolio reviews, mock interviews, soft-skills training",
      "• Sharing job openings or arranging interviews with employers",
      "• Internships or live projects in some courses",
      "",
      "It is not the same as a guaranteed job. Getting hired still depends on your skills, portfolio, interview performance and the job market. Be cautious of anyone promising a guaranteed job or salary.",
      "",
      "Good questions to ask:",
      "• What exactly does support include, and for how long after the course?",
      "• Which roles and employers did recent students of this specific course join?",
      "• Are there conditions, such as attendance or passing assessments?",
      "",
      "Company logos on a website do not by themselves mean those companies hire from that course."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Admission process, money and safety
  // ---------------------------------------------------------------------------
  {
    id: "ag-documents-for-admission",
    title: "Documents commonly asked for at admission (India)",
    category: "Admission Process",
    tags: ["documents required", "required documents", "documents kya chahiye", "admission documents", "documents list", "marksheet", "leaving certificate", "migration certificate", "id proof", "photo", "transfer certificate", "certificates needed", "kagaz"],
    content: text(
      "Institutes in India commonly ask for some of these at admission (the exact list varies):",
      "• 10th and 12th marksheets and passing certificates",
      "• Graduation marksheets or degree certificate, for PG and MBA programmes",
      "• School or college leaving certificate (transfer certificate)",
      "• Migration certificate, if you studied under a different board or university",
      "• A government photo ID and address proof",
      "• Recent passport-size photographs",
      "• Category or other certificates, if applicable",
      "• Work experience letters, for executive programmes",
      "",
      "The admissions office confirms the exact list for your course.",
      "",
      "Never share documents, ID numbers or marksheets in a WhatsApp chat. Submit them only through the official admissions process."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-entrance-direct-admission",
    title: "Entrance exams vs direct admission",
    category: "Admission Process",
    tags: ["entrance exam", "without entrance exam", "direct admission", "mba without cat", "admission test", "interview", "cet", "is direct admission valid", "bina exam admission", "selection process"],
    content: text(
      "Institutes select students in different ways: national or state entrance exams, their own aptitude tests, interviews, or direct admission based on eligibility.",
      "",
      "• Whether a course has an entrance exam does not by itself tell you its value. What matters is who awards the qualification, how it is recognised, the teaching quality and the outcomes of past students.",
      "• For degrees, check the awarding university's recognition on official regulator or university websites.",
      "• Some admissions use an interview or counselling round to check fit; be ready to explain your goals.",
      "",
      "Ask the admissions team to explain the selection steps and timelines for your course."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-education-loans-emi",
    title: "Education loans and EMI: the basics",
    category: "Fees & Finance",
    tags: ["education loan", "student loan", "loan kaise milega", "emi", "emi option", "0% emi", "no cost emi", "instalments", "fee financing", "bank loan for course", "co-applicant", "padhai ke liye loan"],
    content: text(
      "Ways families commonly pay for a course:",
      "• Instalments directly with the institute: the fee is split across dates, usually without a lender.",
      "• EMI through a lending partner: a loan arrangement. Even when promoted as low- or no-cost, check for processing fees, interest and other conditions.",
      "• Education loans from banks or finance companies: these often need a co-applicant (usually a parent), the admission letter and the fee structure. Interest, repayment start and paperwork vary by lender.",
      "",
      "Tips:",
      "• Compare the total amount you will repay, not only the monthly EMI.",
      "• Read the agreement before signing, and ask what happens if the student leaves the course.",
      "• Borrow only what you need, and keep every receipt.",
      "",
      "The institute's admissions team can explain which payment options apply to your course."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-scholarships-basics",
    title: "Scholarships: the basics",
    category: "Fees & Finance",
    tags: ["scholarship", "scholarship kaise milega", "merit scholarship", "need based scholarship", "government scholarship", "fee waiver", "financial aid", "scholarship eligibility", "fee concession", "free education"],
    content: text(
      "Common kinds of scholarships:",
      "• Institute scholarships: set by the institute, often based on merit, a scholarship test, early application or financial need",
      "• Government scholarships: central and state schemes with their own eligibility rules, portals and deadlines",
      "• Private and trust scholarships: from foundations, companies (CSR) and community trusts",
      "",
      "Questions to ask:",
      "• What are the criteria, and how much could I get?",
      "• Is it a fee reduction or a cash award? One-time or every year?",
      "• Do I need to keep certain marks or attendance to retain it?",
      "• What is the deadline, and which documents are needed?",
      "",
      "Get the scholarship confirmed in writing before you pay. Be careful of anyone asking for money to 'guarantee' a scholarship."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-safe-admission-tips",
    title: "Staying safe: fees, agents and fake offers",
    category: "Admission Process",
    tags: ["fraud", "fake", "scam", "agent", "pay fees safely", "payment safety", "otp", "fake admission", "seat guarantee", "dhokha", "receipt", "is this genuine"],
    content: text(
      "Simple rules to stay safe during admissions:",
      "• Use only contact details and payment links from the institute's official website, or confirmed by its admissions office.",
      "• Pay only to the institute's official account, and always get a receipt.",
      "• Be cautious of agents or callers promising a 'guaranteed seat', a 'guaranteed job' or a scholarship for a fee.",
      "• Never share OTPs, card PINs or passwords with anyone, including callers who say they are from the institute.",
      "• Don't send ID documents or marksheets over chat; submit them through the official process.",
      "• Read the fee and refund terms before you pay, and keep copies.",
      "",
      "If something feels rushed or unclear, pause and call the official admissions number to check."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },

  // ---------------------------------------------------------------------------
  // Parents and working professionals
  // ---------------------------------------------------------------------------
  {
    id: "ag-guidance-for-parents",
    title: "Guidance for parents",
    category: "Parents",
    tags: ["parents", "parent guidance", "for parents", "mere bete ke liye", "meri beti ke liye", "child career", "bachche ka career", "parent questions", "my son", "my daughter", "worried parent"],
    content: text(
      "How parents can help a student choose well:",
      "• Start with the student's interests and strengths, not only what is popular or what relatives suggest.",
      "• Check who awards the qualification and how it is recognised.",
      "• Ask for the total fee, payment schedule and refund policy in writing.",
      "• Ask what 'placement assistance' includes; no institute can guarantee a job or salary.",
      "• Visit the campus, meet faculty and, if possible, speak to current students.",
      "• Consider the daily commute and the time the course needs.",
      "• For creative and tech fields, look at the portfolio or projects students finish with.",
      "",
      "Joining the counselling session together helps everyone hear the same information."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
  {
    id: "ag-career-switch-working-professionals",
    title: "Switching careers as a working professional",
    category: "Working Professionals",
    tags: ["career switch", "career change", "working professional", "job ke saath course", "upskilling", "change field", "mid career", "weekend course", "part time course", "reskilling", "career badalna"],
    content: text(
      "Steps that make a career switch easier:",
      "• Be specific about the role you want and what people in it do daily.",
      "• List the transferable skills you already have (communication, domain knowledge, managing people or numbers).",
      "• Test the field first with a short course, free resources or a small project.",
      "• Choose a format that fits your job: weekend, part-time or short full-time courses.",
      "• Build proof: projects, a portfolio or certifications relevant to the new role.",
      "• Plan your finances for the study period and the early months in a new role.",
      "• Network with people already in the field, and ask your employer about internal moves or learning support.",
      "",
      "Expect the switch to take time; steady progress matters more than speed."
    ),
    source: SOURCE,
    asOf: AS_OF,
  },
];
