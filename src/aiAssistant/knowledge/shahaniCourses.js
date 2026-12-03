'use strict';

/**
 * Structured course catalogue for the Shahani Group concept demo, read by the find_courses tool
 * (tenant.courseCatalog = 'shahaniCourses'). It is not a knowledge-base module: the retriever only
 * loads the names listed in tenant.knowledgeSources.
 *
 * Sources: the institutes' official websites, researched on 3 Dec 2026. No third-party sources.
 *   TSCFM (Thadomal Shahani Centre for Management): https://tscfm.org - 18 programmes
 *   TSIT  (Thadomal Shahani Institute of Technology): https://thadomalshahaniit.com - the 20 programmes in
 *         the site's "Courses" menu. Older pages that are still live but missing from the menu and enquiry
 *         form (possibly discontinued) are deliberately left out.
 *
 * Rules for editors:
 *   - Facts only as published. Where the site contradicts itself, the main field holds the conservative
 *     value and `caveat` states both versions neutrally ("the admissions team confirms").
 *   - `qualifications` lists the minimum level(s) that can apply: '10th' | '12th' | 'diploma' | 'graduate' |
 *     'postgraduate' | 'working_professional'. find_courses treats higher levels as eligible. An empty list
 *     means the website does not publish eligibility.
 *   - `fees` only when a figure is published, attributed to where it appears; otherwise null (both institutes
 *     say fees are shared by their counsellors, with EMI options).
 *   - Never add salary figures, placement guarantees, the TSCFM CIB "at least 28 years old" line (likely a
 *     site error), past batch dates (Jan/Mar 2026) or TSIT's mismatched FAQ answers.
 */

const AS_OF = '2026-12';

const TSIT_CAMPUSES = ['Malad', 'Bandra', 'Ulhasnagar', 'Prabhadevi', 'Mulund'];
const TSIT_MODE = 'Full-time, in-person classroom';
const TSIT_AI_BATCHES = "Weekday and weekend classroom batches are advertised on TSIT's AI courses page";
const TSCFM_MODE_NOT_PUBLISHED = 'Not published (the admissions team shares batch details)';
const ELIGIBILITY_NOT_PUBLISHED = 'Not published on the course page; the admissions team confirms';
const UNIVERSITY_NOT_NAMED = 'The awarding university is not named on the website; the admissions team confirms it.';
const MBA_UNIVERSITY_CONFLICT =
  "TSCFM's pages name two different universities for the UGC-recognised degree (Medhavi Skills University and " +
  'The Global Open University)';

function tsitCampuses() {
  return TSIT_CAMPUSES.slice();
}

/** Shared terms of TSCFM's four one-year PG programmes (https://tscfm.org/courses/post-graduate-*). */
function tscfmPg(fields) {
  return {
    institute: 'TSCFM',
    category: 'Banking & finance',
    level: 'Postgraduate programme',
    duration: '1 year',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: 'Commerce graduates; the page lists an age limit of 28 years',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai'],
    ...fields,
    highlights: [...fields.highlights, 'Government-recognised certification', "250+ companies in TSCFM's network; placement assistance"],
    caveat: 'The page states "Age limit 28 years" without saying whether it is a maximum; the admissions team confirms.',
    asOf: AS_OF,
  };
}

/** Shared terms of TSCFM's digital-marketing certificate courses (https://tscfm.org/courses/). */
function tscfmDigitalMarketing(fields) {
  return {
    institute: 'TSCFM',
    category: 'Digital marketing',
    level: 'Certificate course',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: 'Graduate in any discipline',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: ['Placement assistance', 'Language & communication training'],
    ...fields,
    asOf: AS_OF,
  };
}

/** TSIT AI certificate courses: eligibility is not published on their pages. */
function tsitAi(fields) {
  return {
    institute: 'TSIT',
    category: 'AI & data',
    mode: TSIT_MODE,
    eligibility: ELIGIBILITY_NOT_PUBLISHED,
    qualifications: [],
    fees: null,
    campuses: tsitCampuses(),
    ...fields,
    highlights: [...fields.highlights, TSIT_AI_BATCHES],
    keywords: [...fields.keywords, 'weekend'],
    asOf: AS_OF,
  };
}

const courses = [
  // ------------------------------------------------------------------ TSCFM: management
  {
    id: 'tscfm-mba',
    institute: 'TSCFM',
    name: 'Master of Business Administration (MBA)',
    category: 'Management',
    level: 'Postgraduate degree',
    duration: '2 years',
    mode: 'Full-time',
    eligibility: 'Graduate in any discipline with at least 50% marks from a recognised university',
    qualifications: ['graduate'],
    fees: "₹8,50,000 as advertised on TSCFM's MBA admissions pages (3 instalments; loan facility with 0% EMI)",
    campuses: ['Mulund East (Mumbai)', 'Indore'],
    highlights: [
      'UGC-recognised MBA plus an additional EduQual (UK) certificate: 2 qualifications in 1 programme',
      'Specialisations in Marketing, Finance and HR',
      'No entrance exam: telephonic counselling, then a personal interview at the campus',
      'Scholarships of up to ₹1 lakh advertised (criteria not published)',
    ],
    keywords: ['mba', 'management', 'business administration', 'masters', 'pg', 'post graduate', 'marketing', 'finance', 'hr', 'human resources', 'ugc', 'no entrance exam', 'direct admission'],
    url: 'https://tscfm.org/courses/mba-master-of-business-administration/',
    caveat:
      `${MBA_UNIVERSITY_CONFLICT}, and some pages also list an Operations specialisation. The fee appears on ` +
      "TSCFM's MBA campaign pages, not the main course page. The admissions team confirms the awarding university, " +
      'specialisations and current fee.',
    asOf: AS_OF,
  },
  {
    id: 'tscfm-mba-it',
    institute: 'TSCFM',
    name: 'MBA in Information Technology (MBA IT)',
    category: 'Management',
    level: 'Postgraduate degree',
    duration: '2 years (4 semesters)',
    mode: 'Full-time or weekend batches',
    eligibility: 'Graduate in any discipline (final-year students and working professionals can also apply); no coding background needed',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mulund East (Mumbai)'],
    highlights: [
      'AI-integrated curriculum for IT and non-IT graduates',
      'UGC-recognised MBA plus an EduQual Level 11 Diploma in Business Management',
      'Weekend batches for working professionals',
      'Scholarships of up to ₹1 lakh advertised (criteria not published)',
      'Placement support: resume and portfolio building, mock interviews and internship guidance',
    ],
    keywords: ['mba', 'information technology', 'management', 'technology', 'tech', 'business analyst', 'project management', 'erp', 'weekend', 'pg', 'post graduate', 'masters', 'ugc'],
    url: 'https://tscfm.org/courses/mba-information-technology/',
    caveat: `${MBA_UNIVERSITY_CONFLICT}; the admissions team confirms the awarding university.`,
    asOf: AS_OF,
  },
  {
    id: 'tscfm-global-executive-mba',
    institute: 'TSCFM',
    name: 'Global Executive MBA (GE MBA)',
    category: 'Management',
    level: 'Executive programme',
    duration: '1 year',
    mode: 'Full-time or part-time; blended (offline + online)',
    eligibility: "Working professionals with 3+ years' experience, mid-level managers, entrepreneurs and business owners",
    qualifications: ['working_professional'],
    fees: null,
    campuses: ['Mulund East (Mumbai)'],
    highlights: [
      "Internationally recognised Level 11 Diploma, described by TSCFM as equivalent to a UK Master's",
      'Pathway to a UK MBA top-up with the University of Wolverhampton',
      'AI-integrated curriculum ending with a global business capstone project',
      'Scholarships of up to ₹1 lakh advertised (criteria not published)',
    ],
    keywords: ['executive mba', 'mba', 'management', 'uk mba', 'wolverhampton', 'global', 'international', 'manager', 'entrepreneur', 'business owner', 'part time', 'online', 'blended'],
    url: 'https://tscfm.org/courses/global-executive-mba/',
    caveat:
      "The course page asks for 3+ years' work experience, while a TSCFM blog lists graduates aged 22+ with " +
      'experience preferred but not mandatory; the admissions team confirms the eligibility.',
    asOf: AS_OF,
  },

  // ------------------------------------------------------------------ TSCFM: banking & finance
  {
    id: 'tscfm-bachelors-banking-finance',
    institute: 'TSCFM',
    name: "Bachelor's Degree in Banking and Finance (BBF)",
    category: 'Banking & finance',
    level: "Bachelor's degree",
    duration: '3 years (6 semesters)',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: '12th (HSC) pass in any stream, with a keen interest in banking and finance',
    qualifications: ['12th'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: [
      'Government-recognised degree after 12th, with industry training and placement support',
      'Six semesters including an internship and a capstone project',
    ],
    keywords: ['bbf', 'banking', 'finance', 'bank', 'bachelor', 'degree', 'ug', 'bfsi', 'commerce'],
    url: 'https://tscfm.org/courses/banking-finance-degree/',
    caveat: UNIVERSITY_NOT_NAMED,
    asOf: AS_OF,
  },
  tscfmPg({
    id: 'tscfm-pg-banking-finance',
    name: 'PG in Banking and Finance (PGB&F)',
    highlights: [
      'NISM VA certification preparation',
      'Financial markets, corporate finance, wealth management fundamentals, international banking and IT in banking',
    ],
    keywords: ['pg', 'post graduate', 'banking', 'finance', 'bank', 'corporate finance', 'wealth', 'nism', 'bfsi', 'commerce'],
    url: 'https://tscfm.org/courses/post-graduate-banking-finance/',
  }),
  tscfmPg({
    id: 'tscfm-pg-banking-insurance',
    name: 'PG in Banking and Insurance (PGBI)',
    highlights: [
      'NISM VA certification preparation',
      'Insurance operations, the banking sector, international banking, IT in banking and corporate finance',
    ],
    keywords: ['pg', 'post graduate', 'banking', 'insurance', 'bank', 'nism', 'bfsi', 'commerce'],
    url: 'https://tscfm.org/courses/post-graduate-banking-insurance/',
  }),
  tscfmPg({
    id: 'tscfm-pg-indirect-taxes',
    name: 'PG in Indirect Taxes (PGIT)',
    highlights: [
      'GST framework: supply, valuation, input tax credit and registration',
      'Customs duties',
    ],
    keywords: ['pg', 'post graduate', 'tax', 'taxation', 'indirect tax', 'gst', 'customs', 'accounts', 'commerce'],
    url: 'https://tscfm.org/courses/post-graduate-indirect-taxes/',
  }),
  tscfmPg({
    id: 'tscfm-pg-business-finance',
    name: 'PG in Business Finance (PGBF)',
    highlights: [
      'Financial statement analysis, budgeting, forecasting and variance analysis',
      'Financial modelling in Excel and industry dynamics',
    ],
    keywords: ['pg', 'post graduate', 'business finance', 'finance', 'financial analysis', 'financial modelling', 'excel', 'budgeting', 'accounts', 'commerce'],
    url: 'https://tscfm.org/courses/post-graduate-business-finance/',
  }),
  {
    id: 'tscfm-acwm',
    institute: 'TSCFM',
    name: 'Advanced Certificate in Wealth Management (ACWM)',
    category: 'Banking & finance',
    level: 'Advanced certificate',
    duration: '6 months (26 weeks)',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: "Commerce graduates who pass the programme's initial eligibility exam",
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: [
      'Industry-aligned programme to make fresh graduates job-ready in wealth management',
      'NISM VA and VIII training, simulations and a capstone project',
      'Mid-term and final assessments (viva, written exam and a capstone portfolio presentation)',
    ],
    keywords: ['acwm', 'wealth management', 'wealth', 'mutual fund', 'nism', 'investment', 'finance', 'commerce', 'certificate'],
    url: 'https://tscfm.org/courses/advanced-certificate-in-wealth-management/',
    asOf: AS_OF,
  },
  {
    id: 'tscfm-cib',
    institute: 'TSCFM',
    name: 'Certificate in Investment Banking (CIB)',
    category: 'Banking & finance',
    level: 'Certificate',
    duration: 'Not published (the admissions team confirms)',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: 'Final-year graduation students, graduates and working professionals from any stream',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai', 'Indore'],
    highlights: [
      '4 industry-accepted certifications, including one government-approved certification',
      'Investment banking fundamentals, financial markets, investment strategies, risk management and financial planning',
      'Business communication and customer-relationship skills',
      'TSCFM runs a CIB scholarship exam (details not published)',
    ],
    keywords: ['cib', 'investment banking', 'investment', 'banking', 'capital markets', 'financial markets', 'stock market', 'share market', 'finance', 'bfsi', 'certificate'],
    url: 'https://tscfm.org/courses/certificate-in-investment-banking/',
    caveat: 'The course page does not state the duration; the admissions team confirms it.',
    asOf: AS_OF,
  },
  {
    id: 'tscfm-cbfs',
    institute: 'TSCFM',
    name: 'Certificate in Banking and Financial Services (CBFS / CBFSI)',
    category: 'Banking & finance',
    level: 'Certificate',
    duration: '3 months',
    mode: 'Online / offline lectures',
    eligibility: 'Final-year graduation students, graduates and working professionals',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai', 'Indore'],
    highlights: [
      'NSDC-accredited certification: two certifications within one professional diploma',
      'Case studies and role-plays, taught by bankers with real-time industry experience',
      'Interview opportunity, resume writing and language & communication training (per the course card)',
    ],
    keywords: ['cbfs', 'cbfsi', 'banking', 'bank', 'financial services', 'insurance', 'bfsi', 'nsdc', 'bank job', 'relationship manager', 'finance', 'certificate'],
    url: 'https://tscfm.org/courses/certificate-in-banking-and-financial-services/',
    asOf: AS_OF,
  },
  {
    id: 'tscfm-cbf',
    institute: 'TSCFM',
    name: 'Certification in Banking and Finance (CBF)',
    category: 'Banking & finance',
    level: 'Certificate',
    duration: '2 months',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: 'Graduate in any discipline',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: [
      'Banking basics: loans, securities, CASA, mutual funds, insurance and banking apps',
      'Sales simulations, EMI calculations, resume writing and industry awareness',
    ],
    keywords: ['cbf', 'banking', 'bank', 'finance', 'bank job', 'loans', 'mutual fund', 'insurance', 'short course', 'certificate'],
    url: 'https://tscfm.org/courses/banking-finance-certification/',
    asOf: AS_OF,
  },

  // ------------------------------------------------------------------ TSCFM: digital marketing
  {
    id: 'tscfm-bachelors-digital-marketing',
    institute: 'TSCFM',
    name: "Bachelor's Degree in Digital Marketing (BDM)",
    category: 'Digital marketing',
    level: "Bachelor's degree",
    duration: '3 years (6 semesters)',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: '12th (HSC) pass in any stream',
    qualifications: ['12th'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: [
      "Government-recognised bachelor's degree in digital marketing",
      'Six semesters with four hands-on projects',
    ],
    keywords: ['bdm', 'digital marketing', 'marketing', 'bachelor', 'degree', 'ug'],
    url: 'https://tscfm.org/courses/digital-marketing-degree/',
    caveat: UNIVERSITY_NOT_NAMED,
    asOf: AS_OF,
  },
  {
    id: 'tscfm-diploma-digital-marketing',
    institute: 'TSCFM',
    name: 'Diploma in Digital Marketing (DDM)',
    category: 'Digital marketing',
    level: 'Diploma',
    duration: '1 year (2 semesters)',
    mode: TSCFM_MODE_NOT_PUBLISHED,
    eligibility: 'Graduate in any discipline (the same page also says minimum 12th/HSC)',
    qualifications: ['graduate'],
    fees: null,
    campuses: ['Mumbai'],
    highlights: [
      'Two semesters, including an internship',
      'Placement assistance plus language & communication training',
    ],
    keywords: ['ddm', 'digital marketing', 'marketing', 'diploma', 'internship'],
    url: 'https://tscfm.org/courses/digital-marketing-diploma/',
    caveat:
      'The course page says both "graduation required in any discipline" and "minimum HSC"; the admissions team ' +
      'confirms whether 12th pass students can join.',
    asOf: AS_OF,
  },
  tscfmDigitalMarketing({
    id: 'tscfm-specialization-digital-marketing',
    name: 'Specialization Course in Digital Marketing (SCDM)',
    duration: '9 months',
    keywords: ['scdm', 'digital marketing', 'marketing', 'specialization', 'certificate'],
    url: 'https://tscfm.org/courses/digital-marketing-specialization/',
  }),
  tscfmDigitalMarketing({
    id: 'tscfm-master-digital-marketing',
    name: 'Master Course in Digital Marketing (MCDM)',
    duration: '6 months',
    keywords: ['mcdm', 'digital marketing', 'marketing', 'certificate'],
    url: 'https://tscfm.org/courses/digital-marketing/',
  }),
  tscfmDigitalMarketing({
    id: 'tscfm-advance-certification-digital-marketing',
    name: 'Advance Certification Course in Digital Marketing (ACCDM)',
    duration: '4 months',
    keywords: ['accdm', 'digital marketing', 'marketing', 'certification', 'certificate'],
    url: 'https://tscfm.org/courses/digital-marketing-certification-advance/',
  }),
  tscfmDigitalMarketing({
    id: 'tscfm-crash-course-social-media-marketing',
    name: 'Crash Course in Social Media Marketing (CCSMM)',
    duration: '2 months',
    keywords: ['ccsmm', 'social media', 'social media marketing', 'instagram', 'digital marketing', 'marketing', 'short course', 'crash course'],
    url: 'https://tscfm.org/courses/social-media-marketing/',
  }),

  // ------------------------------------------------------------------ TSIT: degrees
  {
    id: 'tsit-bsc-ai',
    institute: 'TSIT',
    name: "Bachelor's Degree in AI (B.Sc. AI)",
    category: 'AI & data',
    level: "Bachelor's degree",
    duration: '3 years (6 semesters)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream (science, commerce or arts); no prior coding or maths background needed',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Python from semester 1, then machine learning, deep learning, NLP, computer vision and generative AI',
      '30+ industry tools, including Python, TensorFlow and PyTorch',
      'Capstone projects, a portfolio and on-the-job training or a research project in the final semester',
      "TSIT's B.Sc. AI campaign pages state the degree is affiliated to the University of Mumbai",
    ],
    keywords: ['bsc ai', 'bsc', 'ai', 'artificial intelligence', 'machine learning', 'deep learning', 'data science', 'python', 'generative ai', 'nlp', 'computer vision', 'coding', 'degree', 'bachelor', 'ug'],
    url: 'https://thadomalshahaniit.com/courses/bsc-artificial-intelligence/',
    caveat:
      'The course page lists all five campuses, but one TSIT campaign page shows only Mulund, Prabhadevi and Malad; ' +
      'the admissions team confirms where the degree runs.',
    asOf: AS_OF,
  },
  {
    id: 'tsit-bsc-3d-animation-vfx',
    institute: 'TSIT',
    name: "Bachelor's Degree in 3D Animation and VFX",
    category: 'Animation & VFX',
    level: "Bachelor's degree",
    duration: '3 years (6 semesters)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream (arts, commerce or science); no prior design or software experience needed',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Starts with 2D fundamentals and visual storytelling, then 3D modelling, rigging and full 3D production',
      '25+ industry tools, including Maya, Nuke and Blender',
      'Demo reel and portfolio, a final-year project and internship / industry exposure',
    ],
    keywords: ['bsc animation', 'bsc', 'animation', '3d', 'vfx', 'visual effects', 'maya', 'nuke', 'blender', 'compositing', 'film', 'creative', 'degree', 'bachelor', 'ug'],
    url: 'https://thadomalshahaniit.com/courses/bsc-3d-animation-vfx/',
    caveat: UNIVERSITY_NOT_NAMED,
    asOf: AS_OF,
  },

  // ------------------------------------------------------------------ TSIT: animation, VFX & gaming
  {
    id: 'tsit-pro-3d-animation-vfx',
    institute: 'TSIT',
    name: 'Professional Course in 3D Animation and VFX',
    category: 'Animation & VFX',
    level: 'Professional course',
    duration: '16 months (485 hours)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream, graduates and working professionals',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      '14 modules: pre-production, modelling, rigging and animation through to compositing, rotoscopy and matchmoving',
      'Showreel plus 3 final projects (animation, VFX and motion graphics)',
      'Tools include Maya, Blender, ZBrush, Substance Painter, After Effects and Nuke',
    ],
    keywords: ['animation', '3d', 'vfx', 'visual effects', 'motion graphics', 'maya', 'blender', 'zbrush', 'nuke', 'compositing', 'rigging', 'showreel', 'professional', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/professional-3d-animation-vfx/',
    caveat:
      'The page header says 10th or 12th pass can apply, but its FAQ says 12th pass; the admissions team confirms ' +
      'whether 10th pass students can join.',
    asOf: AS_OF,
  },
  {
    id: 'tsit-pro-game-art-unreal-engine',
    institute: 'TSIT',
    name: 'Professional Course in Game Art with Unreal Engine',
    category: 'Gaming',
    level: 'Professional course',
    duration: '12 months',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream; no coding or game-development experience needed',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'From concept art and 3D modelling to building playable game environments in Unreal Engine',
      'Game-ready portfolio built entirely in Unreal Engine',
      'Tools include Unreal Engine, Maya, Blender, ZBrush, Substance Painter and Houdini',
    ],
    keywords: ['game', 'gaming', 'game art', 'game design', 'unreal', 'unreal engine', 'environment design', 'concept art', '3d', 'zbrush', 'houdini', 'professional', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/professional-game-art-unreal-engine/',
    asOf: AS_OF,
  },
  {
    id: 'tsit-adv-3d-animation',
    institute: 'TSIT',
    name: 'Advanced Course in 3D Animation',
    category: 'Animation & VFX',
    level: 'Advanced course',
    duration: '10 months (305 hours)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream, graduates and working professionals',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Storyboard to a fully rendered animated film: modelling, sculpting, texturing, rigging and character animation (incl. lip sync)',
      'Tools: Maya, 3ds Max, Blender, ZBrush, Substance Painter and Photoshop',
      'Showreel and portfolio, with resume and interview preparation',
    ],
    keywords: ['animation', '3d', '3d animation', 'character animation', 'maya', 'blender', '3ds max', 'zbrush', 'rigging', 'modelling', 'showreel', 'advanced', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/advanced-3d-animation/',
    caveat:
      'The page header says 12th pass, but its FAQ says students can join after 10th; the admissions team confirms ' +
      'whether 10th pass students can join.',
    asOf: AS_OF,
  },
  {
    id: 'tsit-adv-vfx',
    institute: 'TSIT',
    name: 'Advanced Course in VFX',
    category: 'Animation & VFX',
    level: 'Advanced course',
    duration: '10 months, 305 hours (the brochure says 9 months)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream, graduates and working professionals (working video editors welcome)',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Compositing, rotoscopy, matchmoving and camera tracking, finishing with a showreel',
      '3D motion graphics in Cinema 4D; tools include Nuke, After Effects, Silhouette, Mocha Pro and PFTrack',
      'Does not teach character modelling or animation (see the Professional Course in 3D Animation and VFX)',
    ],
    keywords: ['vfx', 'visual effects', 'compositing', 'nuke', 'rotoscopy', 'matchmove', 'camera tracking', 'motion graphics', 'cinema 4d', 'after effects', 'film', 'advanced', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/advanced-vfx/',
    caveat: 'The course page says 10 months (305 hours) but the brochure says 9 months; the admissions team confirms the duration.',
    asOf: AS_OF,
  },

  // ------------------------------------------------------------------ TSIT: design & video
  {
    id: 'tsit-adv-graphic-design-video-editing',
    institute: 'TSIT',
    name: 'Advanced Course in Graphic Design and Video Editing',
    category: 'Design & video',
    level: 'Advanced course',
    duration: '8 months (152 hours)',
    mode: TSIT_MODE,
    eligibility: '12th pass in any stream, graduates and working professionals',
    qualifications: ['12th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Design the brand, then edit the video: Photoshop, Illustrator, InDesign, CorelDRAW, Premiere Pro and Audition',
      'Social media and digital content design (not paid ads or SEO)',
      'Portfolio and capstone project, with freelancing and interview preparation',
    ],
    keywords: ['graphic design', 'design', 'graphics', 'video editing', 'video', 'editing', 'photoshop', 'illustrator', 'premiere pro', 'branding', 'content creation', 'freelancing', 'advanced', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/advanced-graphic-design-video-editing/',
    asOf: AS_OF,
  },
  {
    id: 'tsit-exp-graphic-design',
    institute: 'TSIT',
    name: 'Expert Course in Graphic Design',
    category: 'Design & video',
    level: 'Expert course',
    duration: '6 months (126 hours)',
    mode: TSIT_MODE,
    eligibility: '10th pass, 12th pass, graduates and working professionals; no drawing skills needed',
    qualifications: ['10th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Photoshop, Illustrator, InDesign and CorelDRAW',
      'Branding and advertising design, plus freelancing basics',
      'Portfolio and live projects; can be done alongside college',
    ],
    keywords: ['graphic design', 'design', 'graphics', 'photoshop', 'illustrator', 'coreldraw', 'indesign', 'branding', 'logo', 'poster', 'advertising design', 'freelancing', 'expert', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/graphic-design-expert/',
    asOf: AS_OF,
  },
  {
    id: 'tsit-exp-ui-ux-design',
    institute: 'TSIT',
    name: 'Expert Course in UI / UX Design',
    category: 'Design & video',
    level: 'Expert course',
    duration: '5 months (149 hours)',
    mode: TSIT_MODE,
    eligibility: '10th pass, 12th pass, graduates and working professionals; no coding or drawing needed',
    qualifications: ['10th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Wireframing plus UI and UX projects in Adobe XD, with an introduction to Figma',
      'Portfolio, resume, LinkedIn and interview preparation',
      'Many students take it alongside their degree',
    ],
    keywords: ['ui ux', 'ui', 'ux', 'user experience', 'user interface', 'app design', 'web design', 'product design', 'figma', 'adobe xd', 'wireframing', 'design', 'expert', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/ui-ux-design-expert/',
    asOf: AS_OF,
  },
  {
    id: 'tsit-exp-video-editing',
    institute: 'TSIT',
    name: 'Expert Course in Video Editing',
    category: 'Design & video',
    level: 'Expert course',
    duration: '1 month (30 hours)',
    mode: TSIT_MODE,
    eligibility: '10th pass, 12th pass, graduates and working professionals',
    qualifications: ['10th'],
    fees: null,
    campuses: tsitCampuses(),
    highlights: [
      'Edit Reels, YouTube videos and ads in Premiere Pro, with After Effects and Audition',
      'Six real projects and your own showreel',
      'Editing only: camera shooting is not covered',
    ],
    keywords: ['video editing', 'video', 'editing', 'editor', 'premiere pro', 'reels', 'youtube', 'content creation', 'after effects', 'colour grading', 'short course', 'expert', 'creative'],
    url: 'https://thadomalshahaniit.com/courses/video-editing-expert/',
    asOf: AS_OF,
  },

  // ------------------------------------------------------------------ TSIT: AI certificate courses
  tsitAi({
    id: 'tsit-pro-applied-ai',
    name: 'Professional Course in Applied AI (with Specialization)',
    level: 'Professional course',
    duration: '9 months (36 weeks)',
    highlights: [
      'Generative AI, Power BI, n8n automation, AI agents, RAG assistants, SQL and Python',
      'AI product management, governance and compliance (DPDP Act 2023, EU AI Act)',
      'Final month: full-time residency or a paid client project, with a specialisation track (education, BFSI, retail & D2C, media or AI governance)',
    ],
    keywords: ['ai', 'applied ai', 'artificial intelligence', 'generative ai', 'ai agents', 'automation', 'n8n', 'rag', 'power bi', 'python', 'sql', 'data', 'ai product management', 'ai governance', 'professional'],
    url: 'https://thadomalshahaniit.com/courses/applied-ai-with-specialization-professional/',
  }),
  tsitAi({
    id: 'tsit-pro-ai-agents-automation-cloud',
    name: 'Professional Course in AI Agents, Automation & Cloud: Build Your Own AI Operations Agent',
    level: 'Professional course',
    duration: '540 hours',
    highlights: [
      'Run and maintain software robots (UiPath), plus cloud and DevOps basics',
      'Build an AI operations agent that spots problems, sorts support tickets and starts the right robot, with a person approving every action',
      'Internship and final project on a real or realistic workload',
    ],
    keywords: ['ai', 'ai agents', 'automation', 'rpa', 'uipath', 'cloud', 'devops', 'aws', 'azure', 'python', 'machine learning', 'operations', 'professional'],
    url: 'https://thadomalshahaniit.com/courses/ai-agents-automation-cloud-professional/',
  }),
  tsitAi({
    id: 'tsit-adv-ai-implementation',
    name: 'Advanced Course in AI Implementation',
    level: 'Advanced course',
    duration: '6 months (24 weeks)',
    highlights: [
      'Generative AI, data and Power BI, n8n automation, AI agents and RAG assistants',
      'WhatsApp Business API, Zoho CRM, Airtable and Glide apps, plus AI product management',
      'Final month: an 8-week paid or sponsored project with an MSME, NGO, school or internal department',
    ],
    keywords: ['ai', 'ai implementation', 'generative ai', 'ai agents', 'automation', 'n8n', 'rag', 'power bi', 'whatsapp', 'zoho', 'no code', 'advanced'],
    url: 'https://thadomalshahaniit.com/courses/ai-implementation-advanced/',
  }),
  tsitAi({
    id: 'tsit-adv-ai-agents-enterprise-automation',
    name: 'Advanced Course in AI Agents & Enterprise Automation with Machine Learning Basics',
    level: 'Advanced course',
    duration: '200 hours',
    highlights: [
      'AI-enhanced RPA that reads documents, emails and messages (UiPath, OpenRPA)',
      'AI agents that hand work to software robots, plus Python and machine-learning basics',
      "SQL and Power BI dashboards; a mini project arranged through TSIT's placement team",
    ],
    keywords: ['ai', 'ai agents', 'automation', 'enterprise automation', 'rpa', 'uipath', 'machine learning', 'python', 'sql', 'power bi', 'tensorflow', 'advanced'],
    url: 'https://thadomalshahaniit.com/courses/ai-agents-enterprise-automation-advanced/',
  }),
  tsitAi({
    id: 'tsit-exp-genai-automation-agents',
    name: 'Expert Course in GenAI, Automation & AI Agents',
    level: 'Expert course',
    duration: '3 months (12 weeks)',
    highlights: [
      'Generative AI and prompting, Excel, Power Query and Power BI, and data analysis with AI',
      'n8n automation, AI agents and RAG assistants, and AI governance (DPDP Act 2023)',
      'Capstone built with a named real client',
    ],
    keywords: ['ai', 'genai', 'generative ai', 'prompt engineering', 'prompting', 'ai agents', 'automation', 'n8n', 'rag', 'power bi', 'excel', 'data analysis', 'expert'],
    url: 'https://thadomalshahaniit.com/courses/genai-automation-ai-agents-expert/',
  }),
  tsitAi({
    id: 'tsit-exp-ai-office-productivity',
    name: 'Expert Course in AI Office Productivity',
    level: 'Expert course',
    duration: '100 hours',
    highlights: [
      'Build RPA software robots for repetitive office work (UiPath, OpenRPA)',
      'Excel and SQL for operations data, with ChatGPT',
      'Final project presented to a panel',
    ],
    keywords: ['ai', 'office', 'productivity', 'office automation', 'rpa', 'automation', 'uipath', 'excel', 'sql', 'mis', 'chatgpt', 'expert'],
    url: 'https://thadomalshahaniit.com/courses/ai-office-productivity-expert/',
  }),
  tsitAi({
    id: 'tsit-fun-generative-ai',
    name: 'Fundamentals Course in Generative AI',
    level: 'Fundamentals course',
    duration: '30 hours',
    eligibility: 'Not published (no technical or maths background required); the admissions team confirms',
    highlights: [
      'Beginner-friendly: how generative AI works, without maths',
      'Prompting and GenAI tools for research, learning and workplace productivity',
      'Responsible AI, then a mini capstone and presentation',
    ],
    keywords: ['ai', 'genai', 'generative ai', 'chatgpt', 'prompting', 'prompt engineering', 'beginner', 'basics', 'introduction', 'short course', 'fundamentals'],
    url: 'https://thadomalshahaniit.com/courses/generative-ai-fundamentals/',
  }),
  tsitAi({
    id: 'tsit-fun-applied-generative-ai',
    name: 'Fundamentals Course in Applied Generative AI',
    level: 'Fundamentals course',
    duration: '60 hours',
    highlights: [
      'Generative AI for data and business analysis, marketing and sales, HR, finance and operations',
      'Excel, Power Query, Power BI and Tally',
      'Capstone: design an AI-assisted process with a costed benefit case',
    ],
    keywords: ['ai', 'genai', 'generative ai', 'applied ai', 'business analysis', 'excel', 'power bi', 'tally', 'short course', 'fundamentals'],
    url: 'https://thadomalshahaniit.com/courses/applied-generative-ai-fundamentals/',
  }),
  tsitAi({
    id: 'tsit-fun-ai-agents-workflow-automation',
    name: 'Fundamentals Course in AI Agents & Workflow Automation',
    level: 'Fundamentals course',
    duration: '60 hours',
    highlights: [
      'No-code AI helpers with Microsoft Copilot Studio, Zapier and Make',
      'Connect automations to email, forms and sheets while keeping company data safe',
      'Project: build and show one working automation',
    ],
    keywords: ['ai', 'ai agents', 'automation', 'workflow automation', 'no code', 'zapier', 'copilot', 'chatgpt', 'short course', 'fundamentals'],
    url: 'https://thadomalshahaniit.com/courses/ai-agents-workflow-automation-fundamentals/',
  }),
  tsitAi({
    id: 'tsit-fun-data-analytics-power-bi',
    name: 'Fundamentals Course in Data Analytics, Power BI & AI Automation',
    level: 'Fundamentals course',
    duration: '60 hours',
    highlights: [
      'Excel (formulas, pivots, charts), Power Query and Power BI dashboards for sales, cash flow and receivables',
      'AI-drafted reports with number checks, and a self-updating monthly report',
      'Final project presented to a panel that includes a finance expert',
    ],
    keywords: ['data', 'data analytics', 'analytics', 'data analysis', 'power bi', 'excel', 'dashboard', 'mis', 'reporting', 'accounts', 'ai', 'automation', 'short course', 'fundamentals'],
    url: 'https://thadomalshahaniit.com/courses/data-analytics-power-bi-ai-automation-fundamentals/',
  }),
];

module.exports = courses;
