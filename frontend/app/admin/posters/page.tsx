import type { Metadata } from "next";
import { apiGet } from "@/lib/api";
import { fmt, requireStaffPage } from "@/lib/admin";
import type { PosterRow, PosterTemplateDTO } from "@/lib/platform-types";
import { TemplateEditor, UploadTemplate } from "@/components/admin/PosterTemplates";

export const metadata: Metadata = { title: "News posters" };

export default async function Posters() {
  await requireStaffPage("/admin/posters", "posters.manage");
  const [{ items, pending }, history] = await Promise.all([apiGet<{ items: PosterTemplateDTO[]; pending: boolean }>("/admin/posters/templates"), apiGet<{ items: PosterRow[] }>("/admin/posters/history")]);
  return (
    <div className="space-y-5">
      <div>
        <h1 className="headline text-3xl">News poster generator</h1>
        <p className="text-sm text-ink2">Posters are built only from published articles with an approved photograph, using the newspaper&apos;s own template. Generate them from an article&apos;s page.</p>
      </div>
      {pending && (
        <p className="rounded border border-warn bg-paper p-3 text-sm">
          <strong>Template configuration pending.</strong> Upload the newspaper&apos;s predefined poster template below, then map its photo, headline, date, category, URL/QR and logo areas and mark it as configured. No layout is invented in the meantime.
        </p>
      )}
      <UploadTemplate />
      {items.map((t) => (
        <TemplateEditor key={t.id} t={t} />
      ))}
      <section className="rounded border border-rule bg-paper">
        <h2 className="headline border-b border-rule px-4 py-3 text-xl">Generated posters</h2>
        {history.items.length === 0 ? (
          <p className="p-4 text-ink2">No posters yet.</p>
        ) : (
          <ul className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {history.items.map((p) => (
              <li key={p.id} className="space-y-1 text-sm">
                <a href={p.url} target="_blank" rel="noopener">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url.replace("/orig", "/sm")} alt="" className="w-full rounded border border-rule" />
                </a>
                <p className="line-clamp-2 font-medium">{p.articleId ? <a href={`/admin/articles/${p.articleId}`}>{p.title}</a> : p.title}</p>
                <p className="text-xs text-ink3">
                  {p.template} · {p.format} · {p.by} · {fmt(p.at)}
                </p>
                <a href={p.download} className="text-xs text-brand underline">
                  Download JPEG
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
