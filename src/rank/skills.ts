/**
 * Skills overlap between a job description and your verified skills — the
 * cheap stand-in for semantic matching, used to decide which jobs Claude reviews.
 */

// Technology terms we look for in descriptions, with spellings that mean the same thing.
// Keys are canonical names; your verified skills are mapped onto these keys too.
const TECH: Record<string, RegExp> = {
  javascript: /\bjavascript\b|(?<!\.)\bjs\b|\bes6\b/i, // "JS", but not the ".js" in Node.js
  typescript: /\btypescript\b|\bts\b/i,
  react: /\breact(\.js|js)?\b(?!\s*native)/i,
  nextjs: /\bnext(\.js|js)\b/i,
  node: /\bnode(\.js|js)?\b/i,
  express: /\bexpress(\.js|js)\b|\b(node(\.js)?|mern)\b[^.]{0,20}\bexpress\b/i, // not the English verb
  html: /\bhtml5?\b/i,
  css: /\bcss3?\b/i,
  tailwind: /\btailwind\b/i,
  sql: /\bsql\b/i,
  postgres: /\bpostgres(ql)?\b/i,
  mysql: /\bmysql\b/i,
  mongodb: /\bmongo(db)?\b/i,
  prisma: /\bprisma\b/i,
  supabase: /\bsupabase\b/i,
  firebase: /\bfirebase\b/i,
  redis: /\bredis\b/i,
  graphql: /\bgraphql\b/i,
  rest: /\brestful\b|\brest\s*(apis?|services?|endpoints?)\b/i, // not "the rest of"
  git: /\bgit(hub|lab)?\b/i,
  docker: /\bdocker\b/i,
  kubernetes: /\bkubernetes\b|\bk8s\b/i,
  aws: /\baws\b|amazon web services/i,
  gcp: /\bgcp\b|google cloud/i,
  azure: /\bazure\b/i,
  vercel: /\bvercel\b/i,
  python: /\bpython\b/i,
  django: /\bdjango\b/i,
  flask: /\bflask\b/i,
  fastapi: /\bfastapi\b/i,
  java: /\bjava\b(?!script)/i,
  spring: /\bspring\s*boot\b|\bspring (framework|mvc|cloud)\b/i, // not the season
  kotlin: /\bkotlin\b/i,
  go: /\bgolang\b|\bgo\b(?= (developer|engineer|language|lang))/i,
  rust: /\brust\b/i,
  cpp: /\bc\+\+/i,
  csharp: /\bc#|\.net\b/i,
  php: /\bphp\b|\blaravel\b/i,
  ruby: /\bruby\b|\brails\b/i,
  angular: /\bangular\b/i,
  vue: /\bvue(\.js|js)?\b/i,
  react_native: /\breact native\b/i,
  flutter: /\bflutter\b|\bdart\b/i,
  android: /\bandroid\b/i,
  ios: /\bios\b|\bswift\b/i,
  llm: /\bllms?\b|large language model|genai|generative ai|\bopenai\b|\bgemini\b|\bclaude\b/i,
  ml: /\bmachine learning\b|\bpytorch\b|\btensorflow\b|\bml\b/i,
  dsa: /data structures|algorithms/i,
  jwt: /\bjwt\b|\boauth\b/i,
};

/** Your skill names ("React.js", "Prisma ORM", "Gemini API") → canonical keys above. */
export function canonicalSkills(skills: Iterable<string>): Set<string> {
  const keys = new Set<string>();
  for (const skill of skills) {
    for (const [key, re] of Object.entries(TECH)) if (re.test(skill)) keys.add(key);
  }
  return keys;
}

export function techIn(text: string): Set<string> {
  return new Set(Object.entries(TECH).filter(([, re]) => re.test(text)).map(([k]) => k));
}

/** Share of the job's technologies you have (0..1). No tech named at all → 0.5 (neutral). */
export function skillsCoverage(jd: string, title: string, mine: Set<string>): number {
  const wanted = techIn(`${title}\n${jd}`);
  if (!wanted.size) return 0.5;
  let have = 0;
  for (const k of wanted) if (mine.has(k)) have++;
  return have / wanted.size;
}
