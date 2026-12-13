import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGet, apiGetOrNull } from "@/lib/api";
import { fmt, requireStaffPage } from "@/lib/admin";
import type { ImportRunDTO, NewsSourceDTO } from "@/lib/platform-types";
import { SourceForm } from "@/components/admin/SourceForm";

export const metadata: Metadata = { title: "News source" };

export default async function SourcePage({ params }: PageProps<"/admin/sources/[id]">) {
  const { id } = await params;
  await requireStaffPage(`/admin/sources/${id}`, "sources.manage");
  const [data, list] = await Promise.all([apiGetOrNull<{ source: NewsSourceDTO; runs: ImportRunDTO[] }>(`/admin/sources/${id}`), apiGet<{ dinamalarSections: { key: string; name: string }[] }>("/admin/sources")]);
  if (!data) notFound();
  const { source, runs } = data;
  return (
    <div className="space-y-5">
      <div>
        <Link href="/admin/sources" className="text-sm">
          ← All sources
        </Link>
        <h1 className="headline text-3xl">{source.name}</h1>
        <p className="text-sm text-ink2">
          Last run {fmt(source.lastRunAt)} · last success {fmt(source.lastSuccessAt)} ·{" "}
          <Link href={`/admin/moderation?source=external&publisher=${source.id}`}>stories from this source</Link>
        </p>
        {source.lastError && <p className="mt-1 text-sm text-accent">Last error: {source.lastError}</p>}
      </div>
      <div className="max-w-3xl">
        <SourceForm source={source} sections={list.dinamalarSections} />
      </div>
      <section className="rounded border border-rule bg-paper">
        <h2 className="headline border-b border-rule px-4 py-3 text-xl">Fetch history</h2>
        {runs.length === 0 ? (
          <p className="p-4 text-ink2">No runs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-paper2 text-xs uppercase text-ink3">
                <tr>
                  <th className="px-3 py-2">Started</th>
                  <th className="px-3 py-2">Trigger</th>
                  <th className="px-3 py-2">Result</th>
                  <th className="px-3 py-2">Checked</th>
                  <th className="px-3 py-2">New</th>
                  <th className="px-3 py-2">Duplicates</th>
                  <th className="px-3 py-2">Skipped</th>
                  <th className="px-3 py-2">Failed</th>
                  <th className="px-3 py-2">AI failed</th>
                  <th className="px-3 py-2">Errors</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {runs.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="whitespace-nowrap px-3 py-2">{fmt(r.startedAt)}</td>
                    <td className="px-3 py-2">{r.trigger}</td>
                    <td className={`px-3 py-2 font-bold ${r.ok ? "text-ok" : r.finishedAt ? "text-accent" : "text-brand"}`}>{r.finishedAt ? (r.ok ? "OK" : "Failed") : "Running"}</td>
                    <td className="px-3 py-2">{r.checked}</td>
                    <td className="px-3 py-2">{r.imported}</td>
                    <td className="px-3 py-2">{r.duplicates}</td>
                    <td className="px-3 py-2">{r.skipped}</td>
                    <td className="px-3 py-2">{r.failed}</td>
                    <td className="px-3 py-2">{r.aiFailed}</td>
                    <td className="max-w-md px-3 py-2 text-xs text-accent">
                      {r.errors.slice(0, 3).map((e, i) => (
                        <div key={i} className="truncate" title={e}>
                          {e}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
