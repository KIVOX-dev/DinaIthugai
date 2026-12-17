/** Routes for the newsroom expansion: sources, moderation, reporters & press IDs, public reports, verification, posters. */
import { Router, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { clientIp, param, requirePerm, requireStaff, requireUser, user } from "../http";
import { ServiceError, forbidden } from "../services/common";
import { getSettings, updateSettings } from "../services/settings";
import { audit, enforceRateLimit } from "../services/platform";
import { MediaAsset, Category } from "../models";
import { mediaUrl, uploadImage } from "../services/media";
import { plain } from "../text";
import { deleteSource, getSource, listSources, runSourceNow, saveSource } from "../import/sources";
import { markManualRewrite, retryRewrite } from "../import/pipeline";
import { attachPhoto, confirmPhotoRights, cropPhoto, getModerationDetail, markDuplicatesReviewed, moderationStats, removePhoto, setCheck, setNoImage } from "../moderation/service";
import {
  addApplicationNote,
  addReporter,
  adminUploadPhoto,
  applicationAction,
  cardRenderData,
  editReporter,
  getApplicationDetail,
  getMyApplication,
  listApplications,
  myPressId,
  pressIdAction,
  removeMyDocument,
  reportLost,
  reporterDashboard,
  requestRenewal,
  saveMyApplication,
  setVerification,
  submitMyApplication,
  uploadMyDocument,
  uploadMyPhoto,
  verifyPressId,
} from "../reporters/service";
import { renderCardPdf, renderCardPng } from "../reporters/card";
import { readSecureDocument } from "../services/secure-docs";
import { addPublicInformation, createPublicSubmission, createReporterSubmission, lookupPublicSubmission, type UploadedFile } from "../submissions/service";
import { deleteTemplate, generatePoster, listTemplates, posterDownload, posterHistory, saveTemplateLayout, setDefaultTemplate, uploadTemplate } from "../posters/service";

const one = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1048576, files: 1 } });
const many = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1048576, files: 10 } });
const MAX_REQUEST_MB = 80;
/** Refuses oversized multi-file requests before any of the body is buffered in memory. */
const capRequest: RequestHandler = (req, _res, next) => {
  const length = Number(req.headers["content-length"] ?? NaN);
  if (!(length <= MAX_REQUEST_MB * 1048576)) return next(new ServiceError("invalid", `All files together may be at most ${MAX_REQUEST_MB} MB.`, { files: "v.upload_too_large" }, 413));
  next();
};
const limitPublicUploads: RequestHandler = async (req, _res, next) => {
  try {
    await enforceRateLimit(`public-upload:${clientIp(req) ?? "unknown"}`, 20, 3600);
    next();
  } catch (e) {
    next(e);
  }
};
const files = (req: Request): UploadedFile[] => ((req.files as Express.Multer.File[] | undefined) ?? []).map((f) => ({ buffer: f.buffer, originalname: f.originalname, mimetype: f.mimetype }));
const need = (req: Request) => {
  if (!req.file) throw new ServiceError("invalid", "Choose a file to upload.", { file: "v.required" });
  return req.file;
};
const q = (req: Request, k: string) => (typeof req.query[k] === "string" ? (req.query[k] as string) : undefined);
const sendFile = (res: Response, body: Buffer, type: string, name: string, inline = false) => {
  res.setHeader("Content-Type", type);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(body);
};

/* ------------------------------------ external sources ------------------------------------ */

export const sourcesRouter = Router();
sourcesRouter.use(requireStaff, requirePerm("sources.manage"));
sourcesRouter.get("/", async (req, res) => res.json(await listSources(user(req))));
sourcesRouter.post("/", async (req, res) => res.status(201).json({ source: await saveSource(user(req), null, req.body) }));
sourcesRouter.get("/:id", async (req, res) => res.json(await getSource(user(req), param(req, "id"))));
sourcesRouter.put("/:id", async (req, res) => res.json({ source: await saveSource(user(req), param(req, "id"), req.body) }));
sourcesRouter.delete("/:id", async (req, res) => {
  await deleteSource(user(req), param(req, "id"));
  res.json({ ok: true });
});
sourcesRouter.post("/:id/run", async (req, res) => res.status(202).json(await runSourceNow(user(req), param(req, "id"))));

/* --------------------------------------- moderation --------------------------------------- */

export const moderationRouter = Router();
moderationRouter.use(requireStaff);
moderationRouter.get("/stats", async (req, res) => res.json(await moderationStats(user(req))));
moderationRouter.get("/:id", async (req, res) => res.json(await getModerationDetail(user(req), param(req, "id"))));
moderationRouter.post("/:id/check", async (req, res) => res.json(await setCheck(user(req), param(req, "id"), req.body)));
moderationRouter.post("/:id/photo", async (req, res) => res.json(await attachPhoto(user(req), param(req, "id"), req.body)));
moderationRouter.post("/:id/photo/rights", async (req, res) => res.json(await confirmPhotoRights(user(req), param(req, "id"), req.body)));
moderationRouter.delete("/:id/photo", async (req, res) => res.json(await removePhoto(user(req), param(req, "id"))));
moderationRouter.post("/:id/no-image", async (req, res) => {
  const b = z.object({ allowed: z.boolean(), note: z.string().max(300).optional() }).parse(req.body);
  res.json(await setNoImage(user(req), param(req, "id"), b.allowed, b.note));
});
moderationRouter.post("/:id/duplicates-reviewed", async (req, res) => res.json(await markDuplicatesReviewed(user(req), param(req, "id"), typeof req.body?.note === "string" ? req.body.note : undefined)));
moderationRouter.post("/:id/rewrite", async (req, res) => res.json(await retryRewrite(user(req), param(req, "id"), req.body?.force === true)));
moderationRouter.post("/:id/manual-rewrite", async (req, res) => res.json(await markManualRewrite(user(req), param(req, "id"))));
moderationRouter.post("/media/:mediaId/crop", async (req, res) => res.json({ media: await cropPhoto(user(req), param(req, "mediaId"), req.body) }));

/* ------------------------------------ reporters (admin) ------------------------------------ */

export const reportersAdminRouter = Router();
reportersAdminRouter.use(requireStaff, requirePerm("reporters.manage"));
reportersAdminRouter.get("/", async (req, res) => res.json(await listApplications(user(req), { status: q(req, "status"), q: q(req, "q"), page: Number(q(req, "page")) || 1, press: q(req, "press") })));
reportersAdminRouter.post("/", async (req, res) => res.status(201).json(await addReporter(user(req), req.body)));
reportersAdminRouter.get("/documents/:docId", async (req, res) => {
  const d = await readSecureDocument(user(req), param(req, "docId"), clientIp(req));
  sendFile(res, d.body, d.mime, d.name, req.query.inline === "1");
});
reportersAdminRouter.post("/press-ids", async (req, res) => res.json(await pressIdAction(user(req), req.body)));
reportersAdminRouter.get("/press-ids/:cardId/card.:ext", async (req, res) => {
  const data = await cardRenderData(user(req), param(req, "cardId"));
  const input = { card: data.card as never, app: data.app as never, settings: data.settings as never, verify: data.verify, status: data.status };
  if (param(req, "ext") === "pdf") return sendFile(res, await renderCardPdf(input), "application/pdf", `${data.card.number}.pdf`);
  sendFile(res, await renderCardPng(input), "image/png", `${data.card.number}.png`, req.query.inline === "1");
});
reportersAdminRouter.get("/:id", async (req, res) => res.json(await getApplicationDetail(user(req), param(req, "id"))));
reportersAdminRouter.put("/:id", async (req, res) => res.json(await editReporter(user(req), param(req, "id"), req.body)));
reportersAdminRouter.post("/:id/action", async (req, res) => res.json(await applicationAction(user(req), param(req, "id"), req.body)));
reportersAdminRouter.post("/:id/verification", async (req, res) => res.json(await setVerification(user(req), param(req, "id"), req.body)));
reportersAdminRouter.post("/:id/notes", async (req, res) => res.json(await addApplicationNote(user(req), param(req, "id"), String(req.body?.note ?? ""))));
reportersAdminRouter.post("/:id/photo", one.single("file"), async (req, res) => {
  const f = need(req);
  res.json(await adminUploadPhoto(user(req), param(req, "id"), f.buffer, f.originalname));
});

/* ------------------------------ press card & submission settings ------------------------------ */

export const platformSettingsRouter = Router();
platformSettingsRouter.use(requireStaff, requirePerm("settings.manage"));
platformSettingsRouter.get("/", async (_req, res) => {
  const s = await getSettings();
  res.json({
    pressCard: {
      ...(s.pressCard ?? {}),
      signatoryUrl: s.pressCard?.signatoryMediaId ? mediaUrl(s.pressCard.signatoryMediaId, "md") : undefined,
      cardFrontUrl: s.pressCard?.cardFrontMediaId ? mediaUrl(s.pressCard.cardFrontMediaId, "md") : undefined,
      cardBackUrl: s.pressCard?.cardBackMediaId ? mediaUrl(s.pressCard.cardBackMediaId, "md") : undefined,
    },
    publicSubmissions: s.publicSubmissions ?? { enabled: true, allowAnonymous: true, requireContact: false, maxFiles: 6 },
  });
});
platformSettingsRouter.put("/", async (req, res) => {
  const b = z
    .object({
      pressCard: z
        .object({
          orgName: z.string().trim().min(2).max(120),
          orgAddress: z.string().trim().max(300).default(""),
          orgPhone: z.string().trim().max(40).default(""),
          orgWebsite: z.string().trim().max(200).default(""),
          numberFormat: z.string().trim().max(60).refine((f) => /\{SEQ\d?\}/.test(f), "v.invalid"),
          validityMonths: z.coerce.number().int().min(1).max(60),
          signatoryName: z.string().trim().max(120).default(""),
          signatoryTitle: z.string().trim().max(120).default(""),
          disclaimer: z.string().trim().min(10).max(300),
        })
        .optional(),
      publicSubmissions: z.object({ enabled: z.boolean(), allowAnonymous: z.boolean(), requireContact: z.boolean(), maxFiles: z.coerce.number().int().min(0).max(10) }).optional(),
    })
    .parse(req.body);
  const $set: Record<string, unknown> = {};
  if (b.pressCard) for (const [k, v] of Object.entries(b.pressCard)) $set[`pressCard.${k}`] = typeof v === "string" ? plain(v) : v;
  if (b.publicSubmissions) $set.publicSubmissions = b.publicSubmissions;
  await updateSettings($set);
  await audit(user(req), "settings.platform_update", { type: "settings", id: "site" }, { keys: Object.keys($set) });
  res.json({ ok: true });
});
/** Only an authorised administrator may set the organisation's signatory image; reporters never can. */
platformSettingsRouter.post("/signatory", one.single("file"), async (req, res) => {
  const actor = user(req);
  if (!["admin", "super_admin"].includes(actor.role)) throw forbidden("Only an administrator can set the authorised signatory.");
  const f = need(req);
  const m = await uploadImage(actor, { buffer: f.buffer, name: f.originalname }, {}, { skipRateLimit: true });
  await MediaAsset.updateOne({ _id: m.id }, { $set: { visibility: "public", "rights.source": "admin", "rights.note": "Authorised signatory" } });
  await updateSettings({ "pressCard.signatoryMediaId": m.id });
  await audit(actor, "settings.signatory", { type: "media", id: m.id });
  res.json({ signatoryUrl: mediaUrl(m.id, "md") });
});

/** The newspaper's own ID card artwork. Private: the back carries the authorised signature. Administrators only. */
platformSettingsRouter.post("/card-artwork/:side", one.single("file"), async (req, res) => {
  const actor = user(req);
  if (!["admin", "super_admin"].includes(actor.role)) throw forbidden("Only an administrator can change the ID card artwork.");
  const side = z.enum(["front", "back"]).parse(param(req, "side"));
  const f = need(req);
  const m = await uploadImage(actor, { buffer: f.buffer, name: f.originalname }, {}, { skipRateLimit: true });
  if (!m.width || !m.height || Math.abs(m.width / m.height - 638 / 993) > 0.02) {
    throw new ServiceError("invalid", "The card artwork must keep the portrait proportion of the original design (638 × 993).", { file: "v.invalid" });
  }
  await MediaAsset.updateOne({ _id: m.id }, { $set: { "rights.source": "admin", "rights.note": `ID card artwork (${side})` } });
  await updateSettings({ [side === "front" ? "pressCard.cardFrontMediaId" : "pressCard.cardBackMediaId"]: m.id });
  await audit(actor, "settings.card_artwork", { type: "media", id: m.id }, { side });
  res.json({ url: mediaUrl(m.id, "md") });
});

/* -------------------------------------- reporter (self) -------------------------------------- */

export const reporterRouter = Router();
reporterRouter.use(requireUser);
reporterRouter.get("/application", async (req, res) => res.json(await getMyApplication(user(req))));
reporterRouter.put("/application", async (req, res) => res.json(await saveMyApplication(user(req), req.body)));
reporterRouter.post("/application/submit", async (req, res) => res.json(await submitMyApplication(user(req))));
reporterRouter.post("/application/photo", one.single("file"), async (req, res) => {
  const f = need(req);
  res.json(await uploadMyPhoto(user(req), f.buffer, f.originalname));
});
reporterRouter.post("/application/documents", one.single("file"), async (req, res) => {
  const f = need(req);
  res.status(201).json(await uploadMyDocument(user(req), f.buffer, f.originalname, req.body?.purpose === "credential" ? "credential" : "identity"));
});
reporterRouter.delete("/application/documents/:docId", async (req, res) => res.json(await removeMyDocument(user(req), param(req, "docId"))));
reporterRouter.get("/dashboard", async (req, res) => res.json(await reporterDashboard(user(req))));
reporterRouter.get("/press-id", async (req, res) => res.json(await myPressId(user(req))));
reporterRouter.get("/press-id/card.:ext", async (req, res) => {
  const data = await cardRenderData(user(req));
  const input = { card: data.card as never, app: data.app as never, settings: data.settings as never, verify: data.verify, status: data.status };
  if (param(req, "ext") === "pdf") return sendFile(res, await renderCardPdf(input), "application/pdf", `${data.card.number}.pdf`);
  sendFile(res, await renderCardPng(input), "image/png", `${data.card.number}.png`, req.query.inline === "1");
});
reporterRouter.post("/press-id/renewal", async (req, res) => res.json(await requestRenewal(user(req))));
reporterRouter.post("/press-id/lost", async (req, res) => res.json(await reportLost(user(req), typeof req.body?.note === "string" ? req.body.note : undefined)));
reporterRouter.post("/submissions", capRequest, many.array("files", 10), async (req, res) => res.status(201).json(await createReporterSubmission(user(req), req.body ?? {}, files(req))));

/* ---------------------------------- public (no account needed) ---------------------------------- */

export const publicPlatformRouter = Router();
publicPlatformRouter.get("/verify/:token", async (req, res) => {
  res.setHeader("Cache-Control", "no-store"); // status must always be live
  res.setHeader("X-Robots-Tag", "noindex");
  res.json(await verifyPressId(param(req, "token"), clientIp(req)));
});
publicPlatformRouter.get("/report-config", async (_req, res) => {
  const s = await getSettings();
  const cats = await Category.find({ enabled: true }).select("slug name parent").sort({ order: 1 }).lean();
  res.json({
    ...(s.publicSubmissions ?? { enabled: true, allowAnonymous: true, requireContact: false, maxFiles: 6 }),
    categories: cats.map((c) => ({ id: String(c._id), slug: c.slug, name: { ta: c.name?.ta ?? c.slug, en: c.name?.en ?? c.slug }, parent: c.parent ? String(c.parent) : undefined })),
  });
});
publicPlatformRouter.post("/submissions", limitPublicUploads, capRequest, many.array("files", 10), async (req, res) => {
  res.status(201).json(await createPublicSubmission(req.body ?? {}, files(req), clientIp(req)));
});
publicPlatformRouter.post("/submissions/status", async (req, res) => {
  const b = z.object({ reference: z.string().max(40), code: z.string().max(20) }).parse(req.body);
  res.json(await lookupPublicSubmission(b.reference, b.code, clientIp(req)));
});
publicPlatformRouter.post("/submissions/info", async (req, res) => {
  const b = z.object({ reference: z.string().max(40), code: z.string().max(20), info: z.string().max(2000) }).parse(req.body);
  res.json(await addPublicInformation(b.reference, b.code, b.info, clientIp(req)));
});

/* ------------------------------------------ posters ------------------------------------------ */

export const postersRouter = Router();
postersRouter.use(requireStaff, requirePerm("posters.manage"));
postersRouter.get("/templates", async (req, res) => res.json(await listTemplates(user(req))));
postersRouter.post("/templates", one.single("file"), async (req, res) => {
  const f = need(req);
  res.status(201).json({ template: await uploadTemplate(user(req), { buffer: f.buffer, name: f.originalname }, { name: req.body?.name, format: req.body?.format, id: req.body?.id || undefined }) });
});
postersRouter.put("/templates/:id", async (req, res) => res.json({ template: await saveTemplateLayout(user(req), param(req, "id"), req.body) }));
postersRouter.post("/templates/:id/default", async (req, res) => res.json(await setDefaultTemplate(user(req), param(req, "id"))));
postersRouter.delete("/templates/:id", async (req, res) => {
  await deleteTemplate(user(req), param(req, "id"));
  res.json({ ok: true });
});
postersRouter.post("/generate", async (req, res) => {
  const b = z.object({ articleId: z.string().regex(/^[a-f0-9]{24}$/), templateId: z.string().regex(/^[a-f0-9]{24}$/).optional() }).parse(req.body);
  res.status(201).json(await generatePoster(user(req), b.articleId, b.templateId));
});
postersRouter.get("/history", async (req, res) => res.json(await posterHistory(user(req), q(req, "article"), Number(q(req, "page")) || 1)));
postersRouter.get("/:id/download", async (req, res) => {
  const d = await posterDownload(user(req), param(req, "id"));
  sendFile(res, d.body, "image/jpeg", d.name);
});
