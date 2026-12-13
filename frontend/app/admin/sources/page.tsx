import type { Metadata } from "next";
import Link from "next/link";
import { apiGet } from "@/lib/api";
import { fmt, requireStaffPage } from "@/lib/admin";
import type { NewsSourceDTO } from "@/lib/platform-types";

export const metadata: Metadata = { title: "News sources" };

export default async function Sources() {
  await requireStaffPage("/admin/sources", "sources.manage");
  const { items } = await apiGet<{ items: NewsSourceDTO[] }>("/admin/sources");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="headline text-3xl">External news sources</h1>
          <p className="text-sm text-ink2">Authorised newspaper feeds and licensed sections. Fetched stories are reworded by the AI and wait in External news verification; nothing is published automatically.</p>
        </div>
        <Link href="/admin/sources/new" className="rounded bg-brand px-4 py-2 font-bold text-brand-ink no-underline">
          Add source
        </Link>
      </div>
      <div className="overflow-x-auto rounded border border-rule bg-paper">
        <table className="w-full text-left text-sm">
          <thead className="bg-paper2 text-xs uppercase text-ink3">
            <tr>
              <th className="px-3 py-2">Source</th>
              <th className="px-3 py-2">Licence</th>
              <th className="px-3 py-2">State</th>
              <th className="px-3 py-2">Every</th>
              <th className="px-3 py-2">Last run</th>
              <th className="px-3 py-2">Last success</th>
              <th className="px-3 py-2">Waiting review</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {items.map((s) => (
              <tr key={s.id} className="align-top">
                <td className="px-3 py-2">
                  <Link href={`/admin/sources/${s.id}`} className="font-medium">
                    {s.name}
                  </Link>
                  <div className="text-xs text-ink3">
                    {s.publisher} · {s.kind === "rss" ? "RSS" : "licensed sections"}
                  </div>
                  {s.lastError && <div className="mt-1 max-w-sm truncate text-xs text-accent" title={s.lastError}>{s.lastError}</div>}
                </td>
                <td className={`px-3 py-2 font-bold ${s.licence.status === "confirmed" ? "text-ok" : "text-warn"}`}>{s.licence.status === "confirmed" ? "Confirmed" : "Not confirmed"}</td>
                <td className="px-3 py-2">{s.running ? <span className="font-bold text-brand">Running…</span> : s.enabled ? <span className="text-ok">Enabled</span> : <span className="text-ink3">Disabled</span>}</td>
                <td className="whitespace-nowrap px-3 py-2">{s.frequencyMinutes >= 60 ? `${Math.round(s.frequencyMinutes / 60)} h` : `${s.frequencyMinutes} min`}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">
                  {fmt(s.lastRunAt)}
                  {s.lastResult && (
                    <div className="text-ink3">
                      {s.lastResult.imported ?? 0} new · {s.lastResult.failed ?? 0} failed · {s.lastResult.aiFailed ?? 0} AI failed
                    </div>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{fmt(s.lastSuccessAt)}</td>
                <td className="px-3 py-2">
                  <Link href={`/admin/moderation?source=external&publisher=${s.id}`}>{s.pending ?? 0}</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
