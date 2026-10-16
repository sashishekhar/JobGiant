import { XMLParser } from "fast-xml-parser";
import { getText } from "../http";
import { decodeEntities, htmlToText, parseDate } from "../text";
import type { RawJob } from "../types";

// We Work Remotely category RSS feeds. Item titles look like "Company: Role".

const FEEDS = [
  "https://weworkremotely.com/categories/remote-full-stack-programming-jobs.rss",
  "https://weworkremotely.com/categories/remote-back-end-programming-jobs.rss",
  "https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss",
];

interface WwrItem {
  title?: string;
  link?: string;
  guid?: string | { "#text"?: string };
  pubDate?: string;
  region?: string;
  country?: string;
  type?: string;
  description?: string;
}

const parser = new XMLParser({ ignoreAttributes: true, processEntities: false });

export function parseWwr(xml: string): RawJob[] {
  const channel = parser.parse(xml)?.rss?.channel;
  const items: WwrItem[] = Array.isArray(channel?.item) ? channel.item : channel?.item ? [channel.item] : [];
  return items
    .filter((i) => i.title && i.link)
    .map((i) => {
      const [company, ...rest] = decodeEntities(String(i.title)).split(": ");
      const guid = typeof i.guid === "object" ? i.guid["#text"] : i.guid;
      const where = [i.region, i.country].filter((s) => s && String(s).trim()).join(", ");
      return {
        source: "wwr",
        sourceJobId: guid || i.link!,
        company: { name: rest.length ? company!.trim() : "Unknown" },
        title: (rest.length ? rest.join(": ") : company!).trim(),
        url: i.link!,
        locationRaw: where ? `Remote (${where})` : "Remote",
        workplaceType: "remote" as const,
        jdText: htmlToText(i.description ?? ""),
        postedAt: parseDate(i.pubDate),
        tags: i.type ? [i.type] : [],
      };
    });
}

export async function fetchWwr(): Promise<RawJob[]> {
  const byId = new Map<string, RawJob>();
  for (const feed of FEEDS) for (const job of parseWwr(await getText(feed))) byId.set(job.sourceJobId, job);
  return [...byId.values()];
}
