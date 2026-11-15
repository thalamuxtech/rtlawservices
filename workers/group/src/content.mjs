// Content of group.rtlawservices.com. The business names come from the firm's
// list of its four businesses; the descriptions and team text come from the
// firm's own documents (planning/brand/website pitch_v2.docx and
// WEBSITE PITCH_Team_v1.docx, November 2026), with only light corrections.

export const SITE = {
  url: "https://group.rtlawservices.com",
  firmUrl: "https://rtlawservices.com",
  name: "RT Law Services",
  phone: "+1 (617) 642-6344",
  phoneHref: "tel:+16176426344",
  email: "info@rtlawservices.com",
  motto: "Law services you can trust",
  headline: "Strategic Legal Solutions for a Global World",
  intro:
    "At RT Law Services, we serve as trusted advisors to clients navigating the legal challenges and opportunities of an interconnected world. Combining legal excellence with global perspective, we help individuals, families, entrepreneurs, and organizations protect their interests, achieve their goals, and build lasting success across borders.",
};

/**
 * The four businesses. `external` sends visitors to the firm's main website
 * instead of a page here. `focus` repeats, as short labels, matters the
 * description already names.
 */
export const BUSINESSES = [
  {
    slug: "africa-us-business-law",
    number: "01",
    name: "Africa-U.S. Business Law Intersection",
    tagline: "Bridging Opportunities Between Africa and the United States",
    icon: "bridge",
    body: "The African and U.S. markets present extraordinary opportunities for entrepreneurs, investors, corporations, and governments. RT Law Services helps clients navigate the complex legal, regulatory, and cultural landscape that exists at the intersection of African and American business. From cross-border transactions and market entry strategies to compliance, contracts, and investment protection, we provide practical legal solutions that drive international growth and long-term success. We are committed to helping clients build profitable, sustainable, and legally sound ventures across continents.",
    focus: ["Cross-border transactions", "Market entry strategies", "Compliance", "Contracts", "Investment protection"],
    audience: ["Entrepreneurs", "Investors", "Corporations", "Governments"],
  },
  {
    slug: "global-asset-recovery",
    number: "02",
    name: "Global Asset Recovery",
    tagline: "Recovering Assets. Restoring Justice. Protecting Wealth.",
    icon: "shield",
    body: "When assets are lost, concealed, misappropriated, or transferred across jurisdictions, recovering them requires sophisticated legal strategy and international coordination. RT Law Services assists individuals, businesses, and institutions in tracing, identifying, freezing, and recovering assets worldwide. Our goal is to help clients reclaim what rightfully belongs to them while minimizing financial loss and legal exposure. We combine strategic advocacy, investigative resources, and cross-border legal experience to pursue results in even the most complex cases.",
    focus: ["Tracing", "Identifying", "Freezing", "Recovering"],
    audience: ["Individuals", "Businesses", "Institutions"],
  },
  {
    slug: "immigration-law",
    number: "03",
    name: "Immigration Law",
    tagline: "Creating Pathways to New Opportunities",
    icon: "path",
    external: "https://rtlawservices.com/",
    body: "Immigration is more than a legal process; it is a life-changing journey. RT Law Services provides compassionate and strategic legal guidance to individuals, families, professionals, and businesses navigating immigration and resettlement matters. Whether pursuing visas, permanent residence, citizenship, family reunification, or relocation opportunities, we advocate for our clients every step of the way. Our mission is to help people build secure futures, unlock opportunities, and successfully transition into new communities with confidence.",
    focus: ["Visas", "Permanent residence", "Citizenship", "Family reunification", "Relocation"],
    audience: ["Individuals", "Families", "Professionals", "Businesses"],
  },
  {
    slug: "risk-management-advisory",
    number: "04",
    name: "Risk Management Advisory",
    tagline: "Anticipate Risks. Protect What Matters. Grow with Confidence.",
    icon: "compass",
    body: "In an increasingly complex global environment, proactive risk management is essential to protecting businesses, investments, and reputations. RT Law Services helps clients identify legal, regulatory, operational, and strategic risks before they become costly problems. We develop tailored risk mitigation strategies that strengthen compliance, enhance decision-making, and support sustainable growth. By helping clients anticipate challenges and respond effectively, we empower them to move forward with confidence and resilience.",
    focus: ["Legal risk", "Regulatory risk", "Operational risk", "Strategic risk"],
    audience: ["Businesses", "Investors"],
  },
];

/**
 * The group's leadership and advisors, from WEBSITE PITCH_Team_v1.docx
 * (November 2026), with only light corrections. `photo` is under static/;
 * `photoPosition` keeps the face in frame when a photo is cropped; `profile`
 * links to a fuller profile elsewhere.
 */
export const TEAM = [
  {
    slug: "temitayo-tijani",
    name: "Temitayo M. Tijani",
    role: "Managing Partner",
    group: "Leadership",
    photo: "/images/team/temitayo-tijani.webp",
    profile: "https://rtlawservices.com/attorneys/temitayo-tijani/",
    bio: [
      "Temitayo M. Tijani is the Managing Partner of RT Law Services, where he provides strategic leadership and oversees the firm's commitment to client-focused legal support. With a passion for advocacy, professionalism and community impact, Temitayo has built a reputation for helping individuals and families navigate complex legal processes with confidence and clarity.",
      "As a leader, Temitayo works to make sure every client receives personal attention, open communication and advice suited to their own circumstances. His approach combines legal knowledge with practical problem-solving and an understanding of the challenges that immigrants, professionals, families and entrepreneurs often face when building a secure future in the United States.",
    ],
  },
  {
    slug: "bettina-carroll",
    name: "Dr. Bettina Carroll",
    credentials: ["Doctor of Criminal Justice (DCJ)", "Master of Public Administration (MPA)", "Master of Science in Criminal Justice (MSCJ)"],
    role: "Director of Practice & People",
    group: "Leadership",
    photo: "/images/team/bettina-carroll.webp",
    bio: [
      "Dr. Bettina Carroll brings extensive experience in criminal justice, public administration, mediation, counseling, and legal services to her role as Director of Practice & People at RT Law Services. Holding a Doctorate in Criminal Justice, a Master of Science in Criminal Justice, a Master of Public Administration, and professional certifications in Mediation and Paralegal Studies, Dr. Carroll is dedicated to fostering excellence in client service, professional development, and organizational culture. Her career reflects a longstanding commitment to advocacy, conflict resolution, and empowering individuals through compassionate, results-driven support.",
    ],
  },
  {
    slug: "olayiwola-obayan",
    name: "Olayiwola Obayan",
    role: "Director of Government Relations & Counsel",
    group: "Leadership",
    photo: "/images/team/olayiwola-obayan.webp",
    photoPosition: "50% 22%",
    bio: [
      "Mr. Olayiwola Obayan serves as Director of Government Relations and Counsel at RT Law Services, bringing extensive experience in government affairs, international law, regulatory strategy, and cross-border legal practice. His distinguished career spans public service, international legal advisory, immigration law, trade and investment, and strategic engagement with governmental and institutional stakeholders.",
      "As a seasoned legal professional, Mr. Obayan provides invaluable insight into the intersection of law, public policy, and international business. His experience includes advising on complex cross-border transactions, international agreements, regulatory compliance, investment frameworks, and immigration matters affecting individuals, businesses, and institutions operating across multiple jurisdictions.",
      "Prior to joining RT Law Services, Mr. Obayan served as Principal State Counsel with the Federal Ministry of Justice, where he participated in the negotiation and drafting of international agreements, mutual legal assistance treaties, investment agreements, and bilateral cooperation frameworks. This experience has equipped him with a sophisticated understanding of government processes, legislative developments, and international legal cooperation.",
      "At RT Law Services, he leads government relations initiatives and helps clients navigate regulatory environments, governmental engagement strategies, international compliance matters, and policy-related challenges. His practical and strategic approach enables clients to identify opportunities, manage risk, and advance their objectives in an increasingly interconnected global marketplace.",
      "Mr. Obayan is committed to delivering forward-thinking legal counsel and fostering productive relationships between businesses, government institutions, and international stakeholders. His leadership strengthens RT Law Services' mission of providing innovative legal solutions for clients operating at the crossroads of global commerce, regulation, and public policy.",
    ],
  },
  {
    slug: "rabiat-akande",
    name: "Dr. Rabiat Akande",
    role: "Advisor",
    group: "Advisors",
    bio: [
      "RT Law Services is honored to have Dr. Rabiat Akande serve as an Advisor to the firm. An internationally recognized legal scholar, thought leader, and authority on international law, legal history, comparative constitutional law, law and religion, and African legal systems, Dr. Akande brings exceptional intellectual depth and global perspective to the firm's advisory network.",
      "As an accomplished scholar and professor, Dr. Akande's work explores the intersection of law, governance, international relations, institutions, and social change. Her research and publications have received international recognition and have contributed significantly to contemporary discussions on international law, constitutional development, religion-state relations, and Africa's place in the evolving global legal order.",
      "In her role as Advisor, Dr. Akande provides strategic insight that helps RT Law Services navigate complex legal, policy, and cross-border issues affecting clients operating in increasingly interconnected markets. Her expertise enhances the firm's ability to understand emerging global trends, evaluate regulatory and institutional challenges, and develop innovative solutions for matters involving international commerce, governance, public policy, and legal risk.",
      "Beyond her scholarship, Dr. Akande is widely respected for her leadership in advancing legal thought concerning Africa, international institutions, and the historical forces that continue to shape modern legal systems. Her global network, academic influence, and commitment to excellence make her an invaluable resource to RT Law Services and its clients.",
      "Through the guidance of distinguished advisors such as Dr. Akande, RT Law Services continues to provide clients with sophisticated, forward-looking counsel informed by world-class expertise, global awareness, and a deep understanding of the legal and policy environments that shape business and society.",
    ],
  },
];

export const DISCLAIMER =
  "Attorney advertising. The information on this website is general information, not legal advice for any individual case. Using this website or contacting us does not create an attorney-client relationship. Prior results do not guarantee a similar outcome.";
