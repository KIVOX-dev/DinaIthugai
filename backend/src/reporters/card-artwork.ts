/**
 * Fills the newspaper's own ID card artwork (front and back, designed at 638 × 993). Only the placeholders in that
 * design are replaced or filled; everything else, including the printed signature and office details, is left as drawn.
 */
import QRCode from "qrcode";
import sharp, { type OverlayOptions } from "sharp";
import { textImage } from "../render/text";
import type { CardInput } from "./card";

const BASE = { w: 638, h: 993 };
const S = 2; // render at twice the design size for crisp print
const px = (v: number) => Math.round(v * S);
const WHITE = "#ffffff";
const YELLOW = "#ffc90e";

type Img = { input: Buffer; width: number; height: number } | null;

const dmy = (d?: Date) => (d ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(d)) : "");

/** Colour of one design pixel, used to paint over a placeholder so the patch is invisible. */
async function colourAt(art: Buffer, x: number, y: number) {
  const d = await sharp(art).extract({ left: px(x), top: px(y), width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  return `rgb(${d[0]},${d[1]},${d[2]})`;
}

function patch(x: number, y: number, w: number, h: number, from: string, to = from): OverlayOptions {
  const svg = `<svg width="${px(w)}" height="${px(h)}" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`;
  return { input: Buffer.from(svg), left: px(x), top: px(y) };
}

/** Text no wider or taller than its box (shrunk if needed), placed left or centred, vertically centred. */
async function text(value: string, box: { x: number; y: number; w: number; h: number }, size: number, color: string, centre = false): Promise<OverlayOptions | null> {
  let img: Img = await textImage(value, { width: px(box.w) * 3, size: px(size), color, weight: "bold" });
  if (!img) return null;
  if (img.width > px(box.w) || img.height > px(box.h)) {
    const { data, info } = await sharp(img.input).resize(px(box.w), px(box.h), { fit: "inside" }).png().toBuffer({ resolveWithObject: true });
    img = { input: data, width: info.width, height: info.height };
  }
  return { input: img.input, left: px(box.x) + (centre ? Math.round((px(box.w) - img.width) / 2) : 0), top: px(box.y) + Math.round((px(box.h) - img.height) / 2) };
}

/** Splits an address into at most `lines` lines of roughly equal length. */
function wrap(value: string, perLine: number, lines: number) {
  const out: string[] = [""];
  for (const word of value.split(/\s+/)) {
    const next = `${out[out.length - 1]} ${word}`.trim();
    if (next.length > perLine && out[out.length - 1] && out.length < lines) out.push(word);
    else out[out.length - 1] = next;
  }
  return out;
}

const banner = async (d: CardInput): Promise<OverlayOptions[]> => {
  if (d.status === "VERIFIED_ACTIVE") return [];
  const label = d.status === "INVALID" ? "INVALID" : `NOT VALID · ${d.status}`;
  const layers: (OverlayOptions | null)[] = [patch(0, 440, BASE.w, 90, "#111111"), await text(label, { x: 20, y: 440, w: 598, h: 90 }, 40, WHITE, true)];
  return layers.filter((l): l is OverlayOptions => !!l);
};

async function front(d: CardInput, art: Buffer, photo: Buffer | null) {
  const layers: (OverlayOptions | null)[] = [];
  const badge = { x: 199, y: 185, w: 243, h: 49 };
  if (photo) {
    // photo window with its rounded lower-right corner; the ID badge of the design stays on top
    const w = px(382);
    const h = px(506);
    const r = px(78);
    const mask = Buffer.from(
      `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg"><mask id="m"><path d="M0 0H${w}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H0Z" fill="white"/><rect x="${px(badge.x - 130)}" y="${px(badge.y - 212)}" width="${px(badge.w)}" height="${px(badge.h)}" rx="${px(14)}" fill="black"/></mask><rect width="${w}" height="${h}" fill="white" mask="url(#m)"/></svg>`,
    );
    const fitted = await sharp(photo).resize(w, h, { fit: "cover", position: "attention" }).ensureAlpha().png().toBuffer();
    layers.push({ input: await sharp(fitted).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer(), left: px(130), top: px(212) });
  }
  // "ID No.DI_" placeholder
  layers.push(patch(214, 192, 214, 34, await colourAt(art, 209, 209), await colourAt(art, 432, 209)));
  layers.push(await text(`ID No. ${d.card.number}`, { x: 214, y: 190, w: 214, h: 38 }, 29, WHITE, true));
  // "NAME" placeholder
  layers.push(patch(246, 734, 146, 52, await colourAt(art, 243, 760), await colourAt(art, 395, 760)));
  layers.push(await text((d.app?.fullName ?? "").toUpperCase(), { x: 40, y: 738, w: 558, h: 50 }, 34, YELLOW, true));
  layers.push(await text([d.card.designation, d.card.region].filter(Boolean).join(" · "), { x: 50, y: 798, w: 538, h: 40 }, 22, WHITE, true));
  return layers;
}

async function back(d: CardInput, art: Buffer) {
  const a = d.app;
  const layers: (OverlayOptions | null)[] = [];
  const line = (value: string, x: number, y: number, w: number) => text(value, { x, y: y - 15, w, h: 30 }, 21, WHITE);
  layers.push(await line(a?.fatherName ?? "", 250, 72, 350));
  layers.push(await line(dmy(a?.dateOfBirth), 238, 111, 360));
  const address = [a?.address, a?.city, a?.district].filter((v, i, all) => v && all.findIndex((x) => x === v) === i).join(", ");
  const lines = address ? wrap(address, 36, 3) : [];
  for (let i = 0; i < lines.length; i++) layers.push(await line(lines[i], 36, 186 + i * 24, 385));
  layers.push(await line(a?.phone ?? "", 150, 266, 270));
  layers.push(await line(a?.bloodGroup ?? "", 232, 309, 190));

  // QR window: cover the crossed placeholder, keep the design's rounded frame
  layers.push({ input: Buffer.from(`<svg width="${px(152)}" height="${px(168)}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" rx="${px(16)}" fill="#ffffff"/></svg>`), left: px(436), top: px(271) });
  layers.push({ input: await QRCode.toBuffer(d.verify, { type: "png", errorCorrectionLevel: "M", margin: 0, width: px(138) }), left: px(442), top: px(286) });

  // "VALID TILL 2028": year from this card's expiry
  layers.push(patch(38, 710, 205, 29, await colourAt(art, 36, 724)));
  layers.push(await text(`VALID TILL ${new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone: "Asia/Kolkata" }).format(d.card.expiresAt)}`, { x: 40, y: 708, w: 202, h: 32 }, 23, "#111111"));
  return layers;
}

export async function renderArtworkCard(d: CardInput, frontArt: Buffer, backArt: Buffer, photo: Buffer | null) {
  const [f, b] = await Promise.all([frontArt, backArt].map((a) => sharp(a).resize(px(BASE.w), px(BASE.h), { fit: "fill" }).png().toBuffer()));
  const stop = await banner(d);
  const compose = async (art: Buffer, layers: (OverlayOptions | null)[]) => sharp(art).composite([...layers.filter((l): l is OverlayOptions => !!l), ...stop]).png().toBuffer();
  return { front: await compose(f, await front(d, f, photo)), back: await compose(b, await back(d, b)) };
}
