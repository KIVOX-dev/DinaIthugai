import type { Metadata } from "next";
import Link from "next/link";
import { apiGet } from "@/lib/api";
import { fmt, requireStaffPage } from "@/lib/admin";
import { APP_STATUS_LABEL, CARD_STATUS_LABEL, type ApplicationListRow, type ApplicationStatus } from "@/lib/platform-types";
import { Pagination } from "@/components/ui/Pagination";
import { AddReporterForm } from "@/components/admin/ReporterAdmin";

export const metadata: Metadata = { title: "Reporters & press IDs" };
const field = "rounded border border-rule bg-paper px-2 py-1.5 text-sm";

export default async function Reporters({ searchParams }: PageProps<"/admin/reporters">) {
  await requireStaffPage("/admin/reporters", "reporters.manage");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const data = await apiGet<{ items: ApplicationListRow[]; total: number; page: number; pages: number; counts: Record<string, number> }>("/admin/reporters", { status: sp.status, q: sp.q, page: sp.page, press: sp.press });
  const tab = (label: string, href: string, n?: number, active?: boolean) => (
    <Link href={href} className={`rounded-full border px-3 py-1 text-sm no-underline ${active ? "border-brand bg-brand text-brand-ink" : "border-rule bg-paper"}`}>
      {label}
      {n !== undefined && <span className="ml-1 opacity-75">{n}</span>}
    </Link>
  );
  const href = (p: number) => `/admin/reporters?${new URLSearchParams(Object.entries({ ...sp, page: String(p) }).filter(([, v]) => v) as [string, string][])}`;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="headline text-3xl">Reporter management</h1>
          <p className="text-sm text-ink2">Applications, identity cross-verification and digital press IDs. Uploading documents never approves anyone on its own.</p>
        </div>
        <AddReporterForm />
      </div>
      <div className="flex flex-wrap gap-2">
        {tab("All", "/admin/reporters", undefined, !sp.status && !sp.press)}
        {(["submitted", "pending_verification", "under_review", "info_required", "approved", "rejected", "suspended"] as ApplicationStatus[]).map((s) => tab(APP_STATUS_LABEL[s].en, `/admin/reporters?status=${s}`, data.counts[s] ?? 0, sp.status === s))}
        {tab("Renewal requests", "/admin/reporters?press=renewal", undefined, sp.press === "renewal")}
        {tab("Lost / compromised IDs", "/admin/reporters?press=lost", undefined, sp.press === "lost")}
      </div>
      <form method="get" className="flex gap-2">
        {sp.status && <input type="hidden" name="status" value={sp.status} />}
        <input name="q" defaultValue={sp.q} placeholder="Name, phone, email, district…" className={`${field} w-72`} />
        <button className="rounded bg-brand px-3 py-1.5 text-sm font-bold text-brand-ink">Search</button>
      </form>
      <div className="overflow-x-auto rounded border border-rule bg-paper">
        <table className="w-full text-left text-sm">
          <thead className="bg-paper2 text-xs uppercase text-ink3">
            <tr>
              <th className="px-3 py-2">Reporter</th>
              <th className="px-3 py-2">Region</th>
              <th className="px-3 py-2">Application</th>
              <th className="px-3 py-2">Press ID</th>
              <th className="px-3 py-2">Submitted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {data.items.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-ink2">
                  No applications here.
                </td>
              </tr>
            )}
            {data.items.map((r) => (
              <tr key={r.id}>
                <td className="px-3 py-2">
                  <Link href={`/admin/reporters/${r.id}`} className="font-medium">
                    {r.fullName}
                  </Link>
                  <div className="text-xs text-ink3">
                    {r.designation} · {r.phone} · {r.email}
                  </div>
                </td>
                <td className="px-3 py-2">
                  {r.region}
                  <div className="text-xs text-ink3">{r.district}</div>
                </td>
                <td className="px-3 py-2">{APP_STATUS_LABEL[r.status]?.en ?? r.status}</td>
                <td className="px-3 py-2">
                  {r.pressId ? (
                    <>
                      <span className="font-mono">{r.pressId.number}</span>{" "}
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${CARD_STATUS_LABEL[r.pressId.status].tone}`}>{CARD_STATUS_LABEL[r.pressId.status].en}</span>
                      {r.pressId.renewalRequested && <div className="text-xs font-bold text-brand">Renewal requested</div>}
                      {r.pressId.lost && <div className="text-xs font-bold text-accent">Reported lost</div>}
                    </>
                  ) : (
                    <span className="text-ink3">—</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-ink3">{fmt(r.submittedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination lang="en" page={data.page} pages={data.pages} href={href} />
    </div>
  );
}
