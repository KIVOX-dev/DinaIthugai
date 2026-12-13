"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import type { Box, PosterTemplateDTO, TextSlot } from "@/lib/platform-types";
import { FormAlert } from "@/components/forms/Field";

const btn = "rounded border border-rule px-3 py-1.5 text-sm font-bold hover:bg-paper2 disabled:opacity-50";
const primary = "rounded bg-brand px-3 py-1.5 text-sm font-bold text-brand-ink disabled:opacity-50";
const num = "w-20 rounded border border-rule bg-paper px-1.5 py-1 text-sm";
type SlotKey = "photo" | "headline" | "date" | "category" | "url" | "qr" | "logo";
const SLOTS: { key: SlotKey; label: string; text?: boolean; colour: string }[] = [
  { key: "photo", label: "Photograph area", colour: "#1a2a9a" },
  { key: "headline", label: "Headline", text: true, colour: "#c8281e" },
  { key: "date", label: "Date", text: true, colour: "#17724a" },
  { key: "category", label: "Category", text: true, colour: "#9a6200" },
  { key: "url", label: "Article URL", text: true, colour: "#6b21a8" },
  { key: "qr", label: "QR code", colour: "#0e7490" },
  { key: "logo", label: "Logo", colour: "#444a55" },
];

export function UploadTemplate({ replaceId, onDone }: { replaceId?: string; onDone?: () => void }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [format, setFormat] = useState("1:1");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function upload() {
    if (!file) return setErr("Choose the template image (PNG keeps transparent areas).");
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("format", format);
    if (name) fd.append("name", name);
    if (replaceId) fd.append("id", replaceId);
    const r = await api("/admin/posters/templates", { form: fd });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setErr(null);
    onDone?.();
    router.refresh();
  }
  return (
    <div className="flex flex-wrap items-end gap-2 rounded border border-rule bg-paper p-3">
      <label className="text-xs font-bold">
        {replaceId ? "New artwork" : "Template image"}
        <input type="file" accept="image/png,image/jpeg,image/webp" className="mt-1 block text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {!replaceId && (
        <label className="text-xs font-bold">
          Name
          <input className="mt-1 block rounded border border-rule bg-paper px-2 py-1.5 text-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="WhatsApp square" />
        </label>
      )}
      <label className="text-xs font-bold">
        Format
        <select className="mt-1 block rounded border border-rule bg-paper px-2 py-1.5 text-sm" value={format} onChange={(e) => setFormat(e.target.value)}>
          <option value="1:1">Square 1:1</option>
          <option value="4:5">Portrait 4:5</option>
          <option value="9:16">Vertical 9:16</option>
        </select>
      </label>
      <button className={primary} disabled={busy} onClick={upload}>
        {busy ? "Uploading…" : replaceId ? "Replace artwork" : "Upload template"}
      </button>
      {err && <p className="w-full text-sm text-accent">{err}</p>}
    </div>
  );
}

/** Map the uploaded template's real areas (in template pixels) with a live overlay preview. */
export function TemplateEditor({ t }: { t: PosterTemplateDTO }) {
  const router = useRouter();
  const [layout, setLayout] = useState<PosterTemplateDTO["layout"]>(() => ({
    photo: t.layout.photo?.w ? t.layout.photo : { x: 0, y: 0, w: t.width, h: Math.round(t.height * 0.6), fit: "cover" },
    headline: t.layout.headline?.w ? t.layout.headline : { x: Math.round(t.width * 0.05), y: Math.round(t.height * 0.65), w: Math.round(t.width * 0.9), h: Math.round(t.height * 0.2), fontSize: 56, color: "#ffffff", align: "left", weight: "bold", enabled: true },
    date: t.layout.date ?? { x: 0, y: 0, w: 0, h: 0, enabled: false },
    category: t.layout.category ?? { x: 0, y: 0, w: 0, h: 0, enabled: false },
    url: t.layout.url ?? { x: 0, y: 0, w: 0, h: 0, enabled: false },
    qr: t.layout.qr ?? { x: 0, y: 0, w: 0, h: 0, enabled: false },
    logo: t.layout.logo ?? { x: 0, y: 0, w: 0, h: 0, enabled: false },
  }));
  const [photoLayer, setPhotoLayer] = useState(t.photoLayer);
  const [configured, setConfigured] = useState(t.configured);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [replace, setReplace] = useState(false);

  const slot = (k: SlotKey) => (layout[k] ?? {}) as Partial<TextSlot> & { fit?: string };
  const setSlot = (k: SlotKey, patch: Record<string, unknown>) => setLayout((l) => ({ ...l, [k]: { ...(l[k] ?? {}), ...patch } }));
  const enabled = (k: SlotKey) => k === "photo" || k === "headline" || !!slot(k).enabled;

  async function save() {
    // unused optional areas are sent as just { enabled: false }
    const clean = Object.fromEntries(Object.entries(layout).map(([k, v]) => [k, k === "photo" || k === "headline" || (v as { enabled?: boolean })?.enabled ? v : { enabled: false }]));
    const r = await api(`/admin/posters/templates/${t.id}`, { method: "PUT", body: { layout: clean, photoLayer, configured } });
    setMsg(r.ok ? { kind: "ok", text: configured ? "Layout saved. Template ready for posters." : "Layout saved (not yet marked as configured)." } : { kind: "error", text: r.error });
    router.refresh();
  }
  async function act(path: string, method = "POST") {
    if (method === "DELETE" && !window.confirm("Delete this template?")) return;
    const r = await api(`/admin/posters/templates/${t.id}${path}`, { method, body: method === "POST" ? {} : undefined });
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    router.refresh();
  }

  return (
    <div className="grid gap-4 rounded border border-rule bg-paper p-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <div>
        <div className="relative w-full overflow-hidden rounded border border-rule bg-paper2" style={{ aspectRatio: `${t.width} / ${t.height}` }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={t.imageUrl} alt={t.name} className="absolute inset-0 h-full w-full" />
          {SLOTS.filter((s) => enabled(s.key)).map((s) => {
            const b = slot(s.key) as Box;
            if (!b.w || !b.h) return null;
            return (
              <div
                key={s.key}
                className="absolute flex items-start justify-start border-2 text-[10px] font-bold"
                style={{ left: `${(b.x / t.width) * 100}%`, top: `${(b.y / t.height) * 100}%`, width: `${(b.w / t.width) * 100}%`, height: `${(b.h / t.height) * 100}%`, borderColor: s.colour, color: s.colour, background: `${s.colour}22` }}
              >
                <span className="bg-white/80 px-1">{s.label}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-ink3">
          {t.width} × {t.height}px · {t.format} {t.isDefault && "· default"}
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {!t.isDefault && (
            <button className={btn} onClick={() => act("/default")}>
              Set as default
            </button>
          )}
          <button className={btn} onClick={() => setReplace((r) => !r)}>
            Replace artwork
          </button>
          <button className="rounded border border-accent px-3 py-1.5 text-sm font-bold text-accent" onClick={() => act("", "DELETE")}>
            Delete
          </button>
        </div>
        {replace && (
          <div className="mt-2">
            <UploadTemplate replaceId={t.id} onDone={() => setReplace(false)} />
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="headline text-lg">{t.name}</h3>
        {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}
        <p className="text-xs text-ink2">Enter each area exactly as it appears in your template artwork (pixels from the top-left corner). Photographs are fitted without distortion; text shrinks to stay inside its area.</p>
        <label className="flex items-center gap-2 text-sm">
          Photograph is drawn
          <select className="rounded border border-rule bg-paper px-2 py-1" value={photoLayer} onChange={(e) => setPhotoLayer(e.target.value as "below" | "above")}>
            <option value="below">below the template (template has a transparent window)</option>
            <option value="above">on top of the template</option>
          </select>
        </label>
        <div className="space-y-2">
          {SLOTS.map((s) => {
            const v = slot(s.key);
            const optional = s.key !== "photo" && s.key !== "headline";
            return (
              <fieldset key={s.key} className="rounded border border-rule p-2">
                <legend className="px-1 text-sm font-bold" style={{ color: s.colour }}>
                  {optional && <input type="checkbox" className="mr-1" checked={!!v.enabled} onChange={(e) => setSlot(s.key, { enabled: e.target.checked })} />}
                  {s.label}
                </legend>
                {enabled(s.key) && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {(["x", "y", "w", "h"] as const).map((d) => (
                      <label key={d}>
                        {d.toUpperCase()} <input type="number" min={0} className={num} value={v[d] ?? 0} onChange={(e) => setSlot(s.key, { [d]: Number(e.target.value) })} />
                      </label>
                    ))}
                    {s.key === "photo" && (
                      <select className="rounded border border-rule bg-paper px-1.5 py-1" value={v.fit ?? "cover"} onChange={(e) => setSlot("photo", { fit: e.target.value })}>
                        <option value="cover">Fill area (crop edges)</option>
                        <option value="contain">Fit whole photo</option>
                      </select>
                    )}
                    {s.text && (
                      <>
                        <label>
                          Size <input type="number" min={8} max={300} className={num} value={v.fontSize ?? 40} onChange={(e) => setSlot(s.key, { fontSize: Number(e.target.value) })} />
                        </label>
                        <label>
                          Colour <input type="color" value={v.color ?? "#ffffff"} onChange={(e) => setSlot(s.key, { color: e.target.value })} />
                        </label>
                        <select className="rounded border border-rule bg-paper px-1.5 py-1" value={v.align ?? "left"} onChange={(e) => setSlot(s.key, { align: e.target.value })}>
                          <option value="left">Left</option>
                          <option value="centre">Centre</option>
                          <option value="right">Right</option>
                        </select>
                        <select className="rounded border border-rule bg-paper px-1.5 py-1" value={v.weight ?? "bold"} onChange={(e) => setSlot(s.key, { weight: e.target.value })}>
                          <option value="bold">Bold</option>
                          <option value="normal">Regular</option>
                        </select>
                      </>
                    )}
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
        <label className="flex items-start gap-2 text-sm font-bold">
          <input type="checkbox" className="mt-1" checked={configured} onChange={(e) => setConfigured(e.target.checked)} />
          The areas above match our template: use it for posters
        </label>
        <button className={primary} onClick={save}>
          Save layout
        </button>
      </div>
    </div>
  );
}
