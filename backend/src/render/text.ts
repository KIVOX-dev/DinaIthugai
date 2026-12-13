/**
 * Server-side text and PDF helpers for the press card and posters. Text is shaped by Pango (inside sharp/libvips), so
 * Tamil renders correctly, always in the site's own typeface, Anek Tamil (assets/fonts, OFL licence).
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { env } from "../env";

export const BRAND = { blue: "#1a2a9a", red: "#c8281e", ink: "#15171c", ink2: "#444a55", paper: "#ffffff", paper2: "#f6f5f1" };
export const FONT_FAMILY = "Anek Tamil";

function assetPath(...p: string[]) {
  // works from src/ (tsx) and dist/ (compiled)
  for (const base of [path.resolve(__dirname, "..", "..", "assets"), path.resolve(process.cwd(), "assets"), path.resolve(process.cwd(), "backend", "assets")]) {
    const f = path.join(base, ...p);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

export const fontFile = () => env().RENDER_FONT_FILE || assetPath("fonts", "AnekTamil.ttf") || undefined;
export const logoFile = () => assetPath("logo.png");

const escapeMarkup = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type TextOpts = {
  width: number;
  /** When set together with width, the text is scaled to fit the box (used for headlines). */
  height?: number;
  size?: number;
  color?: string;
  weight?: "normal" | "bold" | "semibold";
  align?: "left" | "centre" | "right";
  spacing?: number;
};

/** Renders text to a transparent PNG (wrapped by word inside `width`). Returns null for empty text. */
export async function textImage(text: string, o: TextOpts): Promise<{ input: Buffer; width: number; height: number } | null> {
  const t = text.trim();
  if (!t) return null;
  const weight = o.weight === "bold" ? "Bold" : o.weight === "semibold" ? "SemiBold" : "";
  const markup = `<span foreground="${o.color ?? BRAND.ink}">${escapeMarkup(t)}</span>`;
  const img = sharp({
    text: {
      text: markup,
      font: `${FONT_FAMILY} ${weight} ${o.size ?? 24}`.replace(/\s+/g, " "),
      fontfile: fontFile(),
      width: Math.round(o.width),
      ...(o.height ? { height: Math.round(o.height) } : { dpi: 72 }),
      align: o.align ?? "left",
      rgba: true,
      wrap: "word",
      spacing: o.spacing,
    },
  });
  const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/** One-page PDF containing a single JPEG, sized in millimetres (no PDF library needed). */
export function jpegToPdf(jpeg: Buffer, pxWidth: number, pxHeight: number, mmWidth: number, mmHeight: number): Buffer {
  const pt = (mm: number) => Math.round((mm / 25.4) * 72 * 100) / 100;
  const W = pt(mmWidth);
  const H = pt(mmHeight);
  const content = Buffer.from(`q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`);
  const objs: Buffer[] = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${pxWidth} /Height ${pxHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`), jpeg, Buffer.from("\nendstream")]),
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from("\nendstream")]),
  ];
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1")];
  const offsets: number[] = [];
  let len = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(len);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]);
    parts.push(b);
    len += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}
