/** Imports news stories from the configured RSS feeds (see PARTNERS), reworded with AI and published with their photo. */
import { connectDB } from "../db";
import { env } from "../env";
import { Article, MediaAsset, User } from "../models";
import { saveArticle, transitionArticle } from "../articles/service";
import { removeAssetObjects, uploadImage } from "../services/media";
import { toPrincipal } from "../services/auth";
import { wordCount } from "../text";
import { paraphraseNews } from "../ai/rewrite";
import { IMPORTED_ARTICLE_DAYS, POLITICS, clean, ensureCategory, esc, sleep, type ImportResult } from "./dinamalar";

const UA = "DinaIdhigaiBot/1.0";
const BYLINE = "தின இதிகை செய்திக் குழு";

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
const CATEGORIES: Record<string, { ta: string; en: string; parent?: string }> = {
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

const enabled = () => new Set(env().PARTNER_SOURCES.split(",").map((s) => s.trim()).filter(Boolean));

let running = false;
let lastRun: { startedAt: Date; finishedAt?: Date; result?: Record<string, ImportResult>; error?: string } | null = null;

export function partnerImportStatus() {
  return { running, lastRun };
}

/** Imports up to `perSource` new stories from every enabled partner feed. Never runs twice at once. */
export async function importPartners(opts: { perSource?: number } = {}): Promise<Record<string, ImportResult>> {
  if (running) return {};
  running = true;
  lastRun = { startedAt: new Date() };
  try {
    await connectDB();
    const adminDoc = await User.findOne({ role: "admin", accountStatus: "active" }).sort({ createdAt: 1 });
    if (!adminDoc) throw new Error("No active admin account to attribute imported articles to.");
    const actor = toPrincipal(adminDoc);
    const perSource = opts.perSource ?? env().PARTNER_PER_RUN;
    const results: Record<string, ImportResult> = {};
    let aiFailures = 0;
    for (const partner of PARTNERS.filter((p) => enabled().has(p.key))) {
      const result: ImportResult = { checked: 0, imported: 0, skipped: 0, failed: 0, errors: [] };
      results[partner.key] = result;
      let items: FeedItem[];
      try {
        items = parseFeed(await (await get(partner.feed)).text());
      } catch (e) {
        result.errors.push(`feed: ${(e as Error).message}`);
        continue;
      }
      const cutoff = Date.now() - IMPORTED_ARTICLE_DAYS * 86_400_000;
      for (const item of items) {
        if (result.imported >= perSource) break;
        if (new URL(item.url).host !== partner.host) continue; // only the partner's own articles
        result.checked++;
        try {
          if (await Article.exists({ "importedFrom.url": item.url })) {
            result.skipped++;
            continue;
          }
          if (item.publishedAt && item.publishedAt.getTime() < cutoff) {
            result.skipped++;
            continue;
          }
          // Cheap pre-check from the URL alone, so live blogs / horoscopes are not even downloaded.
          if (RULES.slice(0, 2).some(([re]) => re.test(new URL(item.url).pathname))) {
            result.skipped++;
            continue;
          }
          await sleep(800); // be gentle with their servers
          const story = parsePartnerArticle(await (await get(item.url)).text(), item.url);
          if (!story || !story.paragraphs.length || !story.imageUrl) {
            result.skipped++;
            continue;
          }
          const slug = mapCategory(item.url, story.section, partner, `${story.title} ${story.paragraphs[0] ?? ""}`);
          if (!slug) {
            result.skipped++;
            continue;
          }
          let title = story.title;
          let paragraphs = story.paragraphs;
          let reworded = false;
          for (let attempt = 1; attempt <= 2 && !reworded; attempt++) {
            try {
              const r = await paraphraseNews(story.title, story.paragraphs);
              title = r.title;
              paragraphs = r.paragraphs;
              reworded = true;
              aiFailures = 0;
            } catch (e) {
              if (attempt === 2) result.errors.push(`ai ${item.url}: ${(e as Error).message}`);
            }
          }
          if (!reworded) {
            result.skipped++;
            if (++aiFailures >= 3) {
              result.errors.push("stopped early: the AI provider kept failing (daily limit?)");
              return results;
            }
            continue;
          }
          let featuredImage: string | undefined;
          try {
            const buf = Buffer.from(await (await get(story.imageUrl)).arrayBuffer());
            const media = await uploadImage(actor, { buffer: buf, name: `import-${Date.now()}.jpg` }, { alt: { ta: title } }, { skipRateLimit: true });
            featuredImage = media.id;
            await MediaAsset.updateOne({ _id: media.id }, { $set: { origin: "partner" } });
          } catch (e) {
            result.errors.push(`image ${item.url}: ${(e as Error).message}`);
          }
          if (!featuredImage) {
            result.skipped++; // every story on the site carries a photo
            continue;
          }
          const c = CATEGORIES[slug];
          const cat = await ensureCategory({ path: "", category: slug, name: { ta: c.ta, en: c.en }, parent: c.parent });
          const body = paragraphs.map((p) => `<p>${esc(p)}</p>`).join("");
          const saved = await saveArticle(actor, null, {
            title: { ta: title, en: "" },
            subtitle: { ta: "", en: "" },
            excerpt: { ta: paragraphs[0].slice(0, 280), en: "" },
            body: { ta: body, en: "" },
            preferredLanguage: "ta",
            category: String(cat._id),
            featuredImage,
            featuredCaption: { ta: "", en: "" },
            authorName: BYLINE,
            authorId: String(adminDoc._id),
          });
          try {
            await Article.updateOne({ _id: saved.id }, { $set: { "importedFrom.url": item.url } });
          } catch (e) {
            if ((e as { code?: number }).code === 11000) {
              // imported by another run in the meantime: drop our copy and its photo
              await Article.deleteOne({ _id: saved.id });
              const m = await MediaAsset.findById(featuredImage);
              if (m) {
                await removeAssetObjects(m);
                await MediaAsset.deleteOne({ _id: m._id });
              }
              result.skipped++;
              continue;
            }
            throw e;
          }
          if (wordCount(body) > 0) {
            await transitionArticle(actor, saved.id, "published");
            const when = story.publishedAt ?? item.publishedAt;
            if (when && !isNaN(+when)) await Article.updateOne({ _id: saved.id }, { $set: { publishedAt: when } });
          }
          result.imported++;
        } catch (e) {
          result.failed++;
          result.errors.push(`${item.url}: ${(e as Error).message}`);
        }
      }
    }
    lastRun.result = results;
    return results;
  } catch (e) {
    lastRun.error = (e as Error).message;
    throw e;
  } finally {
    lastRun.finishedAt = new Date();
    running = false;
  }
}
