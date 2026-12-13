/**
 * External news ingestion: every fetched story is stored with its permitted original, reworded by the existing AI
 * provider chain (one call; the provider layer already falls back across keys), and placed in the admin verification
 * queue. Nothing here ever publishes, and nothing downloads the publisher's photograph.
 */
import crypto from "node:crypto";
import type { Types } from "mongoose";
import { connectDB } from "../db";
import { Article, User, type ArticleDoc } from "../models";
import { paraphraseNews } from "../ai/rewrite";
import { invalidatePublic } from "../articles/cache";
import { uniqueSlug } from "../articles/service";
import { audit, notify } from "../services/platform";
import { forbidden, notFound, ServiceError, type Principal } from "../services/common";
import { can } from "../shared/permissions";
import { htmlToText, slugify } from "../text";

export const BYLINE = "தின இதிகை செய்திக் குழு";

export type IncomingStory = {
  url: string;
  title: string;
  paragraphs: string[];
  publishedAt?: Date;
  categoryId: Types.ObjectId;
  categoryName?: string;
  location?: string;
};

export type IngestSource = { _id: Types.ObjectId; name: string; publisher: string; attribution?: string };

/** Per-run state shared across stories so a failing AI provider is not hammered. */
export type RunState = { aiAllowed: boolean; consecutiveAiFailures: number };
export const newRunState = (): RunState => ({ aiAllowed: true, consecutiveAiFailures: 0 });

export type IngestOutcome = "imported" | "duplicate_url" | "imported_ai_failed" | "imported_ai_pending" | "imported_duplicate";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const MAX_ORIGINAL_CHARS = 20_000;

/* ------------------------------ duplicate detection ------------------------------ */

const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1),
  );

/** Jaccard similarity of word sets (works for Tamil and English; no stemming claimed). */
export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export type DuplicateCandidate = { article: unknown; score: number; reason: string };

/**
 * Looks for the same story among recent articles: identical original URL is handled by the unique index; here we
 * compare headlines and the opening text of anything created in the last three days.
 */
export async function findDuplicates(title: string, text: string, excludeId?: unknown): Promise<DuplicateCandidate[]> {
  const since = new Date(Date.now() - 3 * 86_400_000);
  const recent = await Article.find({ createdAt: { $gte: since }, deletedAt: { $exists: false }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) } as never)
    .select("title external.originalTitle external.originalText searchText")
    .limit(400)
    .lean();
  const lead = text.slice(0, 600);
  const out: DuplicateCandidate[] = [];
  for (const r of recent) {
    const titles = [r.external?.originalTitle, r.title?.ta, r.title?.en].filter(Boolean) as string[];
    const t = Math.max(0, ...titles.map((x) => similarity(title, x)));
    const body = r.external?.originalText ?? r.searchText?.ta ?? r.searchText?.en ?? "";
    const c = body ? similarity(lead, body.slice(0, 600)) : 0;
    const score = Math.max(t, c);
    if (score >= 0.55) out.push({ article: r._id, score: Math.round(score * 100) / 100, reason: t >= c ? "similar headline" : "similar opening text" });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}

/* ------------------------------------ helpers ------------------------------------ */

export const inputHash = (title: string, paragraphs: string[]) => crypto.createHash("sha256").update(JSON.stringify([title, paragraphs])).digest("hex");

/** Fields of a successfully rewritten article (Tamil title + HTML body), ready for $set. */
async function rewrittenFields(id: unknown, title: string, paragraphs: string[], existingSlug?: string | null) {
  const body = paragraphs.map((p) => `<p>${esc(p)}</p>`).join("");
  const excerpt = paragraphs[0]?.slice(0, 280) ?? "";
  return {
    "title.ta": title,
    "body.ta": body,
    "excerpt.ta": excerpt,
    "searchText.ta": htmlToText([title, excerpt, body].join(" ")),
    "languageAvailability.ta": true,
    "slug.ta": existingSlug || (await uniqueSlug("ta", slugify(title), id)),
  };
}

/** Admins who should hear about AI trouble in the verification queue. */
async function notifyAdmins(title: string, body: string, dedupeKey: string) {
  const admins = await User.find({ accountStatus: "active", role: { $in: ["admin", "super_admin"] } }).select("_id").limit(20).lean();
  await Promise.all(
    admins.map((u) => notify(String(u._id), { type: "external.ai_failed", title: { en: title, ta: title }, body: { en: body, ta: body }, link: "/admin/moderation?source=external&aiStatus=failed", dedupeKey, email: false })),
  );
}

/* ------------------------------------ ingest ------------------------------------- */

/** Stores one fetched story in the verification queue (status "submitted"). Never publishes. */
export async function ingestExternal(source: IngestSource, story: IncomingStory, actor: { id: string }, state: RunState): Promise<{ outcome: IngestOutcome; id?: string; error?: string }> {
  await connectDB();
  if (await Article.exists({ "importedFrom.url": story.url })) return { outcome: "duplicate_url" };

  const original = story.paragraphs.join("\n\n").slice(0, MAX_ORIGINAL_CHARS);
  const duplicates = await findDuplicates(story.title, original);
  const nearIdentical = duplicates.some((d) => d.score >= 0.9);
  const hash = inputHash(story.title, story.paragraphs);

  // Cache: an identical text that was already rewritten is reused instead of calling the AI again.
  const cached = await Article.findOne({ "external.inputHash": hash, "external.ai.status": "done" }).select("title body").lean();

  let rewrite: { title: string; paragraphs: string[]; provider: string; model: string } | null = null;
  let aiStatus: "done" | "failed" | "pending" | "skipped_duplicate" = "pending";
  let aiError: string | undefined;
  let attempts = 0;
  if (cached?.title?.ta && cached.body?.ta) {
    aiStatus = "done";
  } else if (nearIdentical) {
    aiStatus = "skipped_duplicate"; // do not spend tokens on what looks like a story we already have
  } else if (state.aiAllowed) {
    attempts = 1;
    try {
      rewrite = await paraphraseNews(story.title, story.paragraphs);
      aiStatus = "done";
      state.consecutiveAiFailures = 0;
    } catch (e) {
      aiStatus = "failed";
      aiError = (e as Error).message.slice(0, 300);
      // The provider is probably out of quota: leave the rest of this run as "pending" for a later run.
      if (++state.consecutiveAiFailures >= 3) state.aiAllowed = false;
    }
  }

  let created: ArticleDoc & { _id: unknown };
  try {
    created = (await Article.create({
      title: { ta: "", en: "" },
      body: { ta: "", en: "" },
      excerpt: { ta: "", en: "" },
      preferredLanguage: "ta",
      category: story.categoryId,
      location: story.location,
      source: "external",
      status: "submitted",
      createdBy: actor.id,
      authorName: BYLINE,
      credits: source.attribution || `Source: ${source.publisher}`,
      importedFrom: { url: story.url },
      submission: { submittedAt: new Date() },
      external: {
        newsSource: source._id,
        publisher: source.publisher,
        originalTitle: story.title.slice(0, 400),
        originalUrl: story.url,
        originalPublishedAt: story.publishedAt && !isNaN(+story.publishedAt) ? story.publishedAt : undefined,
        originalText: original,
        originalCategory: story.categoryName,
        originalLocation: story.location,
        inputHash: hash,
        ai: { status: aiStatus, provider: rewrite?.provider, model: rewrite?.model, attempts, error: aiError, at: attempts ? new Date() : undefined, cachedFrom: cached?._id },
        duplicates,
        duplicateReviewed: duplicates.length === 0,
      },
      revision: 1,
    })) as unknown as ArticleDoc & { _id: unknown };
  } catch (e) {
    if ((e as { code?: number }).code === 11000) return { outcome: "duplicate_url" }; // a concurrent run got there first
    throw e;
  }

  if (rewrite) await Article.updateOne({ _id: created._id }, { $set: await rewrittenFields(created._id, rewrite.title, rewrite.paragraphs) });
  else if (cached?.title?.ta && cached.body?.ta) {
    const paragraphs = [...cached.body.ta.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => htmlToText(m[1]));
    await Article.updateOne({ _id: created._id }, { $set: await rewrittenFields(created._id, cached.title.ta, paragraphs.length ? paragraphs : [htmlToText(cached.body.ta)]) });
  }

  const id = String(created._id);
  const outcome: IngestOutcome = aiStatus === "failed" ? "imported_ai_failed" : aiStatus === "pending" ? "imported_ai_pending" : duplicates.length ? "imported_duplicate" : "imported";
  return { outcome, id, error: aiError };
}

/** Called after a run: one notification summarising stories the AI could not rewrite. */
export async function reportAiFailures(sourceName: string, failed: number) {
  if (!failed) return;
  const day = new Date().toISOString().slice(0, 13);
  await notifyAdmins(`AI rewrite failed for ${failed} ${sourceName} article(s)`, "They are waiting in External news verification. Retry the rewrite or rewrite them by hand.", `ai_failed:${sourceName}:${day}`);
}

/* ----------------------------- rewrite (retry / backlog) ----------------------------- */

const originalParagraphs = (a: ArticleDoc) => (a.external?.originalText ?? "").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

async function rewriteOne(a: ArticleDoc & { _id: unknown }) {
  const paragraphs = originalParagraphs(a);
  const title = a.external?.originalTitle ?? "";
  if (!title || !paragraphs.length) throw new ServiceError("invalid", "This article has no original text to rewrite.");
  await Article.updateOne({ _id: a._id }, { $set: { "external.ai.status": "processing" }, $inc: { "external.ai.attempts": 1 } });
  try {
    const r = await paraphraseNews(title, paragraphs);
    await Article.updateOne(
      { _id: a._id },
      { $set: { ...(await rewrittenFields(a._id, r.title, r.paragraphs, a.slug?.ta)), "external.ai.status": "done", "external.ai.provider": r.provider, "external.ai.model": r.model, "external.ai.at": new Date() }, $unset: { "external.ai.error": 1 } },
    );
    return { ok: true as const };
  } catch (e) {
    const error = (e as Error).message.slice(0, 300);
    await Article.updateOne({ _id: a._id }, { $set: { "external.ai.status": "failed", "external.ai.error": error, "external.ai.at": new Date() } });
    return { ok: false as const, error };
  }
}

/** Admin action: rewrite again. A successful rewrite is never redone unless `force` is given. */
export async function retryRewrite(actor: Principal, id: string, force = false) {
  await connectDB();
  if (!can(actor, "articles.review")) throw forbidden();
  const a = await Article.findOne({ _id: id, source: "external", deletedAt: { $exists: false } }).lean();
  if (!a) throw notFound();
  if (["published", "scheduled"].includes(a.status)) throw new ServiceError("conflict", "Unpublish the article before rewriting it.");
  if (a.external?.ai?.status === "done" && !force) throw new ServiceError("conflict", "This article was already rewritten. Use “rewrite again” to replace the current text.");
  const r = await rewriteOne(a as never);
  await audit(actor, "external.ai_retry", { type: "article", id }, { ok: r.ok });
  if (!r.ok) throw new ServiceError("unavailable", `The AI rewrite failed again: ${r.error}`);
  await invalidatePublic();
  return { ok: true };
}

/** Admin action: the editor rewrote the text by hand, which stands in for the AI rewrite. */
export async function markManualRewrite(actor: Principal, id: string) {
  await connectDB();
  if (!can(actor, "articles.edit")) throw forbidden();
  const a = await Article.findOne({ _id: id, source: "external", deletedAt: { $exists: false } }).lean();
  if (!a) throw notFound();
  if (!a.title?.ta && !a.title?.en) throw new ServiceError("invalid", "Write the headline and article first.");
  const orig = htmlToText((a.external?.originalText ?? "").slice(0, 3000));
  const mine = htmlToText(a.body?.ta || a.body?.en || "").slice(0, 3000);
  if (!mine) throw new ServiceError("invalid", "Write the article text first.");
  if (similarity(orig, mine) > 0.85) throw new ServiceError("invalid", "The text is still almost identical to the original. Rewrite it in your own words.");
  await Article.updateOne({ _id: a._id }, { $set: { "external.ai.status": "manual", "external.ai.at": new Date() }, $unset: { "external.ai.error": 1 } });
  await audit(actor, "external.manual_rewrite", { type: "article", id });
  return { ok: true };
}

/** Cron: works through stories left "pending" (AI was busy) and a few earlier failures, a handful per run. */
export async function processRewriteBacklog(limit = 5) {
  await connectDB();
  const hourAgo = new Date(Date.now() - 3600_000);
  const due = await Article.find({
    source: "external",
    deletedAt: { $exists: false },
    status: { $in: ["submitted", "in_review"] },
    $or: [{ "external.ai.status": "pending" }, { "external.ai.status": "failed", "external.ai.attempts": { $lt: 3 }, "external.ai.at": { $lt: hourAgo } }],
  })
    .sort({ createdAt: 1 })
    .limit(limit)
    .lean();
  let done = 0;
  let failed = 0;
  for (const a of due) {
    const r = await rewriteOne(a as never);
    if (r.ok) done++;
    else {
      failed++;
      if (failed >= 2) break; // provider still struggling: stop for now
    }
  }
  if (failed) await reportAiFailures("backlog", failed);
  return { rewritten: done, failed };
}
