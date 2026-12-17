/**
 * News poster generator. The newspaper supplies its own poster template artwork; an admin maps the template's real
 * areas (photo, headline, date, category, URL/QR, logo) in template pixel coordinates. Until that mapping is saved and
 * marked configured, generation is refused: no layout is invented. Posters are only made from published articles.
 */
import QRCode from "qrcode";
import sharp, { type OverlayOptions } from "sharp";
import { z } from "zod";
import { connectDB, oid } from "../db";
import { env } from "../env";
import { Article, Category, MediaAsset, Poster, PosterTemplate, type LooseDoc } from "../models";
import { ServiceError, forbidden, invalid, notFound, type Principal } from "../services/common";
import { audit } from "../services/platform";
import { mediaUrl, uploadImage } from "../services/media";
import { can } from "../shared/permissions";
import { plain } from "../text";
import { mediaBuffer } from "../reporters/card";
import { logoFile, textImage } from "../render/text";

const need = (actor: Principal) => {
  if (!can(actor, "posters.manage")) throw forbidden();
};

const box = z.object({ x: z.number().min(0), y: z.number().min(0), w: z.number().min(1), h: z.number().min(1) });
const cutout = box.extend({ r: z.number().min(0).default(0) });
const textSlot = box.extend({
  fontSize: z.number().min(8).max(300).default(48),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#ffffff"),
  align: z.enum(["left", "centre", "right"]).default("left"),
  weight: z.enum(["normal", "bold"]).default("bold"),
  maxLines: z.number().int().min(1).max(8).default(3),
  enabled: z.boolean().default(true),
  rotate: z.union([z.literal(0), z.literal(-90)]).default(0),
  valign: z.enum(["top", "middle"]).default("top"),
});
const layoutInput = z.object({
  photo: box.extend({ fit: z.enum(["cover", "contain"]).default("cover"), radius: z.number().min(0).optional(), exclude: z.array(cutout).max(8).optional() }),
  headline: textSlot,
  date: textSlot.partial().extend({ enabled: z.boolean().default(false) }).optional(),
  category: textSlot.partial().extend({ enabled: z.boolean().default(false) }).optional(),
  url: textSlot.partial().extend({ enabled: z.boolean().default(false) }).optional(),
  qr: box.extend({ enabled: z.boolean().default(false) }).partial().optional(),
  logo: box.extend({ enabled: z.boolean().default(false) }).partial().optional(),
});

const templateDTO = (t: LooseDoc) => ({
  id: String(t._id),
  name: t.name,
  format: t.format,
  width: t.width,
  height: t.height,
  isDefault: !!t.isDefault,
  configured: !!t.configured,
  photoLayer: t.photoLayer ?? "below",
  layout: t.layout ?? {},
  imageUrl: mediaUrl(t.image, "orig"),
  thumb: mediaUrl(t.image, "sm"),
  updatedAt: (t.updatedAt as Date | undefined)?.toISOString(),
});

export async function listTemplates(actor: Principal) {
  need(actor);
  await connectDB();
  const items = await PosterTemplate.find().sort({ format: 1, isDefault: -1, name: 1 }).lean();
  return { items: items.map((t) => templateDTO(t as LooseDoc)), pending: !items.some((t) => t.configured) };
}

/**
 * Measured areas of the newspaper's own news template (artwork 3662 × 4089): photograph in the white panel with the
 * masthead badge and side tab kept on top, headline in the black panel, date in the side tab. Scaled to the upload.
 */
const HOUSE = { width: 3662, height: 4089 };
function houseLayout(width: number, height: number) {
  if (Math.abs(width / height - HOUSE.width / HOUSE.height) > 0.01) return null;
  const k = width / HOUSE.width;
  const b = (x: number, y: number, w: number, h: number) => ({ x: Math.round(x * k), y: Math.round(y * k), w: Math.round(w * k), h: Math.round(h * k) });
  const r = (v: number) => Math.round(v * k);
  return {
    photo: { ...b(243, 137, 3176, 1803), fit: "cover", radius: r(165), exclude: [{ ...b(1459, 60, 753, 214), r: r(50) }, { ...b(182, 262, 106, 612), r: r(32) }] },
    headline: { ...b(400, 2120, 2862, 1440), fontSize: r(200), color: "#ffffff", align: "centre", weight: "bold", valign: "middle", enabled: true },
    date: { ...b(197, 300, 76, 536), fontSize: r(60), color: "#ffffff", align: "centre", weight: "bold", valign: "middle", rotate: -90, enabled: true },
  };
}

/** Upload a new template (or replace an existing template's artwork). Replacing clears "configured" until re-checked. */
export async function uploadTemplate(actor: Principal, file: { buffer: Buffer; name?: string }, meta: { name?: string; format?: string; id?: string }) {
  need(actor);
  await connectDB();
  const format = z.enum(["1:1", "4:5", "9:16"]).parse(meta.format ?? "1:1");
  const media = await uploadImage(actor, file, {}, { skipRateLimit: true });
  await MediaAsset.updateOne({ _id: media.id }, { $set: { "rights.source": "admin", "rights.note": "Newspaper poster template", article: undefined } });
  const m = await MediaAsset.findById(media.id).lean();
  const orig = m?.variants.find((v) => v.name === "orig");
  const dims = { width: orig?.width ?? m?.width, height: orig?.height ?? m?.height };
  const preset = houseLayout(dims.width ?? 0, dims.height ?? 1);
  let t;
  if (meta.id) {
    t = await PosterTemplate.findByIdAndUpdate(oid(meta.id), { $set: { image: media.id, ...dims, configured: false, format, ...(preset ? { layout: preset, photoLayer: "above" } : {}), ...(meta.name ? { name: plain(meta.name) } : {}) } }, { returnDocument: "after" });
    if (!t) throw notFound();
  } else {
    t = await PosterTemplate.create({ name: plain(meta.name || file.name || "Poster template"), format, image: media.id, ...dims, createdBy: actor.id, isDefault: !(await PosterTemplate.exists({ format })), ...(preset ? { layout: preset, photoLayer: "above" } : {}) });
  }
  await audit(actor, meta.id ? "poster.template_replace" : "poster.template_upload", { type: "poster_template", id: String(t._id) });
  return templateDTO(t.toObject() as LooseDoc);
}

export async function saveTemplateLayout(actor: Principal, id: string, raw: unknown) {
  need(actor);
  const d = z.object({ name: z.string().trim().min(2).max(120).optional(), photoLayer: z.enum(["below", "above"]).default("below"), layout: layoutInput, configured: z.boolean().default(false) }).parse(raw);
  const t = await PosterTemplate.findById(oid(id));
  if (!t) throw notFound();
  const W = t.width ?? 0;
  const H = t.height ?? 0;
  const inside = (b?: { x?: number; y?: number; w?: number; h?: number }) => !b || b.x === undefined || ((b.x ?? 0) + (b.w ?? 0) <= W + 1 && (b.y ?? 0) + (b.h ?? 0) <= H + 1);
  for (const [k, b] of Object.entries(d.layout)) if (!inside(b as never)) throw invalid(`The ${k} area falls outside the template (${W}×${H}).`, { [k]: "v.invalid" });
  t.set({ layout: d.layout, photoLayer: d.photoLayer, configured: d.configured, ...(d.name ? { name: plain(d.name) } : {}) });
  await t.save();
  await audit(actor, "poster.template_layout", { type: "poster_template", id }, { configured: d.configured });
  return templateDTO(t.toObject() as LooseDoc);
}

export async function setDefaultTemplate(actor: Principal, id: string) {
  need(actor);
  const t = await PosterTemplate.findById(oid(id));
  if (!t) throw notFound();
  await PosterTemplate.updateMany({ format: t.format }, { $set: { isDefault: false } });
  t.isDefault = true;
  await t.save();
  await audit(actor, "poster.template_default", { type: "poster_template", id });
  return { ok: true };
}

export async function deleteTemplate(actor: Principal, id: string) {
  need(actor);
  const _id = oid(id);
  if (!_id) throw notFound();
  if (await Poster.exists({ template: _id })) throw new ServiceError("conflict", "Posters were generated from this template. Replace its artwork instead of deleting it.");
  await PosterTemplate.deleteOne({ _id });
  await audit(actor, "poster.template_delete", { type: "poster_template", id });
}

/* ----------------------------------------- generation ----------------------------------------- */

const taDate = (d: Date) => new Intl.DateTimeFormat("ta-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);

async function renderPoster(t: LooseDoc, article: LooseDoc, categoryName: string, articleUrl: string) {
  const tpl = await mediaBuffer(t.image, "orig");
  if (!tpl) throw new ServiceError("unavailable", "The template image file is missing.");
  const W = t.width as number;
  const H = t.height as number;
  const L = t.layout as Record<string, Record<string, unknown> | undefined>;
  const template = await sharp(tpl).resize(W, H, { fit: "fill" }).png().toBuffer();

  const photoBuf = await mediaBuffer(article.featuredImage, "orig");
  if (!photoBuf) throw new ServiceError("conflict", "The article's photograph is missing.");
  const p = L.photo as { x: number; y: number; w: number; h: number; fit?: "cover" | "contain"; radius?: number; exclude?: { x: number; y: number; w: number; h: number; r?: number }[] };
  const pw = Math.round(p.w);
  const ph = Math.round(p.h);
  let photo = await sharp(photoBuf)
    .resize(pw, ph, { fit: p.fit ?? "cover", position: "attention", background: { r: 0, g: 0, b: 0, alpha: 0 } }) // never stretched
    .ensureAlpha()
    .png()
    .toBuffer();
  if (p.radius || p.exclude?.length) {
    // round the photo's corners to the frame and leave holes where the template's own badges must stay visible
    const holes = (p.exclude ?? []).map((e) => `<rect x="${e.x - p.x}" y="${e.y - p.y}" width="${e.w}" height="${e.h}" rx="${e.r ?? 0}" fill="black"/>`).join("");
    const rr = p.radius ?? 0; // the frame rounds the top corners only; the headline panel starts below
    const mask = Buffer.from(`<svg width="${pw}" height="${ph}" xmlns="http://www.w3.org/2000/svg"><mask id="m"><path d="M0 ${ph}V${rr}A${rr} ${rr} 0 0 1 ${rr} 0H${pw - rr}A${rr} ${rr} 0 0 1 ${pw} ${rr}V${ph}Z" fill="white"/>${holes}</mask><rect width="${pw}" height="${ph}" fill="white" mask="url(#m)"/></svg>`);
    photo = await sharp(photo).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
  }

  const layers: OverlayOptions[] = [];
  const base = t.photoLayer === "above" ? template : await sharp({ create: { width: W, height: H, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } }).png().toBuffer();
  if (t.photoLayer === "above") layers.push({ input: photo, left: Math.round(p.x), top: Math.round(p.y) });
  else {
    layers.push({ input: photo, left: Math.round(p.x), top: Math.round(p.y) });
    layers.push({ input: template, left: 0, top: 0 });
  }

  const slotText = async (slot: Record<string, unknown> | undefined, text: string, fit = false) => {
    // unmapped slots (no box) are simply not drawn
    if (!slot || slot.enabled === false || !text || !(Number(slot.w) > 0) || !(Number(slot.h) > 0)) return;
    const s = slot as { x: number; y: number; w: number; h: number; fontSize?: number; color?: string; align?: "left" | "centre" | "right"; weight?: "normal" | "bold"; rotate?: number; valign?: "top" | "middle" };
    const turned = s.rotate === -90;
    const along = turned ? s.h : s.w; // the direction the words run
    const across = turned ? s.w : s.h;
    const img = await textImage(text, { width: along, height: fit ? across : undefined, size: s.fontSize ?? 40, color: s.color, align: s.align, weight: s.weight === "normal" ? "normal" : "bold" });
    if (!img) return;
    // keep text inside its box: shrink rather than overflow or distort
    let input = img.height > across || img.width > along ? await sharp(img.input).resize(Math.round(along), Math.round(across), { fit: "inside" }).png().toBuffer() : img.input;
    if (turned) input = await sharp(input).rotate(-90).png().toBuffer();
    const meta = await sharp(input).metadata();
    const w = meta.width ?? s.w;
    const h = meta.height ?? s.h;
    const dx = turned || s.align === "centre" ? (s.w - w) / 2 : s.align === "right" ? s.w - w : 0;
    const dy = turned || s.valign === "middle" ? (s.h - h) / 2 : 0;
    layers.push({ input, left: Math.round(s.x + Math.max(0, dx)), top: Math.round(s.y + Math.max(0, dy)) });
  };

  const lang = (article.preferredLanguage as "ta" | "en") ?? "ta";
  const headline = (article.headline?.ta as string) || article.title?.[lang] || article.title?.ta || article.title?.en || "";
  await slotText(L.headline, headline, true);
  await slotText(L.date, article.publishedAt ? taDate(article.publishedAt as Date) : "");
  await slotText(L.category, categoryName);
  await slotText(L.url, articleUrl.replace(/^https?:\/\//, ""));
  const q = L.qr as { x?: number; y?: number; w?: number; h?: number; enabled?: boolean } | undefined;
  if (q?.enabled && q.w && q.h) {
    const size = Math.round(Math.min(q.w, q.h));
    layers.push({ input: await QRCode.toBuffer(articleUrl, { type: "png", width: size, margin: 1 }), left: Math.round(q.x ?? 0), top: Math.round(q.y ?? 0) });
  }
  const lg = L.logo as { x?: number; y?: number; w?: number; h?: number; enabled?: boolean } | undefined;
  const lf = logoFile();
  if (lg?.enabled && lg.w && lg.h && lf) {
    layers.push({ input: await sharp(lf).resize(Math.round(lg.w), Math.round(lg.h), { fit: "inside" }).png().toBuffer(), left: Math.round(lg.x ?? 0), top: Math.round(lg.y ?? 0) });
  }
  return sharp(base).composite(layers).png().toBuffer();
}

export async function generatePoster(actor: Principal, articleId: string, templateId?: string) {
  need(actor);
  await connectDB();
  const a = await Article.findOne({ _id: oid(articleId), deletedAt: { $exists: false } }).lean();
  if (!a) throw notFound();
  // Never from unapproved content: only published articles, with a photograph cleared for use.
  if (a.status !== "published") throw new ServiceError("conflict", "Posters can only be generated for published articles.");
  if (!a.featuredImage) throw new ServiceError("conflict", "The article has no photograph to put on the poster.");
  const photo = await MediaAsset.findById(a.featuredImage).select("rights").lean();
  if (a.source !== "staff" && !photo?.rights?.confirmedAt) throw new ServiceError("conflict", "The photograph's usage rights have not been confirmed.");
  const t = templateId ? await PosterTemplate.findById(oid(templateId)).lean() : await PosterTemplate.findOne({ isDefault: true, configured: true }).sort({ format: 1 }).lean();
  if (!t) throw new ServiceError("conflict", "No poster template is configured yet. Upload the newspaper's template and map its areas under Posters.");
  if (!t.configured) throw new ServiceError("conflict", "This template's layout has not been confirmed yet (template configuration pending).");
  const cat = a.category ? await Category.findById(a.category).select("name").lean() : null;
  const lang = (a.preferredLanguage as "ta" | "en") ?? "ta";
  const slug = a.slug?.[lang] ?? a.slug?.ta ?? "";
  const site = (env().FRONTEND_URL || env().APP_URL).replace(/\/$/, "");
  const articleUrl = `${site}/${lang}/news/${encodeURIComponent(slug)}`;
  const png = await renderPoster(t as LooseDoc, a as unknown as LooseDoc, cat?.name?.[lang] || cat?.name?.ta || "", articleUrl);
  const media = await uploadImage(actor, { buffer: png, name: `poster-${slug.slice(0, 40)}.png` }, { alt: { ta: a.title?.ta ?? "" } }, { skipRateLimit: true });
  await MediaAsset.updateOne({ _id: media.id }, { $set: { visibility: "public", "rights.source": "admin", "rights.note": "Generated poster", "rights.confirmedAt": new Date(), "rights.confirmedBy": actor.id } });
  const p = await Poster.create({ article: a._id, template: t._id, output: media.id, format: t.format, createdBy: actor.id });
  await audit(actor, "poster.generate", { type: "article", id: articleId }, { template: String(t._id) });
  return { id: String(p._id), url: mediaUrl(media.id, "orig"), download: `/api/admin/posters/${p._id}/download`, articleUrl, format: t.format };
}

export async function posterHistory(actor: Principal, articleId?: string, page = 1) {
  need(actor);
  await connectDB();
  const filter = articleId ? { article: oid(articleId) } : {};
  const rows = await Poster.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 30).limit(30).populate("article", "title slug preferredLanguage").populate("createdBy", "name").populate("template", "name format").lean();
  const site = (env().FRONTEND_URL || env().APP_URL).replace(/\/$/, "");
  return {
    items: rows.map((r) => {
      const art = r.article as unknown as { _id: unknown; title?: { ta?: string; en?: string }; slug?: { ta?: string; en?: string }; preferredLanguage?: "ta" | "en" } | null;
      const lang = art?.preferredLanguage ?? "ta";
      return {
        id: String(r._id),
        articleId: art ? String(art._id) : undefined,
        title: art?.title?.ta || art?.title?.en || "—",
        articleUrl: art?.slug?.[lang] ? `${site}/${lang}/news/${encodeURIComponent(art.slug[lang]!)}` : undefined,
        template: (r.template as unknown as { name?: string } | null)?.name ?? "—",
        format: r.format,
        by: (r.createdBy as unknown as { name?: string } | null)?.name ?? "—",
        at: r.createdAt.toISOString(),
        url: mediaUrl(r.output, "orig"),
        download: `/api/admin/posters/${r._id}/download`,
      };
    }),
  };
}

/** Full-quality JPEG for sharing (WhatsApp and most apps prefer JPEG over WebP). */
export async function posterDownload(actor: Principal, id: string) {
  need(actor);
  const p = await Poster.findById(oid(id)).lean();
  if (!p) throw notFound();
  const buf = await mediaBuffer(p.output, "orig");
  if (!buf) throw notFound();
  return { body: await sharp(buf).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer(), name: `dinaidhigai-poster-${id}.jpg` };
}
