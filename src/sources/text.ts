// Text helpers shared by the job sources.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", rarr: "→", larr: "←", times: "×", euro: "€", pound: "£",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === "#") {
      const n = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

/** Job-description HTML → readable plain text (keeps paragraphs and bullet points). */
export function htmlToText(html: string): string {
  let s = html;
  // Some sources (Greenhouse, RSS) send entity-escaped HTML: "&lt;p&gt;" → "<p>"
  if (/&lt;\/?[a-z]/i.test(s)) s = decodeEntities(s);
  s = s
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|section|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(s)
    .replace(/[^\S\n]+/g, " ") // any whitespace except newlines (incl. non-breaking spaces)
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\n+(?=• )/g, "\n") // keep bullet lists tight
    .trim();
}

const LEGAL_SUFFIX = /\b(inc|llc|ltd|limited|pvt|private|corp|corporation|gmbh|plc|bv|co)\b\.?/g;

/** Stable key for a company across sources: "Supabase, Inc." and "supabase" → "supabase". */
export function companySlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "") // strip accents
    .replace(/&/g, " and ")
    .replace(LEGAL_SUFFIX, " ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function parseDate(value: string | number | undefined | null): Date | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function unique<T>(items: (T | null | undefined | false | "")[]): T[] {
  return [...new Set(items.filter(Boolean) as T[])];
}

/**
 * For sources that only list jobs in one country (Naukri, Internshala, India
 * searches on Indeed/LinkedIn, ...): make the country explicit, so small towns
 * missing from any city list still count as that country.
 */
export function withCountry(location: string | null | undefined, country: string): string {
  const loc = (location ?? "").trim();
  if (!loc) return country;
  return new RegExp(`\\b${country}\\b`, "i").test(loc) ? loc : `${loc}, ${country}`;
}
