"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/client-api";
import { fmt } from "@/lib/admin-format";
import type { PosterRow, PosterTemplateDTO } from "@/lib/platform-types";

const btn = "rounded border border-rule px-3 py-1.5 text-sm font-bold hover:bg-paper2 disabled:opacity-50 no-underline";

/** Generate / regenerate a poster for a published article from the newspaper's own template; download or share it. */
export function PosterPanel({ articleId, templates, history }: { articleId: string; templates: PosterTemplateDTO[]; history: PosterRow[] }) {
  const ready = templates.filter((t) => t.configured);
  const [templateId, setTemplateId] = useState(ready.find((t) => t.isDefault)?.id ?? ready[0]?.id ?? "");
  const [items, setItems] = useState(history);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function generate() {
    setBusy(true);
    setErr(null);
    const r = await api<{ id: string; url: string; download: string; articleUrl: string; format: string }>("/admin/posters/generate", { body: { articleId, templateId: templateId || undefined } });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setItems((h) => [{ id: r.data.id, title: "", template: ready.find((t) => t.id === templateId)?.name ?? "", format: r.data.format, by: "you", at: new Date().toISOString(), url: r.data.url, download: r.data.download, articleUrl: r.data.articleUrl }, ...h]);
  }

  async function share(p: PosterRow) {
    const url = p.articleUrl ?? "";
    try {
      const blob = await (await fetch(p.download)).blob();
      const file = new File([blob], "dinaidhigai-poster.jpg", { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) return void (await navigator.share({ files: [file], text: url }));
    } catch {
      /* fall back to WhatsApp link */
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(url)}`, "_blank", "noopener");
  }

  return (
    <section className="rounded border border-rule bg-paper p-4 text-sm">
      <h2 className="headline text-lg">News poster</h2>
      {ready.length === 0 ? (
        <p className="mt-1 text-ink2">
          Template configuration pending: upload the newspaper&apos;s poster template and map its areas under{" "}
          <Link href="/admin/posters" className="text-brand underline">
            Posters
          </Link>
          .
        </p>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="rounded border border-rule bg-paper px-2 py-1.5" aria-label="Template">
            {ready.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.format})
              </option>
            ))}
          </select>
          <button className="rounded bg-brand px-3 py-1.5 font-bold text-brand-ink disabled:opacity-50" disabled={busy} onClick={generate}>
            {busy ? "Generating…" : items.length ? "Regenerate poster" : "Generate poster"}
          </button>
        </div>
      )}
      {err && <p className="mt-2 text-accent">{err}</p>}
      {items.length > 0 && (
        <ul className="mt-3 space-y-3">
          {items.slice(0, 4).map((p) => (
            <li key={p.id} className="flex gap-3">
              <a href={p.url} target="_blank" rel="noopener">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url.replace("/orig", "/sm")} alt="Poster preview" className="h-28 w-auto rounded border border-rule" />
              </a>
              <div className="space-y-1">
                <p className="text-xs text-ink3">
                  {p.template} · {p.format} · {fmt(p.at)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a className={btn} href={p.download}>
                    Download
                  </a>
                  <button className={btn} onClick={() => share(p)}>
                    Share
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
