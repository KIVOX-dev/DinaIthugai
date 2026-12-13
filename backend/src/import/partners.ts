/** RSS news sources: feed parsing, category mapping, and the source runner that queues stories for admin verification. */
import { IMPORTED_ARTICLE_DAYS, POLITICS, clean, ensureCategory, sleep, type RunCtx } from "./dinamalar";

const UA = "DinaIdhigaiBot/1.0";

export type PartnerKey = "hindutamil" | "timesnow" | "indianexpress" | "economictimes";
export type Partner = { key: PartnerKey; feed: string; host: string; defaultCategory?: string };

export const PARTNERS: Partner[] = [
  { key: "hindutamil", feed: "https://www.hindutamil.in/feed", host: "www.hindutamil.in" },
  { key: "timesnow", feed: "https://tamil.timesnownews.com/feeds/gns-ta-latest.xml", host: "tamil.timesnownews.com" },
  { key: "indianexpress", feed: "https://tamil.indianexpress.com/rss", host: "tamil.indianexpress.com" },
  // Business / personal-finance feed: everything goes to Business.
  { key: "economictimes", feed: "https://tamil.economictimes.com/sitemap/rssfeed.xml", host: "tamil.economictimes.com", defaultCategory: "business" },
];

/** Our categories (slug + names) that partner stories can land in. Sub-categories are the priority districts. */
export const CATEGORIES: Record<string, { ta: string; en: string; parent?: string }> = {
  "tamil-nadu": { ta: "தமிழ்நாடு", en: "Tamil Nadu" },
  coimbatore: { ta: "கோவை", en: "Coimbatore", parent: "tamil-nadu" },
  chennai: { ta: "சென்னை", en: "Chennai", parent: "tamil-nadu" },
  madurai: { ta: "மதுரை", en: "Madurai", parent: "tamil-nadu" },
  nilgiris: { ta: "நீலகிரி", en: "Nilgiris", parent: "tamil-nadu" },
  tiruppur: { ta: "திருப்பூர்", en: "Tiruppur", parent: "tamil-nadu" },
  erode: { ta: "ஈரோடு", en: "Erode", parent: "tamil-nadu" },
  india: { ta: "இந்தியா", en: "India" },
  world: { ta: "உலகம்", en: "World" },
  politics: { ta: "அரசியல்", en: "Politics" },
  business: { ta: "வணிகம்", en: "Business" },
  sports: { ta: "விளையாட்டு", en: "Sports" },
  cinema: { ta: "சினிமா", en: "Cinema" },
  education: { ta: "கல்வி", en: "Education" },
  health: { ta: "ஆரோக்கியம்", en: "Health" },
  spirituality: { ta: "ஆன்மிகம்", en: "Spirituality" },
};

/** Ordered: the first rule matching the story's URL path + section name wins. Unmatched stories are skipped. */
const RULES: [RegExp, string][] = [
  [/\blive\b|live-?updates|liveblog|நேரலை/i, ""], // live blogs change all day: never import
  [/astrology|horoscope|rasi-?palan|ஜோதிட|ராசி|opinion|editorial|கருத்து|lifestyle|லைஃப்ஸ்டைல்|லைப்ஸ்டைல்|food|உணவு|recipe|photos?\b|gallery|videos?\b|web-?stories/i, ""],
  [/coimbatore|kovai|கோவை|கோயம்புத்தூர்/i, "coimbatore"],
  [/nilgiris|ooty|நீலகிரி|உதகை/i, "nilgiris"],
  [/tiruppur|திருப்பூர்/i, "tiruppur"],
  [/\berode\b|ஈரோடு/i, "erode"],
  [/madurai|மதுரை/i, "madurai"],
  [/chennai|சென்னை/i, "chennai"],
  [/sports?|cricket|football|விளையாட்டு|கிரிக்கெட்/i, "sports"],
  [/cinema|entertainment|movies?|\bott\b|tamil-?cinema|சினிமா|பொழுதுபோக்கு|திரை/i, "cinema"],
  [/business|finance|market|economy|money|banking|\btax\b|stocks?|gold-rate|வணிகம்|பொருளாதார|நிதி/i, "business"],
  [/education|jobs?|career|exams?\b|கல்வி|வேலை/i, "education"],
  [/health|ஆரோக்கிய|மருத்துவ|உடல்நல/i, "health"],
  [/spiritual|devotional|temple|ஆன்மிக|கோயில்/i, "spirituality"],
  [/world|international|உலகம்|சர்வதேச/i, "world"],
  [/\bindia\b|national|இந்தியா|தேசிய/i, "india"],
  [/tamil-?nadu|tamilnadu|தமிழ்நாடு|தமிழகம்|puducherry|புதுச்சேரி|politics|அரசியல்/i, "tamil-nadu"],
];

/** Picks our category for a story from its URL path and the partner's section name ("" = skip the story). */
export function mapCategory(url: string, section: string | undefined, partner: Pick<Partner, "defaultCategory">, text = ""): string {
  const path = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return url;
    }
  })();
  const key = `${path} ${section ?? ""}`;
  let cat = partner.defaultCategory ?? "";
  if (!partner.defaultCategory || RULES[0][0].test(key)) {
    for (const [re, slug] of RULES) {
      if (re.test(key)) {
        cat = slug;
        break;
      }
    }
  }
  // Like Dinamalar: Tamil Nadu stories about parties, ministers, elections go to Politics.
  if ((cat === "tamil-nadu" || /politics|அரசியல்/i.test(section ?? "")) && cat !== "" && POLITICS.test(text)) return "politics";
  return cat;
}

export type FeedItem = { url: string; title: string; publishedAt?: Date };

/** Reads <item>s (RSS 2.0) from a feed, newest first. */
export function parseFeed(xml: string): FeedItem[] {
  const tag = (s: string, t: string) => s.match(new RegExp(`<${t}\\b[^>]*>(?:\\s*<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>\\s*)?</${t}>`))?.[1]?.trim();
  const items = [...xml.matchAll(/<item\b[\s\S]*?<\/item>/g)].map((m) => {
    const s = m[0];
    const url = clean(tag(s, "link") ?? "");
    const date = tag(s, "pubDate");
    return { url, title: clean(tag(s, "title") ?? ""), publishedAt: date && !isNaN(Date.parse(date)) ? new Date(date) : undefined };
  });
  return items.filter((i) => /^https?:\/\//.test(i.url)).sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0));
}

export type PartnerStory = { url: string; title: string; paragraphs: string[]; imageUrl?: string; publishedAt?: Date; section?: string };

/** Longest body we send to the AI (it rewrites everything it gets back, so very long pieces are trimmed by sentence). */
const MAX_BODY_CHARS = 4000;

/** Splits plain article text into paragraphs of about three sentences (the partners' articleBody has no breaks). */
export function toParagraphs(text: string, maxChars = MAX_BODY_CHARS): string[] {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?।])\s+(?=\S)/);
  const out: string[] = [];
  let total = 0;
  let cur: string[] = [];
  for (const s of sentences) {
    if (total + s.length > maxChars && out.length + (cur.length ? 1 : 0) > 0) break;
    cur.push(s);
    total += s.length + 1;
    if (cur.length >= 3) {
      out.push(cur.join(" "));
      cur = [];
    }
  }
  if (cur.length) out.push(cur.join(" "));
  return out.filter((p) => p.length > 1);
}

/** Reads a partner article page through its schema.org NewsArticle JSON-LD. */
export function parsePartnerArticle(html: string, url: string): PartnerStory | null {
  const blocks = [...html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => {
      try {
        return JSON.parse(m[1].trim());
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .flatMap((j) => (Array.isArray(j) ? j : j["@graph"] ?? [j])) as Record<string, unknown>[];
  const art = blocks.find((j) => /NewsArticle|ReportageNewsArticle|^Article$/.test(String(j["@type"])));
  if (!art) return null;
  const body = clean(String(art.articleBody ?? ""));
  const title = clean(String(art.headline ?? art.name ?? ""));
  if (!title || body.length < 200) return null;
  const img = art.image as unknown;
  const first = Array.isArray(img) ? img[0] : img;
  const ogImage = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/)?.[1];
  const imageUrl = (typeof first === "string" ? first : (first as { url?: string } | undefined)?.url) ?? (ogImage ? clean(ogImage) : undefined);
  const date = String(art.datePublished ?? "");
  const section = Array.isArray(art.articleSection) ? String(art.articleSection[0] ?? "") : art.articleSection ? String(art.articleSection) : undefined;
  return { url, title, paragraphs: toParagraphs(body), imageUrl, publishedAt: date && !isNaN(Date.parse(date)) ? new Date(date) : undefined, section };
}

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "text/html,application/xml,*/*", "accept-language": "ta,en;q=0.5" }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}

/**
 * Reads one RSS source into the external news verification queue. Only items on the source's own host are fetched;
 * live blogs, horoscopes etc. are skipped by URL before any download. No photograph is downloaded, nothing is published.
 */
export async function runRssSource(source: { key: string; endpoint: string; host?: string; perRun: number; defaultCategory?: string }, ctx: RunCtx) {
  const known = PARTNERS.find((p) => p.key === source.key);
  const host = source.host || known?.host || new URL(source.endpoint).host;
  const partner = { defaultCategory: source.defaultCategory || known?.defaultCategory };
  const items = parseFeed(await (await get(source.endpoint)).text());
  const cutoff = Date.now() - IMPORTED_ARTICLE_DAYS * 86_400_000;
  let taken = 0;
  for (const item of items) {
    if (taken >= source.perRun) break;
    let itemHost = "";
    try {
      itemHost = new URL(item.url).host;
    } catch {
      continue;
    }
    if (itemHost !== host) continue; // only the publisher's own articles
    ctx.result.checked++;
    try {
      if (await ctx.isKnown(item.url)) {
        ctx.result.skipped++;
        continue;
      }
      if (item.publishedAt && item.publishedAt.getTime() < cutoff) {
        ctx.result.skipped++;
        continue;
      }
      if (RULES.slice(0, 2).some(([re]) => re.test(new URL(item.url).pathname))) {
        ctx.result.skipped++;
        continue;
      }
      await sleep(800); // be gentle with their servers
      const story = parsePartnerArticle(await (await get(item.url)).text(), item.url);
      if (!story || !story.paragraphs.length) {
        ctx.result.skipped++;
        continue;
      }
      const slug = mapCategory(item.url, story.section, partner, `${story.title} ${story.paragraphs[0] ?? ""}`);
      if (!slug) {
        ctx.result.skipped++;
        continue;
      }
      const c = CATEGORIES[slug];
      const cat = await ensureCategory({ path: "", category: slug, name: { ta: c.ta, en: c.en }, parent: c.parent });
      await ctx.ingest({ url: item.url, title: story.title, paragraphs: story.paragraphs, publishedAt: story.publishedAt ?? item.publishedAt, categoryId: cat._id, categoryName: story.section });
      taken++;
    } catch (e) {
      ctx.result.failed++;
      ctx.result.errors.push(`${item.url}: ${(e as Error).message}`);
    }
  }
}

/** Manual entry point kept for older callers: runs every enabled RSS source now. */
export async function importPartners() {
  const { runDueSources } = await import("./sources");
  return runDueSources("manual", { kind: "rss", ignoreSchedule: true });
}
