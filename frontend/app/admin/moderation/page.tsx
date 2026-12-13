import type { Metadata } from "next";
import Link from "next/link";
import { apiGet } from "@/lib/api";
import { fmt, requireStaffPage } from "@/lib/admin";
import { MODERATION_LABELS, SOURCE_LABELS, type ArticleSource } from "@/lib/shared/article-states";
import type { ModerationList, ModerationStats } from "@/lib/platform-types";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Pagination } from "@/components/ui/Pagination";

export const metadata: Metadata = { title: "Moderation" };

const field = "rounded border border-rule bg-paper px-2 py-1.5 text-sm";
const FILTER_KEYS = ["source", "status", "q", "category", "location", "from", "to", "publisher", "reporter", "aiStatus"] as const;

function Stat({ label, value, href, tone }: { label: string; value: number; href: string; tone?: string }) {
  return (
    <Link href={href} className="rounded border border-rule bg-paper p-3 no-underline hover:border-brand">
      <p className="text-xs text-ink2">{label}</p>
      <p className={`headline mt-1 text-2xl ${tone ?? ""}`}>{value}</p>
    </Link>
  );
}

function Dot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span title={`${label}: ${ok ? "done" : "pending"}`} className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${ok ? "bg-ok text-white" : "border border-rule text-ink3"}`}>
      {label[0]}
    </span>
  );
}

const PHOTO: Record<string, { label: string; tone: string }> = {
  none: { label: "No photo", tone: "text-accent" },
  attached: { label: "Rights pending", tone: "text-warn" },
  confirmed: { label: "Rights confirmed", tone: "text-ok" },
  no_image_ok: { label: "No image (allowed)", tone: "text-ink2" },
};

export default async function Moderation({ searchParams }: PageProps<"/admin/moderation">) {
  await requireStaffPage("/admin/moderation", "articles.review");
  const sp = (await searchParams) as Record<string, string | undefined>;
  const source = sp.source || "moderated";
  const [stats, list] = await Promise.all([
    apiGet<ModerationStats>("/admin/moderation/stats"),
    apiGet<ModerationList>("/admin/articles", { source, status: sp.status, q: sp.q, category: sp.category, location: sp.location, from: sp.from, to: sp.to, publisher: sp.publisher, reporter: sp.reporter, aiStatus: sp.aiStatus, page: sp.page }),
  ]);
  const t = stats.totals;
  const qs = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) if (sp[k]) q.set(k, sp[k]!);
    for (const [k, v] of Object.entries(extra)) {
      if (v) q.set(k, v);
      else q.delete(k);
    }
    return `/admin/moderation?${q}`;
  };
  const isExternal = source === "external";
  return (
    <div className="space-y-5">
      <div>
        <h1 className="headline text-3xl">{isExternal ? "External news verification" : "Moderation"}</h1>
        <p className="text-sm text-ink2">
          External newspaper stories, registered reporter stories and public submissions, each with separate editorial, source, photograph-rights and publication checks. Nothing here is published without an admin.
        </p>
      </div>

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Stat label="Total incoming" value={t.incoming} href="/admin/moderation" />
        <Stat label="External awaiting review" value={t.externalAwaiting} href="/admin/moderation?source=external&status=submitted" tone={t.externalAwaiting ? "text-brand" : ""} />
        <Stat label="Reporter awaiting review" value={t.reporterAwaiting} href="/admin/moderation?source=reporter&status=submitted" tone={t.reporterAwaiting ? "text-brand" : ""} />
        <Stat label="Public awaiting review" value={t.publicAwaiting} href="/admin/moderation?source=community&status=submitted" tone={t.publicAwaiting ? "text-brand" : ""} />
        <Stat label="Under verification" value={t.underVerification} href="/admin/moderation?status=in_review" />
        <Stat label="Awaiting more information" value={t.awaitingInfo} href="/admin/moderation?status=changes_requested" tone="text-warn" />
        <Stat label="Approved" value={t.approved} href="/admin/moderation?status=approved" tone="text-ok" />
        <Stat label="Rejected" value={t.rejected} href="/admin/moderation?status=rejected" tone="text-accent" />
        <Stat label="Published" value={t.published} href="/admin/moderation?status=published" tone="text-ok" />
        <Stat label="Unpublished" value={t.unpublished} href="/admin/moderation?status=unpublished" />
        <Stat label="AI rewrite failed" value={t.aiFailed} href="/admin/moderation?source=external&aiStatus=failed" tone={t.aiFailed ? "text-accent" : ""} />
        <Stat label="Duplicates to review" value={t.duplicatesToReview} href="/admin/moderation?source=external" tone={t.duplicatesToReview ? "text-warn" : ""} />
      </section>

      <form method="get" action="/admin/moderation" className="flex flex-wrap items-end gap-2 rounded border border-rule bg-paper p-3">
        <label className="text-xs font-bold">
          Source
          <select name="source" defaultValue={sp.source ?? ""} className={`${field} mt-1 block`}>
            <option value="">All moderated</option>
            {(["external", "reporter", "community"] as ArticleSource[]).map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s].en}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold">
          Status
          <select name="status" defaultValue={sp.status ?? ""} className={`${field} mt-1 block`}>
            <option value="">Any</option>
            {Object.entries(MODERATION_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold">
          Search
          <input name="q" defaultValue={sp.q} placeholder="headline or PUB-…" className={`${field} mt-1 block w-44`} />
        </label>
        <label className="text-xs font-bold">
          Category (slug)
          <input name="category" defaultValue={sp.category} className={`${field} mt-1 block w-32`} />
        </label>
        <label className="text-xs font-bold">
          Location
          <input name="location" defaultValue={sp.location} className={`${field} mt-1 block w-32`} />
        </label>
        <label className="text-xs font-bold">
          From
          <input type="date" name="from" defaultValue={sp.from} className={`${field} mt-1 block`} />
        </label>
        <label className="text-xs font-bold">
          To
          <input type="date" name="to" defaultValue={sp.to} className={`${field} mt-1 block`} />
        </label>
        <label className="text-xs font-bold">
          Newspaper
          <select name="publisher" defaultValue={sp.publisher ?? ""} className={`${field} mt-1 block max-w-44`}>
            <option value="">Any</option>
            {stats.publishers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold">
          Reporter
          <select name="reporter" defaultValue={sp.reporter ?? ""} className={`${field} mt-1 block max-w-44`}>
            <option value="">Any</option>
            {stats.reporters.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold">
          AI status
          <select name="aiStatus" defaultValue={sp.aiStatus ?? ""} className={`${field} mt-1 block`}>
            <option value="">Any</option>
            {["done", "failed", "pending", "manual", "skipped_duplicate"].map((s) => (
              <option key={s} value={s}>
                {s.replace("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <button className="rounded bg-brand px-3 py-1.5 text-sm font-bold text-brand-ink">Filter</button>
        <Link href="/admin/moderation" className="px-2 py-1.5 text-sm">
          Reset
        </Link>
      </form>

      <div className="overflow-x-auto rounded border border-rule bg-paper">
        <table className="w-full text-left text-sm">
          <thead className="bg-paper2 text-xs uppercase text-ink3">
            <tr>
              <th className="px-3 py-2">Article</th>
              <th className="px-3 py-2">Source</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2" title="Editorial · Source · Photo rights · Publication">Checks</th>
              <th className="px-3 py-2">Photograph</th>
              <th className="px-3 py-2">Received</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-rule">
            {list.items.length === 0 && (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-ink2">
                  Nothing matches these filters.
                </td>
              </tr>
            )}
            {list.items.map((r) => (
              <tr key={r.id} className="align-top">
                <td className="max-w-md px-3 py-2">
                  <Link href={`/admin/articles/${r.id}`} className="font-medium">
                    {r.title}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink3">
                    {r.reference && <span>{r.reference}</span>}
                    {r.category && <span>{r.category}</span>}
                    {r.location && <span>{r.location}</span>}
                    {r.aiStatus && <span className={r.aiStatus === "failed" ? "font-bold text-accent" : ""}>AI: {r.aiStatus.replace("_", " ")}</span>}
                    {r.duplicates > 0 && <span className="font-bold text-warn">{r.duplicates} possible duplicate(s)</span>}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <span className="whitespace-nowrap">{SOURCE_LABELS[r.source as ArticleSource]?.en ?? r.source}</span>
                  <div className="text-xs text-ink3">{r.publisher ?? r.submitter ?? ""}</div>
                </td>
                <td className="px-3 py-2">
                  <StatusBadge status={r.status} lang="en" />
                </td>
                <td className="px-3 py-2">
                  <span className="flex gap-1">
                    <Dot ok={r.checks.editorial} label="Editorial" />
                    <Dot ok={r.checks.source} label="Source" />
                    <Dot ok={r.checks.photoRights} label="Rights (photo)" />
                    <Dot ok={r.checks.publication} label="Publication" />
                  </span>
                </td>
                <td className={`whitespace-nowrap px-3 py-2 text-xs font-bold ${PHOTO[r.photo]?.tone ?? ""}`}>{PHOTO[r.photo]?.label}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-ink3">{fmt(r.submittedAt ?? r.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination lang="en" page={list.page} pages={list.pages} href={(p: number) => qs({ page: String(p) })} />
    </div>
  );
}
