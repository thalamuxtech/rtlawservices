// /llms.txt: a plain-text summary of the firm and links to its main pages,
// following the llmstxt.org proposal. It is experimental and supplements, but
// does not replace, the structured data, sitemap and page content. Written
// at build time from the same content as the pages, so it stays accurate.

import { EXPERTISE, TRACK_LABELS, type Track } from "@/content/expertise";
import { ATTORNEYS, POSTS } from "@/content/live";
import { GENERAL_FAQS } from "@/content/general";
import { SHOW_ATTORNEYS_PAGE, SITE, TEAM_URL } from "@/content/site";

export const dynamic = "force-static";

export function GET() {
  const u = (path: string) => `${SITE.url}${path}`;
  const tracks = [...new Set(EXPERTISE.map((e) => e.track))] as Track[];
  const languages = [...new Set(["English", ...ATTORNEYS.flatMap((a) => a.languages ?? [])])];
  const leaders = ATTORNEYS.map((a) => {
    const lead = EXPERTISE.filter((e) => a.leads.includes(e.slug)).map((e) => e.title);
    return [
      `### ${a.name}, ${a.title}`,
      "",
      ...a.bio.map((p) => `${p}`).flatMap((p) => [p, ""]),
      `- Profile: ${u(`/attorneys/${a.slug}/`)}`,
      ...(a.education?.length ? [`- Education: ${a.education.join("; ")}`] : []),
      ...(a.languages?.length ? [`- Languages: ${a.languages.join(", ")}`] : []),
      ...(lead.length ? [`- Leads matters in: ${lead.join(", ")}`] : []),
      "",
    ];
  });
  const lines = [
    `# ${SITE.name}`,
    "",
    `> ${SITE.description}`,
    "",
    `${SITE.name} is an immigration-led U.S. law practice. It represents clients across the United States and abroad, because U.S. immigration law is federal. Consultations take place by video or phone; the firm does not hold in-person office meetings. Estate planning work is limited to Maryland law.`,
    "",
    `- Motto: ${SITE.tagline}`,
    `- Website: ${u("/")}`,
    `- Telephone: ${SITE.phone}`,
    `- Email: ${SITE.email}`,
    `- Book a consultation: ${u("/book/")}`,
    `- Free evaluation questionnaire: ${u("/free-evaluation/")}`,
    `- Consultation languages: ${languages.join(", ")}; an interpreter can be arranged for other languages`,
    ...(ATTORNEYS.length ? [`- Attorneys: ${ATTORNEYS.map((a) => `${a.name}, ${a.title}`).join("; ")}`] : []),
    "",
    "Information on this website is general and is not legal advice for any individual case. Visiting the website or sending a message does not create an attorney-client relationship.",
    "",
    ...tracks.flatMap((t) => [
      `## Practice areas: ${TRACK_LABELS[t]}`,
      "",
      ...EXPERTISE.filter((e) => e.track === t).map((e) => `- [${e.title}](${u(`/expertise/${e.slug}/`)}): ${e.summary}`),
      "",
    ]),
    "## Guides and tools",
    "",
    `- [Start here](${u("/start-here/")}): where to begin for first-time applicants`,
    `- [Frequently asked questions](${u("/faq/")}): fees, timing, eligibility and working with the firm`,
    `- [Knowledge center](${u("/knowledge/")}): guides, a glossary of immigration terms and tools`,
    `- [USCIS filing fees](${u("/resources/filing-fees/")}): government fees from the USCIS fee schedule, Form G-1055`,
    `- [Processing times](${u("/resources/processing-times/")}): where to find official USCIS processing times`,
    `- [Visa Bulletin](${u("/resources/visa-bulletin/")}): how priority dates and the monthly Visa Bulletin work`,
    `- [USCIS case status tracker](${u("/case-status-tracker/")}): reads a USCIS case record and explains each stage`,
    `- [Eligibility check](${u("/check-eligibility/")}): a self-assessment for EB-1A, O-1A and National Interest Waiver`,
    "",
    ...(POSTS.length
      ? ["## Articles", "", ...POSTS.map((p) => `- [${p.title}](${u(`/blog/${p.slug}/`)}): ${p.dek} (updated ${p.updated || p.published})`), ""]
      : []),
    ...(leaders.length ? ["## People", "", ...leaders.flat()] : []),
    "## Common questions",
    "",
    ...GENERAL_FAQS.flatMap((g) => g.items.flatMap((f) => [`Q: ${f.q}`, `A: ${f.a}`, ""])),
    "## The firm",
    "",
    `- [About](${u("/about/")})`,
    `- [How we work](${u("/how-we-work/")})`,
    ...(SHOW_ATTORNEYS_PAGE ? [`- [Attorneys](${u("/attorneys/")})`] : [`- [Our team](${TEAM_URL})`]),
    `- [Contact](${u("/contact/")})`,
    `- [Legal disclaimer](${u("/legal/disclaimer/")})`,
    "",
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
