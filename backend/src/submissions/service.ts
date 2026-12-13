/** Public news & incident reports (no account needed) and reporter news filing. Everything lands in moderation. */
import crypto from "node:crypto";
import { z } from "zod";
import { connectDB } from "../db";
import { Article, Category, MediaAsset, User } from "../models";
import { ServiceError, forbidden, invalid, notFound, type Principal } from "../services/common";
import { audit, enforceRateLimit, notify } from "../services/platform";
import { getSettings } from "../services/settings";
import { sniffFile, uploadFileAsset, uploadImage } from "../services/media";
import { nextSeq } from "../services/secure-docs";
import { toPrincipal } from "../services/auth";
import { htmlToText, plain, slugify } from "../text";
import { publicSubmissionStatus, type ArticleStatus } from "../shared/article-states";
import { uniqueSlug } from "../articles/service";
import { reporterStanding } from "../reporters/service";

export type UploadedFile = { buffer: Buffer; originalname: string; mimetype: string };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const toBody = (text: string) =>
  text
    .split(/\n\s*\n|\r\n\s*\r\n/)
    .map((p) => plain(p))
    .filter(Boolean)
    .map((p) => `<p>${esc(p)}</p>`)
    .join("");

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

const base = {
  headline: z.string().trim().min(8, "v.too_short").max(300),
  description: z.string().trim().min(40, "v.too_short").max(15_000),
  category: z.string().regex(/^[a-f0-9]{24}$/, "v.required"),
  location: z.string().trim().min(2, "v.required").max(200),
  incidentDate: z.string().trim().max(10).optional(),
  incidentTime: z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "v.invalid").optional().or(z.literal("")),
  language: z.enum(["ta", "en"]).default("ta"),
  declaration: z.literal(true, { error: "v.declaration" }),
};

const publicInput = z.object({
  ...base,
  name: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  email: z.string().trim().email("v.email").max(254).optional().or(z.literal("")),
  anonymous: z.boolean().default(false),
});

const reporterInput = z.object({
  ...base,
  sourceInfo: z.string().trim().max(2000).optional(), // who/what the reporter relied on
  sources: z.array(z.object({ label: z.string().trim().max(200), url: z.string().trim().max(500).refine((u) => !u || /^https?:\/\//i.test(u), "v.url") })).max(10).default([]),
});

const fieldErrors = (err: z.ZodError) => Object.fromEntries(err.issues.map((i) => [i.path.join("."), typeof i.message === "string" && i.message.startsWith("v.") ? i.message : "v.invalid"]));

function incidentFrom(d: { incidentDate?: string; incidentTime?: string }) {
  if (!d.incidentDate || isNaN(Date.parse(d.incidentDate))) return undefined;
  const date = new Date(d.incidentDate);
  if (date.getTime() > Date.now() + 86_400_000) throw invalid("The incident date cannot be in the future.", { incidentDate: "v.invalid" });
  return { date, time: d.incidentTime || undefined };
}

async function systemActor() {
  const adminDoc = await User.findOne({ role: { $in: ["admin", "super_admin"] }, accountStatus: "active" }).sort({ createdAt: 1 });
  if (!adminDoc) throw new ServiceError("unavailable", "Submissions are temporarily unavailable.");
  return toPrincipal(adminDoc);
}

/** Stores uploaded photos (re-encoded, private) and videos/PDFs (private downloads). */
async function storeFiles(files: UploadedFile[], uploader: Principal, ownerId: string, rightsSource: "public" | "reporter", maxFiles: number) {
  if (files.length > maxFiles) throw invalid(`You can attach at most ${maxFiles} files.`, { files: "v.too_many_files" });
  const images: string[] = [];
  const attachments: string[] = [];
  for (const f of files) {
    if (sniffFile(f.buffer)) {
      attachments.push((await uploadFileAsset(ownerId, { buffer: f.buffer, name: f.originalname })).id);
    } else {
      const m = await uploadImage(uploader, { buffer: f.buffer, name: f.originalname }, {}, { skipRateLimit: true });
      await MediaAsset.updateOne({ _id: m.id }, { $set: { owner: ownerId, "rights.source": rightsSource, "rights.note": rightsSource === "public" ? "Sent in with a public submission" : "Uploaded by the reporter" } });
      images.push(m.id);
    }
  }
  return { images, attachments };
}

async function notifyModerators(title: string, link: string, dedupeKey: string) {
  const reviewers = await User.find({ accountStatus: "active", role: { $in: ["editor", "admin", "super_admin"] } }).select("_id").limit(50).lean();
  await Promise.all(reviewers.map((r) => notify(String(r._id), { type: "review.new_submission", title: { en: title, ta: title }, link, dedupeKey, email: false })));
}

/* --------------------------------------- public reports --------------------------------------- */

export async function createPublicSubmission(raw: Record<string, unknown>, files: UploadedFile[], ip?: string) {
  await connectDB();
  const settings = await getSettings();
  const ps = settings.publicSubmissions ?? { enabled: true, allowAnonymous: true, requireContact: false, maxFiles: 6 };
  if (!ps.enabled) throw new ServiceError("unavailable", "Public submissions are currently closed.");
  await enforceRateLimit(`public-submit:${ip ?? "unknown"}`, 5, 3600);
  const parsed = publicInput.safeParse({ ...raw, anonymous: raw.anonymous === true || raw.anonymous === "true", declaration: raw.declaration === true || raw.declaration === "true" });
  if (!parsed.success) throw invalid("Please correct the highlighted fields.", fieldErrors(parsed.error));
  const d = parsed.data;
  if (d.anonymous && !ps.allowAnonymous) throw invalid("Anonymous submissions are not accepted at the moment.", { anonymous: "v.invalid" });
  if (!d.anonymous && !d.name) throw invalid("Enter your name, or choose to submit anonymously.", { name: "v.required" });
  if ((ps.requireContact || !d.anonymous) && !d.phone && !d.email) throw invalid("Give a phone number or an email so we can verify your report.", { phone: "v.contact_required" });
  const cat = await Category.findOne({ _id: d.category, enabled: true }).select("_id").lean();
  if (!cat) throw invalid("Choose a valid category.", { category: "v.invalid" });

  const actor = await systemActor();
  const { images, attachments } = await storeFiles(files, actor, actor.id, "public", ps.maxFiles ?? 6);
  const year = new Date().getFullYear();
  const reference = `PUB-${year}-${String(await nextSeq(`pub:${year}`)).padStart(5, "0")}`;
  const trackingCode = crypto.randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8).toUpperCase();
  const body = toBody(d.description);
  const lang = d.language;
  const title = plain(d.headline);
  const a = await Article.create({
    title: { [lang]: title },
    body: { [lang]: body },
    excerpt: { [lang]: htmlToText(body).slice(0, 200) },
    searchText: { [lang]: htmlToText(`${title} ${body}`) },
    languageAvailability: { [lang]: true },
    slug: { [lang]: await uniqueSlug(lang, slugify(title)) },
    preferredLanguage: lang,
    category: cat._id,
    location: plain(d.location),
    incident: incidentFrom(d),
    source: "community",
    status: "submitted",
    createdBy: actor.id,
    // uploads stay private evidence; only the photo an admin attaches (with rights confirmed) is ever published
    attachments: [...images, ...attachments],
    reference,
    trackingCodeHash: sha(`${reference}:${trackingCode}`),
    contributor: d.anonymous ? { anonymous: true } : { name: plain(d.name), phone: d.phone ? plain(d.phone) : undefined, email: d.email ? d.email.toLowerCase() : undefined, anonymous: false },
    submission: { submittedAt: new Date(), declaration: true },
    revision: 1,
  });
  await audit(null, "public.submission", { type: "article", id: String(a._id) }, { reference, files: files.length }, ip);
  await notifyModerators(`New public report ${reference}: ${title}`, `/admin/articles/${a._id}`, `public.new:${a._id}`);
  return { reference, trackingCode };
}

/** Status lookup for a public report: needs the reference AND the private tracking code. Never shows internal notes. */
export async function lookupPublicSubmission(reference: string, code: string, ip?: string) {
  await connectDB();
  await enforceRateLimit(`public-lookup:${ip ?? "unknown"}`, 30, 600);
  const ref = reference.trim().toUpperCase();
  if (!/^PUB-\d{4}-\d{5,}$/.test(ref)) throw notFound("No submission matches that reference and code.");
  const a = await Article.findOne({ reference: ref, deletedAt: { $exists: false } }).select("+trackingCodeHash status title submission.reviewNote submission.submittedAt slug preferredLanguage").lean();
  const expected = a?.trackingCodeHash ? Buffer.from(a.trackingCodeHash, "hex") : Buffer.alloc(32);
  const given = Buffer.from(sha(`${ref}:${code.trim().toUpperCase()}`), "hex");
  if (!a || !crypto.timingSafeEqual(expected, given)) throw notFound("No submission matches that reference and code.");
  const st = publicSubmissionStatus(a.status as ArticleStatus);
  const lang = (a.preferredLanguage as "ta" | "en") ?? "ta";
  return {
    reference: ref,
    status: st,
    title: a.title?.[lang] || a.title?.ta || a.title?.en || "",
    submittedAt: a.submission?.submittedAt?.toISOString(),
    // only the author-facing reason (never internal notes), and only where it helps the contributor
    message: st.key === "info_required" || st.key === "rejected" ? (a.submission?.reviewNote ?? undefined) : undefined,
    canAddInfo: st.key === "info_required",
    publishedUrl: a.status === "published" && a.slug?.[lang] ? `/${lang}/news/${encodeURIComponent(a.slug[lang]!)}` : undefined,
  };
}

/** The contributor answers a request for more information; the report goes back to the review queue. */
export async function addPublicInformation(reference: string, code: string, text: string, ip?: string) {
  const r = await lookupPublicSubmission(reference, code, ip);
  if (!r.canAddInfo) throw new ServiceError("conflict", "This submission is not waiting for more information.");
  const info = plain(text).slice(0, 2000);
  if (info.length < 10) throw invalid("Write at least a sentence.", { info: "v.too_short" });
  const a = await Article.findOneAndUpdate(
    { reference: r.reference, status: "changes_requested" },
    { $set: { status: "submitted", "submission.authorNotes": info, "submission.submittedAt": new Date() }, $push: { "submission.internalNotes": { note: `Contributor added information: ${info}`, at: new Date() } }, $unset: { "submission.reviewNote": 1 } },
    { returnDocument: "after" },
  );
  if (!a) throw new ServiceError("conflict", "This submission changed. Reload and try again.");
  await audit(null, "public.submission_info", { type: "article", id: String(a._id) }, { reference: r.reference }, ip);
  await notifyModerators(`More information for ${r.reference}`, `/admin/articles/${a._id}`, `public.info:${a._id}:${Date.now()}`);
  return { ok: true };
}

/* --------------------------------------- reporter filing --------------------------------------- */

export async function createReporterSubmission(actor: Principal, raw: Record<string, unknown>, files: UploadedFile[]) {
  await connectDB();
  if (actor.role !== "reporter") throw forbidden("Only verified reporters can file from the reporter dashboard.");
  const st = await reporterStanding(actor.id);
  if (!st.ok) throw forbidden(st.message);
  await enforceRateLimit(`reporter-submit:${actor.id}`, 30, 3600);
  let sources: unknown = raw.sources;
  if (typeof sources === "string") {
    try {
      sources = JSON.parse(sources);
    } catch {
      sources = [];
    }
  }
  const parsed = reporterInput.safeParse({ ...raw, sources: sources ?? [], declaration: raw.declaration === true || raw.declaration === "true" });
  if (!parsed.success) throw invalid("Please correct the highlighted fields.", fieldErrors(parsed.error));
  const d = parsed.data;
  const cat = await Category.findOne({ _id: d.category, enabled: true }).select("_id").lean();
  if (!cat) throw invalid("Choose a valid category.", { category: "v.invalid" });
  const settings = await getSettings();
  const { images, attachments } = await storeFiles(files, actor, actor.id, "reporter", Math.max(settings.submissions?.maxImagesPerArticle ?? 8, 8));
  const body = toBody(d.description);
  const lang = d.language;
  const title = plain(d.headline);
  const a = await Article.create({
    title: { [lang]: title },
    body: { [lang]: body },
    excerpt: { [lang]: htmlToText(body).slice(0, 200) },
    searchText: { [lang]: htmlToText(`${title} ${body}`) },
    languageAvailability: { [lang]: true },
    slug: { [lang]: await uniqueSlug(lang, slugify(title)) },
    preferredLanguage: lang,
    category: cat._id,
    location: plain(d.location),
    incident: incidentFrom(d),
    source: "reporter",
    status: "submitted",
    createdBy: actor.id, // always the signed-in reporter: the reporter ID cannot be chosen by the client
    submitter: actor.id,
    // uploads stay private evidence; only the photo an admin attaches (with rights confirmed) is ever published
    attachments: [...images, ...attachments],
    sources: d.sources.filter((s) => s.label || s.url).map((s) => ({ label: plain(s.label), url: s.url })),
    submission: { submittedAt: new Date(), declaration: true, authorNotes: d.sourceInfo ? plain(d.sourceInfo) : undefined },
    revision: 1,
  });
  await audit(actor, "reporter.submission", { type: "article", id: String(a._id) }, { files: files.length, pressId: st.number });
  await notifyModerators(`Reporter story from ${actor.name}: ${title}`, `/admin/articles/${a._id}`, `reporter.new:${a._id}`);
  return { id: String(a._id) };
}
