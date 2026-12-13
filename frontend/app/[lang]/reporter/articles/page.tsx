import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet } from "@/lib/api";
import { formatDate } from "@/lib/i18n/dictionary";
import { StatusBadge } from "@/components/ui/StatusBadge";

export const metadata: Metadata = { title: "என் செய்திகள் · My articles", robots: { index: false } };

type Row = { id: string; title: string; status: string; source: string; updatedAt: string; submittedAt?: string; publishedAt?: string };

export default async function ReporterArticles({ params, searchParams }: PageProps<"/[lang]/reporter/articles">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const ta = lang === "ta";
  const sp = (await searchParams) as { status?: string };
  const data = await apiGet<{ items: Row[]; counts: Record<string, number> }>("/articles/mine", { status: sp.status });
  const items = data.items.filter((r) => r.source === "reporter");
  const tabs: [string | undefined, string][] = [
    [undefined, ta ? "அனைத்தும்" : "All"],
    ["submitted", ta ? "நிலுவையில்" : "Pending"],
    ["changes_requested", ta ? "திருத்தம் தேவை" : "Changes requested"],
    ["approved", ta ? "ஒப்புதல்" : "Approved"],
    ["published", ta ? "வெளியானவை" : "Published"],
    ["rejected", ta ? "நிராகரிக்கப்பட்டவை" : "Rejected"],
  ];
  return (
    <div className="space-y-4">
      <h1 className="headline text-3xl">{sp.status === "published" ? (ta ? "என் செய்திகள்" : "My articles") : ta ? "சமர்ப்பிப்பு வரலாறு" : "Submission history"}</h1>
      <div className="flex flex-wrap gap-2">
        {tabs.map(([s, label]) => (
          <Link key={label} href={`/${lang}/reporter/articles${s ? `?status=${s}` : ""}`} className={`rounded-full border px-3 py-1 text-sm no-underline ${sp.status === s ? "border-brand bg-brand text-brand-ink" : "border-rule bg-paper"}`}>
            {label}
          </Link>
        ))}
      </div>
      {items.length === 0 ? (
        <p className="text-ink2">{ta ? "செய்திகள் இல்லை." : "No stories here."}</p>
      ) : (
        <ul className="divide-y divide-rule rounded border border-rule bg-paper">
          {items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <Link href={`/${lang}/account/submissions/${r.id}`} className="font-medium">
                {r.title}
              </Link>
              <span className="flex items-center gap-2 text-xs text-ink3">
                {formatDate(r.publishedAt ?? r.submittedAt ?? r.updatedAt, lang)} <StatusBadge status={r.status} lang={lang} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
