/** Centralised moderation: separate verification checks, manual photograph attachment and rights, dashboard counts. */
import sharp from "sharp";
import { z } from "zod";
import { connectDB, oid } from "../db";
import { Article, EditorialReview, MediaAsset, NewsSource, User } from "../models";
import { ServiceError, forbidden, invalid, notFound, type Principal } from "../services/common";
import { audit } from "../services/platform";
import { replaceMedia, mediaUrl, toMediaDTO, syncMediaVisibility } from "../services/media";
import { getStorageFor } from "../storage";
import { can } from "../shared/permissions";
import { isModerated, type ArticleStatus } from "../shared/article-states";
import { mediaIdsInBody, plain } from "../text";
import { invalidatePublic } from "../articles/cache";

const LOCKED: ArticleStatus[] = ["published", "scheduled"];

async function loadModerated(actor: Principal, id: string, perm: "articles.review" | "articles.edit" = "articles.review") {
  await connectDB();
  if (!can(actor, perm)) throw forbidden();
  const _id = oid(id);
  const a = _id && (await Article.findOne({ _id, deletedAt: { $exists: false } }));
  if (!a) throw notFound();
  if (!isModerated(a.source)) throw new ServiceError("invalid", "Staff articles do not go through moderation checks.");
  return a;
}

/* ------------------------------------ checks ------------------------------------ */

const checkInput = z.object({
  check: z.enum(["editorial", "source", "photoRights"]), // publication approval is recorded by the Approve action itself
  ok: z.boolean(),
  note: z.string().trim().max(500).optional(),
});

export async function setCheck(actor: Principal, id: string, raw: unknown) {
  const { check, ok, note } = checkInput.parse(raw);
  const a = await loadModerated(actor, id);
  if (LOCKED.includes(a.status as ArticleStatus) && !ok) throw new ServiceError("conflict", "Unpublish the article before withdrawing a verification.");
  if (check === "photoRights" && ok) {
    if (!a.featuredImage) throw invalid("Attach a photograph first (or allow publishing without one).");
    const m = await MediaAsset.findById(a.featuredImage).select("rights").lean();
    if (!m?.rights?.confirmedAt) throw invalid("Confirm the photograph's usage rights first.");
  }
  if (check === "source" && ok && a.source === "reporter" && a.submitter) {
    const { reporterStanding } = await import("../reporters/service");
    const st = await reporterStanding(String(a.submitter));
    if (!st.ok) throw invalid(`The reporter is not in good standing: ${st.message}`);
  }
  await Article.updateOne({ _id: a._id }, { $set: { [`checks.${check}`]: { ok, by: actor.id, at: new Date(), note: note ? plain(note) : undefined } } });
  await audit(actor, `moderation.check.${check}`, { type: "article", id }, { ok });
  return { ok: true };
}

/* ------------------------------- duplicates & notes ------------------------------- */

export async function markDuplicatesReviewed(actor: Principal, id: string, note?: string) {
  const a = await loadModerated(actor, id);
  if (a.source !== "external") throw invalid("Only external articles have duplicate checks.");
  await Article.updateOne({ _id: a._id }, { $set: { "external.duplicateReviewed": true } });
  await EditorialReview.create({ article: a._id, reviewer: actor.id, action: "start_review", reason: `Duplicate check done${note ? `: ${plain(note).slice(0, 300)}` : ""}`, fromStatus: a.status, toStatus: a.status, revision: a.revision });
  await audit(actor, "moderation.duplicates_reviewed", { type: "article", id });
  return { ok: true };
}

/* ------------------------------ photograph attachment ------------------------------ */

const RIGHTS = ["publisher", "admin", "reporter", "public", "stock", "other"] as const;
const attachInput = z.object({
  mediaId: z.string().regex(/^[a-f0-9]{24}$/),
  captionTa: z.string().trim().max(500).optional(),
  captionEn: z.string().trim().max(500).optional(),
  credit: z.string().trim().max(200).optional(),
  rightsSource: z.enum(RIGHTS),
  rightsNote: z.string().trim().max(300).optional(),
  confirmRights: z.boolean().default(false),
});

/** The admin attaches (or replaces) the photograph by hand and records where it came from and whether it may be used. */
export async function attachPhoto(actor: Principal, id: string, raw: unknown) {
  if (!can(actor, "media.manage")) throw forbidden();
  const d = attachInput.parse(raw);
  const a = await loadModerated(actor, id, "articles.edit");
  const m = await MediaAsset.findOne({ _id: d.mediaId, deletedAt: { $exists: false } });
  if (!m) throw notFound("That photograph no longer exists.");
  if ((m.kind ?? "image") !== "image") throw invalid("Only photographs can be used as the article image.");
  if (d.rightsSource === "publisher" && d.confirmRights && !d.rightsNote) {
    throw invalid("A publisher's photograph needs a licence or permission reference before its rights can be confirmed.", { rightsNote: "v.required" });
  }
  m.set("rights", {
    source: d.rightsSource,
    note: d.rightsNote ? plain(d.rightsNote) : undefined,
    confirmedBy: d.confirmRights ? actor.id : undefined,
    confirmedAt: d.confirmRights ? new Date() : undefined,
  });
  if (d.credit !== undefined) m.credit = plain(d.credit);
  await m.save();

  const replacing = a.featuredImage && String(a.featuredImage) !== d.mediaId;
  // public media = images used in the text + the chosen photograph; other uploads stay private evidence
  const media = [...new Set([...mediaIdsInBody(a.body?.ta), ...mediaIdsInBody(a.body?.en), d.mediaId])];
  await Article.updateOne(
    { _id: a._id },
    {
      $set: {
        featuredImage: m._id,
        media,
        featuredCaption: { ta: plain(d.captionTa), en: plain(d.captionEn) },
        featuredCredit: d.credit ? plain(d.credit) : undefined,
        noImageApproved: false,
        // a new photograph needs its own rights verification
        "checks.photoRights": d.confirmRights ? { ok: true, by: actor.id, at: new Date(), note: "Rights confirmed on attachment" } : { ok: false, by: actor.id, at: new Date(), note: "Photograph changed" },
      },
    },
  );
  if (LOCKED.includes(a.status as ArticleStatus)) {
    await syncMediaVisibility(id, true);
    await invalidatePublic();
  }
  await audit(actor, replacing ? "moderation.photo_replace" : "moderation.photo_attach", { type: "article", id }, { media: d.mediaId, rights: d.rightsSource, confirmed: d.confirmRights });
  return { ok: true };
}

export async function confirmPhotoRights(actor: Principal, id: string, raw: unknown) {
  const d = z.object({ rightsSource: z.enum(RIGHTS), rightsNote: z.string().trim().max(300).optional() }).parse(raw);
  const a = await loadModerated(actor, id, "articles.edit");
  if (!a.featuredImage) throw invalid("No photograph is attached.");
  if (d.rightsSource === "publisher" && !d.rightsNote) throw invalid("Record the licence or permission for a publisher's photograph.", { rightsNote: "v.required" });
  await MediaAsset.updateOne({ _id: a.featuredImage }, { $set: { rights: { source: d.rightsSource, note: d.rightsNote ? plain(d.rightsNote) : undefined, confirmedBy: actor.id, confirmedAt: new Date() } } });
  await Article.updateOne({ _id: a._id }, { $set: { "checks.photoRights": { ok: true, by: actor.id, at: new Date(), note: "Rights confirmed" } } });
  await audit(actor, "moderation.photo_rights_confirmed", { type: "article", id }, { rights: d.rightsSource });
  return { ok: true };
}

export async function removePhoto(actor: Principal, id: string) {
  const a = await loadModerated(actor, id, "articles.edit");
  if (LOCKED.includes(a.status as ArticleStatus)) throw new ServiceError("conflict", "Unpublish the article before removing its photograph.");
  await Article.updateOne({ _id: a._id }, { $unset: { featuredImage: 1, featuredCredit: 1 }, $set: { "checks.photoRights": { ok: false, by: actor.id, at: new Date(), note: "Photograph removed" } } });
  await audit(actor, "moderation.photo_remove", { type: "article", id });
  return { ok: true };
}

/** Explicit decision to publish without a photograph (the only way past the photo requirement without one). */
export async function setNoImage(actor: Principal, id: string, allowed: boolean, note?: string) {
  const a = await loadModerated(actor, id);
  if (allowed && a.featuredImage) throw invalid("Remove the attached photograph first.");
  await Article.updateOne({ _id: a._id }, { $set: { noImageApproved: allowed, "checks.photoRights": { ok: allowed, by: actor.id, at: new Date(), note: allowed ? `Publish without photograph${note ? `: ${plain(note)}` : ""}` : "No-image permission withdrawn" } } });
  await audit(actor, "moderation.no_image", { type: "article", id }, { allowed });
  return { ok: true };
}

/** Crop a photograph in place (fractions of the original: x, y, w, h in 0..1). Keeps the media id, so references stay valid. */
export async function cropPhoto(actor: Principal, mediaId: string, raw: unknown) {
  if (!can(actor, "media.manage")) throw forbidden();
  const d = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.05).max(1), h: z.number().min(0.05).max(1), rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).default(0) }).parse(raw);
  const _id = oid(mediaId);
  const m = _id && (await MediaAsset.findOne({ _id, deletedAt: { $exists: false } }).lean());
  if (!m) throw notFound();
  const orig = await getStorageFor(m.storage as "b2" | "local").get(m.variants.find((v) => v.name === "orig")?.key ?? m.key);
  if (!orig) throw notFound("The original image file is missing.");
  const rotated = await sharp(orig.body).rotate(d.rotate || undefined).toBuffer({ resolveWithObject: true });
  const W = rotated.info.width;
  const H = rotated.info.height;
  const left = Math.round(Math.min(d.x, 0.95) * W);
  const top = Math.round(Math.min(d.y, 0.95) * H);
  const width = Math.max(16, Math.min(W - left, Math.round(d.w * W)));
  const height = Math.max(16, Math.min(H - top, Math.round(d.h * H)));
  const cropped = await sharp(rotated.data).extract({ left, top, width, height }).png().toBuffer();
  return replaceMedia(actor, mediaId, cropped);
}

/* ------------------------------------- dashboard ------------------------------------- */

export async function moderationStats(actor: Principal) {
  await connectDB();
  if (!can(actor, "articles.review")) throw forbidden();
  const rows = await Article.aggregate([
    { $match: { deletedAt: { $exists: false }, source: { $in: ["external", "reporter", "community"] }, $nor: [{ source: { $in: ["reporter", "community"] }, status: "draft" }] } },
    { $group: { _id: { source: "$source", status: "$status" }, n: { $sum: 1 } } },
  ]);
  const by: Record<string, Record<string, number>> = { external: {}, reporter: {}, community: {} };
  for (const r of rows) by[r._id.source][r._id.status] = r.n;
  const sum = (src: string[], st: string[]) => src.reduce((t, s) => t + st.reduce((u, k) => u + (by[s]?.[k] ?? 0), 0), 0);
  const all = ["external", "reporter", "community"];
  const aiFailed = await Article.countDocuments({ source: "external", deletedAt: { $exists: false }, "external.ai.status": "failed", status: { $in: ["submitted", "in_review"] } });
  const dupes = await Article.countDocuments({ source: "external", deletedAt: { $exists: false }, "external.duplicateReviewed": false, status: { $in: ["submitted", "in_review"] } });
  const [publishers, reporters] = await Promise.all([
    NewsSource.find().select("name publisher").sort({ name: 1 }).lean(),
    User.find({ role: "reporter" }).select("name").sort({ name: 1 }).limit(500).lean(),
  ]);
  return {
    totals: {
      incoming: sum(all, ["submitted", "in_review", "changes_requested", "approved", "rejected", "published", "unpublished", "scheduled"]),
      externalAwaiting: sum(["external"], ["submitted"]),
      reporterAwaiting: sum(["reporter"], ["submitted"]),
      publicAwaiting: sum(["community"], ["submitted"]),
      underVerification: sum(all, ["in_review"]),
      awaitingInfo: sum(all, ["changes_requested"]),
      approved: sum(all, ["approved", "scheduled"]),
      rejected: sum(all, ["rejected"]),
      published: sum(all, ["published"]),
      unpublished: sum(all, ["unpublished"]),
      aiFailed,
      duplicatesToReview: dupes,
    },
    bySource: by,
    publishers: publishers.map((p) => ({ id: String(p._id), name: p.publisher || p.name })),
    reporters: reporters.map((r) => ({ id: String(r._id), name: r.name })),
  };
}

/** Everything the review screen needs beyond the editor payload: original source, AI status, checks, photo rights, files. */
export async function getModerationDetail(actor: Principal, id: string) {
  await connectDB();
  if (!can(actor, "articles.review")) throw forbidden();
  const _id = oid(id);
  const a = _id && (await Article.findOne({ _id, deletedAt: { $exists: false } }).lean());
  if (!a) throw notFound();
  const [photo, attachments, duplicates, checkers, submitter, application] = await Promise.all([
    a.featuredImage ? MediaAsset.findById(a.featuredImage).populate("rights.confirmedBy", "name").lean() : null,
    MediaAsset.find({ _id: { $in: a.attachments ?? [] } } as never).lean(),
    Article.find({ _id: { $in: (a.external?.duplicates ?? []).map((d) => d.article) } } as never).select("title external.originalTitle status source").lean(),
    User.find({ _id: { $in: Object.values(a.checks ?? {}).map((c) => (c as { by?: unknown } | undefined)?.by).filter(Boolean) } } as never).select("name").lean(),
    a.submitter ? User.findById(a.submitter).select("name email phone role accountStatus").lean() : null,
    a.source === "reporter" && a.submitter ? import("../reporters/service").then((m) => m.reporterStanding(String(a.submitter))) : null,
  ]);
  const name = (uid: unknown) => checkers.find((u) => String(u._id) === String(uid))?.name;
  const check = (k: "editorial" | "source" | "photoRights" | "publication") => {
    const c = a.checks?.[k];
    return { ok: !!c?.ok, by: c?.by ? name(c.by) : undefined, at: c?.at?.toISOString(), note: c?.note ?? undefined };
  };
  const rightsBy = photo?.rights?.confirmedBy as unknown as { name?: string } | undefined;
  return {
    id: String(a._id),
    source: a.source,
    status: a.status,
    reference: a.reference ?? undefined,
    external: a.external?.originalUrl
      ? {
          publisher: a.external.publisher,
          originalTitle: a.external.originalTitle,
          originalUrl: a.external.originalUrl,
          originalPublishedAt: a.external.originalPublishedAt?.toISOString(),
          originalText: a.external.originalText ?? "",
          originalCategory: a.external.originalCategory,
          originalLocation: a.external.originalLocation,
          ai: {
            status: a.external.ai?.status ?? "pending",
            provider: a.external.ai?.provider,
            model: a.external.ai?.model,
            attempts: a.external.ai?.attempts ?? 0,
            error: a.external.ai?.error,
            at: a.external.ai?.at?.toISOString(),
            cached: !!a.external.ai?.cachedFrom,
          },
          duplicates: (a.external.duplicates ?? []).map((d) => {
            const o = duplicates.find((x) => String(x._id) === String(d.article));
            return { id: String(d.article), score: d.score, reason: d.reason, title: o?.title?.ta || o?.title?.en || o?.external?.originalTitle || "(removed)", status: o?.status, source: o?.source };
          }),
          duplicateReviewed: !!a.external.duplicateReviewed,
        }
      : undefined,
    checks: { editorial: check("editorial"), source: check("source"), photoRights: check("photoRights"), publication: check("publication") },
    noImageApproved: !!a.noImageApproved,
    photo: photo
      ? {
          ...toMediaDTO(photo as never),
          kind: photo.kind ?? "image",
          rights: { source: photo.rights?.source, note: photo.rights?.note, confirmedAt: photo.rights?.confirmedAt?.toISOString(), confirmedBy: rightsBy?.name },
          origin: photo.origin,
        }
      : undefined,
    caption: { ta: a.featuredCaption?.ta ?? "", en: a.featuredCaption?.en ?? "" },
    attachments: attachments.map((m) => ({ id: String(m._id), kind: m.kind ?? "image", name: m.originalName, size: m.size, mime: m.mime, url: mediaUrl(m._id, (m.kind ?? "image") === "image" ? "lg" : "orig"), thumb: (m.kind ?? "image") === "image" ? mediaUrl(m._id, "thumb") : undefined })),
    contributor: a.source === "community" ? { name: a.contributor?.name, phone: a.contributor?.phone, email: a.contributor?.email, anonymous: !!a.contributor?.anonymous } : undefined,
    submitter: submitter ? { id: String(submitter._id), name: submitter.name, email: submitter.email, phone: submitter.phone, role: submitter.role, accountStatus: submitter.accountStatus } : undefined,
    reporterStanding: application ?? undefined,
    incident: a.incident?.date ? { date: a.incident.date.toISOString(), time: a.incident.time ?? undefined } : undefined,
    location: a.location ?? undefined,
  };
}
