import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { askClaude } from "@/llm/claude";
import { getJson, getText } from "@/sources/http";
import { decodeEntities, htmlToText } from "@/sources/text";

/**
 * Where the radar finds companies:
 *  - funding news (RSS) → Claude extracts the deals
 *  - YC's directory of companies that are hiring (structured, no AI needed)
 *  - Hacker News "Who is hiring?" posts open to India / worldwide remote → Claude extracts
 */

// ---------- funding news ----------

export const FEEDS = [
  { name: "inc42", url: "https://inc42.com/buzz/feed/" },
  { name: "entrackr", url: "https://entrackr.com/rss" },
  { name: "yourstory", url: "https://yourstory.com/feed" },
  { name: "startuptalky", url: "https://startuptalky.com/rss/" },
  { name: "techcrunch", url: "https://techcrunch.com/category/venture/feed/" },
  { name: "crunchbase", url: "https://news.crunchbase.com/feed/" },
];

export interface NewsItem {
  id: string; // the article URL
  source: string;
  title: string;
  summary: string;
  roundup: boolean; // lists many deals; read the full article
}

const FUNDING = /\b(raises?|raised|bags?|secures?|funding|seed|pre-seed|series [a-f]|round|invests?|backed|\$\s?\d+(\.\d+)?\s?(mn|m|million|bn)|(rs|inr|₹)\s?\d+(\.\d+)?\s?(cr|crore))\b/i;
const NOT_FUNDING = /\b(ipo|drhp|q[1-4] (results|profit)|revenue|profit|loss|layoffs?|acquires|acquisition|merger|shares|stock|sebi)\b/i;
const ROUNDUP = /\b(funding roundup|raised .* this week|funding and acquisitions|weekly funding|daily .* funding)\b/i;

export function isFundingNews(title: string): boolean {
  if (ROUNDUP.test(title)) return true;
  return FUNDING.test(title) && !NOT_FUNDING.test(title);
}

const xml = new XMLParser({ ignoreAttributes: true, processEntities: false });

export async function fundingNews(): Promise<NewsItem[]> {
  const items: NewsItem[] = [];
  for (const feed of FEEDS) {
    try {
      const channel = xml.parse(await getText(feed.url, { timeoutMs: 30_000 }))?.rss?.channel;
      const list = Array.isArray(channel?.item) ? channel.item : channel?.item ? [channel.item] : [];
      for (const it of list) {
        const title = decodeEntities(String(it.title ?? "").replace(/^<!\[CDATA\[|\]\]>$/g, "")).trim();
        const link = String(it.link ?? "").trim();
        if (!title || !link || !isFundingNews(title)) continue;
        items.push({
          id: link,
          source: feed.name,
          title,
          summary: htmlToText(String(it.description ?? "").replace(/^<!\[CDATA\[|\]\]>$/g, "")).slice(0, 600),
          roundup: ROUNDUP.test(title),
        });
      }
    } catch (err) {
      console.warn(`radar: ${feed.name} feed failed: ${(err as Error).message}`);
    }
  }
  return items;
}

async function articleText(url: string): Promise<string> {
  const $ = cheerio.load(await getText(url, { timeoutMs: 30_000 }));
  $("script, style, nav, header, footer, aside").remove();
  const main = $("article").first().html() ?? $("main").first().html() ?? $("body").html() ?? "";
  return htmlToText(main).slice(0, 9000);
}

export const DealSchema = z.object({
  company: z.string(),
  website: z.string().nullable(),
  round: z.enum(["pre_seed", "seed", "series_a", "series_b", "series_c_plus", "debt", "other"]),
  amount_usd_m: z.number().nullable(), // millions of USD
  date: z.string().nullable(), // YYYY-MM-DD when stated
  investors: z.array(z.string()),
  sector: z.string(),
  hq_country: z.string().nullable(),
  description: z.string(), // one line: what they build
});
export type Deal = z.infer<typeof DealSchema>;

const DEALS_SYSTEM = `Extract startup funding deals from news items, answering only through the structured output.
One entry per company that raised money. Skip IPOs, acquisitions, results/profit news, layoffs and fund launches.
Convert amounts to millions of USD (1 crore INR ≈ 0.12 M USD; if the INR amount is given, convert it). Use null for
anything not stated. "website" only if the text states it. "description": what the company builds, max 15 words.`;

export async function extractDeals(items: NewsItem[]): Promise<Deal[]> {
  const deals: Deal[] = [];
  const singles = items.filter((i) => !i.roundup);
  const roundups = items.filter((i) => i.roundup);
  const batches: string[] = [];
  for (let i = 0; i < singles.length; i += 15) {
    batches.push(singles.slice(i, i + 15).map((n) => `- ${n.title}\n  ${n.summary}`).join("\n"));
  }
  for (const r of roundups) {
    try {
      batches.push(`# ${r.title}\n${await articleText(r.id)}`);
    } catch {
      batches.push(`- ${r.title}\n  ${r.summary}`);
    }
  }
  for (const input of batches) {
    const out = await askClaude({
      task: "radar.deals",
      promptVersion: "deals-v1",
      system: DEALS_SYSTEM,
      input,
      schema: z.object({ deals: z.array(DealSchema) }),
      model: "sonnet",
      effort: "low",
    });
    deals.push(...out.deals);
  }
  return deals;
}

// ---------- YC ----------

export interface YcCompany {
  slug: string;
  name: string;
  website: string;
  one_liner?: string;
  team_size?: number;
  batch?: string;
  status?: string;
  regions?: string[];
  all_locations?: string;
  isHiring?: boolean;
}

/** Hiring, active, past the 2-founders stage, and in India or fully remote. */
export function keepYc(c: YcCompany): boolean {
  return Boolean(
    c.isHiring &&
      c.website &&
      (c.status ?? "Active") === "Active" &&
      (c.team_size ?? 0) >= 3 &&
      (c.regions ?? []).some((r) => /^(india|south asia|fully remote)$/i.test(r)),
  );
}

export async function ycHiring(): Promise<YcCompany[]> {
  return (await getJson<YcCompany[]>("https://yc-oss.github.io/api/companies/hiring.json", { timeoutMs: 60_000 })).filter(keepYc);
}

// ---------- Hacker News "Who is hiring?" ----------

export interface HnPost {
  id: string;
  text: string;
}

const HN_OPEN = /\bremote\b[^.\n]{0,60}\b(worldwide|anywhere|global(ly)?|international|any (time ?zone|country)|apac|asia)\b|\b(worldwide|anywhere in the world|global(ly)? remote)\b/i;
const HN_INDIA = /\b(india|bengaluru|bangalore|hyderabad|pune|mumbai|delhi|gurgaon|gurugram|noida|chennai)\b/i;

/** Top-level posts of the latest thread that could take someone in India. */
export async function hnHiringPosts(): Promise<HnPost[]> {
  const search = await getJson<{ hits: { objectID: string; title: string }[] }>(
    "https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5",
  );
  const thread = search.hits.find((h) => /who is hiring/i.test(h.title));
  if (!thread) return [];
  const item = await getJson<{ children: { id: number; text: string | null }[] }>(`https://hn.algolia.com/api/v1/items/${thread.objectID}`, { timeoutMs: 60_000 });
  return item.children
    .filter((c) => c.text)
    .map((c) => ({ id: `hn:${c.id}`, text: htmlToText(c.text!) }))
    .filter((p) => HN_OPEN.test(p.text) || HN_INDIA.test(p.text));
}

export const HnCompanySchema = z.object({
  post_id: z.string(),
  company: z.string(),
  website: z.string().nullable(),
  hiring_engineers: z.boolean(),
  open_to_india: z.enum(["yes", "no", "unclear"]),
  roles: z.array(z.string()),
  email: z.string().nullable(), // a hiring email written in the post
  apply_url: z.string().nullable(),
});
export type HnCompany = z.infer<typeof HnCompanySchema>;

export async function extractHnCompanies(posts: HnPost[]): Promise<HnCompany[]> {
  const out: HnCompany[] = [];
  for (let i = 0; i < posts.length; i += 15) {
    const batch = posts.slice(i, i + 15);
    const res = await askClaude({
      task: "radar.hn",
      promptVersion: "hn-v1",
      system: `Extract the hiring company from each Hacker News "Who is hiring?" post, answering only through the structured
output. "open_to_india": "yes" if someone living in India can take the job (remote worldwide/anywhere/APAC, or based in
India), "no" if limited to other countries, "unclear" otherwise. Copy emails and URLs exactly as written (emails are
often obfuscated like "jobs [at] example.com": write them normally). Use null when absent.`,
      input: batch.map((p) => `### post_id: ${p.id}\n${p.text.slice(0, 2500)}`).join("\n\n"),
      schema: z.object({ companies: z.array(HnCompanySchema) }),
      model: "sonnet",
      effort: "low",
    });
    out.push(...res.companies);
  }
  return out;
}

// ---------- websites ----------

/** Finds official websites for companies the news didn't link (Claude with web search, batched). */
export async function findWebsites(companies: { name: string; context: string }[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let i = 0; i < companies.length; i += 10) {
    const res = await askClaude({
      task: "radar.websites",
      promptVersion: "websites-v1",
      system: "Find each company's official website with web search. Answer only through the structured output; use null when unsure — a wrong site is worse than none.",
      input: JSON.stringify(companies.slice(i, i + 10)),
      schema: z.object({ companies: z.array(z.object({ name: z.string(), website: z.string().nullable() })) }),
      tools: ["WebSearch"],
      model: "sonnet",
      effort: "low",
      timeoutMs: 6 * 60_000,
    });
    for (const c of res.companies) if (c.website) found.set(c.name, c.website);
  }
  return found;
}
