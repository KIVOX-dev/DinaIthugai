/** Renders the digital press ID card (PNG, and a credit-card sized PDF) with the live QR verification link. */
import QRCode from "qrcode";
import sharp, { type OverlayOptions } from "sharp";
import { MediaAsset } from "../models";
import { getStorageFor } from "../storage";
import { BRAND, jpegsToPdf, logoFile, textImage } from "../render/text";
import { renderArtworkCard } from "./card-artwork";
import type { PublicStatus } from "./service";

const W = 1012;
const H = 638; // CR80 card (85.6 × 54 mm) at ~300 dpi

export async function mediaBuffer(id: unknown, variant = "lg"): Promise<Buffer | null> {
  if (!id) return null;
  const m = await MediaAsset.findById(id).lean();
  if (!m) return null;
  const v = m.variants.find((x) => x.name === variant) ?? m.variants.find((x) => x.name === "orig") ?? m.variants[0];
  const obj = await getStorageFor(m.storage as "b2" | "local").get(v?.key ?? m.key);
  return obj?.body ?? null;
}

const fmt = (d: Date) => new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);

export type CardInput = {
  card: { number: string; designation?: string; region?: string; issuedAt: Date; expiresAt: Date };
  app: { fullName?: string; photo?: unknown; fatherName?: string; bloodGroup?: string; dateOfBirth?: Date; address?: string; city?: string; district?: string; phone?: string } | null;
  settings?: { orgName?: string; orgWebsite?: string; orgPhone?: string; signatoryMediaId?: unknown; cardFrontMediaId?: unknown; cardBackMediaId?: unknown; signatoryName?: string; signatoryTitle?: string; disclaimer?: string } | null;
  verify: string;
  status: PublicStatus;
};

/** Both faces of the newspaper's own card, when its artwork has been uploaded; otherwise null. */
async function artworkFaces(d: CardInput) {
  const [front, back] = await Promise.all([mediaBuffer(d.settings?.cardFrontMediaId, "orig"), mediaBuffer(d.settings?.cardBackMediaId, "orig")]);
  return front && back ? renderArtworkCard(d, front, back, await mediaBuffer(d.app?.photo, "md")) : null;
}

export async function renderCardPng(d: CardInput): Promise<Buffer> {
  const faces = await artworkFaces(d);
  if (faces) {
    const { width = 0, height = 0 } = await sharp(faces.front).metadata();
    const gap = 40;
    return sharp({ create: { width: width * 2 + gap, height, channels: 4, background: "#ffffff" } })
      .composite([{ input: faces.front, left: 0, top: 0 }, { input: faces.back, left: width + gap, top: 0 }])
      .png()
      .toBuffer();
  }
  return renderGenericCard(d);
}

async function renderGenericCard(d: CardInput): Promise<Buffer> {
  const layers: OverlayOptions[] = [];
  const add = (img: { input: Buffer } | null, left: number, top: number) => img && layers.push({ input: img.input, left: Math.round(left), top: Math.round(top) });
  /** Places rendered text centred inside a box (sharp returns text at its natural size). */
  const centre = (img: { input: Buffer; width: number; height: number } | null, bx: number, by: number, bw: number, bh: number) =>
    img && add(img, bx + Math.max(0, (bw - img.width) / 2), by + Math.max(0, (bh - img.height) / 2));

  // frame: white card, red rule under the masthead, blue footer band
  const frame = Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${W}" height="${H}" rx="28" fill="${BRAND.paper}"/>
      <rect x="0" y="118" width="${W}" height="6" fill="${BRAND.red}"/>
      <path d="M0 548 H${W} V${H - 28} a28 28 0 0 1 -28 28 H28 a28 28 0 0 1 -28 -28 Z" fill="${BRAND.blue}"/>
      <rect x="${W - 190}" y="34" width="150" height="54" rx="8" fill="${BRAND.red}"/>
      <rect x="38" y="148" width="204" height="254" rx="6" fill="${BRAND.paper2}" stroke="${BRAND.blue}" stroke-width="3"/>
    </svg>`,
  );

  const logo = logoFile();
  if (logo) add({ input: await sharp(logo).resize({ height: 78 }).png().toBuffer() }, 40, 22);
  centre(await textImage("PRESS", { width: 150, size: 34, weight: "bold", color: "#ffffff" }), W - 190, 34, 150, 54);

  const photo = await mediaBuffer(d.app?.photo, "md");
  if (photo) add({ input: await sharp(photo).resize(198, 248, { fit: "cover", position: "attention" }).png().toBuffer() }, 41, 151);

  const x = 270;
  let y = 150;
  const line = async (text: string | undefined, size: number, opts: { weight?: "bold" | "semibold"; color?: string; gap?: number } = {}) => {
    const img = await textImage(text ?? "", { width: 500, size, weight: opts.weight, color: opts.color });
    if (img) {
      add(img, x, y);
      y += Math.max(img.height, Math.round(size * 1.25)) + (opts.gap ?? 10);
    }
  };
  await line(d.app?.fullName ?? "", 40, { weight: "bold", gap: 6 });
  await line(d.card.designation, 26, { color: BRAND.ink2, gap: 4 });
  await line(d.card.region ? `Region: ${d.card.region}` : "", 22, { color: BRAND.ink2, gap: 18 });
  await line(d.card.number, 32, { weight: "bold", color: BRAND.blue, gap: 12 });
  await line(`Issued: ${fmt(d.card.issuedAt)}`, 21, { gap: 4 });
  await line(`Valid until: ${fmt(d.card.expiresAt)}`, 21, { weight: "semibold" });

  const qr = await QRCode.toBuffer(d.verify, { type: "png", errorCorrectionLevel: "M", margin: 1, width: 190, color: { dark: BRAND.ink, light: "#ffffff" } });
  add({ input: qr }, W - 230, 170);
  centre(await textImage("Scan to verify", { width: 190, size: 18, color: BRAND.ink2 }), W - 230, 364, 190, 26);

  // authorised signatory (configured by an admin in settings; reporters can never change it)
  const sig = await mediaBuffer(d.settings?.signatoryMediaId, "md");
  if (sig) add({ input: await sharp(sig).resize(200, 64, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer() }, W - 420, 412);
  centre(await textImage([d.settings?.signatoryName, d.settings?.signatoryTitle || "Authorised Signatory"].filter(Boolean).join(" · "), { width: 300, size: 17, color: BRAND.ink2 }), W - 470, 482, 300, 26);

  add(await textImage(d.settings?.disclaimer ?? "", { width: W - 80, size: 15, color: "#ffffff" }), 40, 558);
  add(await textImage([d.settings?.orgName || "DINAIDHIGAI", d.settings?.orgWebsite, d.settings?.orgPhone].filter(Boolean).join("  ·  "), { width: W - 80, size: 17, weight: "semibold", color: "#ffffff" }), 40, 600);

  if (d.status !== "VERIFIED_ACTIVE") {
    const label = d.status === "INVALID" ? "INVALID" : `NOT VALID · ${d.status}`;
    layers.push({
      input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="${H / 2 - 50}" width="${W}" height="100" fill="${BRAND.red}" fill-opacity="0.9"/></svg>`),
      left: 0,
      top: 0,
    });
    centre(await textImage(label, { width: W - 80, size: 52, weight: "bold", color: "#ffffff" }), 0, H / 2 - 50, W, 100);
  }

  return sharp(frame).composite(layers).png().toBuffer();
}

export async function renderCardPdf(d: CardInput): Promise<Buffer> {
  const faces = await artworkFaces(d);
  const pngs = faces ? [faces.front, faces.back] : [await renderGenericCard(d)];
  const pages = await Promise.all(
    pngs.map(async (png) => {
      const { data, info } = await sharp(png).flatten({ background: "#ffffff" }).jpeg({ quality: 94 }).toBuffer({ resolveWithObject: true });
      // portrait artwork prints 54 mm wide, the landscape fallback 85.6 mm wide; the other side keeps its proportion
      const mmWidth = info.width < info.height ? 54 : 85.6;
      return { jpeg: data, pxWidth: info.width, pxHeight: info.height, mmWidth, mmHeight: (mmWidth * info.height) / info.width };
    }),
  );
  return jpegsToPdf(pages);
}
