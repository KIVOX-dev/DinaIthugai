import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet } from "@/lib/api";
import { formatDate } from "@/lib/i18n/dictionary";
import { APP_STATUS_LABEL, CARD_STATUS_LABEL, type ReporterDashboard } from "@/lib/platform-types";
import { StatusBadge } from "@/components/ui/StatusBadge";

export const metadata: Metadata = { title: "செய்தியாளர் · Reporter", robots: { index: false } };

export default async function ReporterHome({ params }: PageProps<"/[lang]/reporter">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const ta = lang === "ta";
  const d = await apiGet<ReporterDashboard>("/reporter/dashboard");
  const stat = (label: string, n: number, href?: string) => {
    const body = (
      <div className="rounded border border-rule bg-paper p-3">
        <p className="text-xs text-ink2">{label}</p>
        <p className="headline text-2xl">{n}</p>
      </div>
    );
    return href ? (
      <Link href={href} className="no-underline">
        {body}
      </Link>
    ) : (
      body
    );
  };

  if (!d.application || d.application.status === "draft") {
    return (
      <div className="space-y-4">
        <h1 className="headline text-3xl">{ta ? "தின இதிகை செய்தியாளராகப் பதிவு செய்யுங்கள்" : "Become a DINAIDHIGAI reporter"}</h1>
        <p className="text-ink2">
          {ta
            ? "உங்கள் விவரங்கள், புகைப்படம் மற்றும் அடையாள ஆவணங்களுடன் விண்ணப்பிக்கவும். எங்கள் நிர்வாகம் சரிபார்த்து ஒப்புதல் அளித்த பின்னர் டிஜிட்டல் பத்திரிகை அடையாள அட்டை வழங்கப்படும்."
            : "Apply with your details, photograph and identity documents. Once our administrators have verified and approved you, you receive a digital press ID."}
        </p>
        <Link href={`/${lang}/reporter/apply`} className="inline-block rounded bg-brand px-5 py-2.5 font-bold text-brand-ink no-underline">
          {d.application ? (ta ? "விண்ணப்பத்தைத் தொடரவும்" : "Continue your application") : ta ? "விண்ணப்பிக்கவும்" : "Apply now"}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="headline text-3xl">{d.name}</h1>
        <p className="text-ink2">
          {ta ? "விண்ணப்ப நிலை" : "Application"}: <strong>{APP_STATUS_LABEL[d.application.status][lang]}</strong>
        </p>
        {d.application.infoRequest && d.application.status === "info_required" && (
          <p className="mt-2 rounded border border-warn bg-paper p-3">
            {d.application.infoRequest}{" "}
            <Link href={`/${lang}/reporter/apply`} className="text-brand underline">
              {ta ? "புதுப்பிக்க" : "Update application"}
            </Link>
          </p>
        )}
        {d.application.decisionReason && ["rejected", "suspended"].includes(d.application.status) && <p className="mt-2 rounded border border-accent bg-paper p-3">{d.application.decisionReason}</p>}
      </div>

      {d.pressId && (
        <Link href={`/${lang}/reporter/press-id`} className="flex flex-wrap items-center gap-3 rounded border border-rule bg-paper p-4 no-underline">
          <span className="font-mono text-xl font-bold text-brand">{d.pressId.number}</span>
          <span className={`rounded px-2 py-0.5 text-xs font-bold ${CARD_STATUS_LABEL[d.pressId.status].tone}`}>{CARD_STATUS_LABEL[d.pressId.status][lang]}</span>
          <span className="text-sm text-ink2">
            {ta ? "காலாவதி" : "Expires"}: {formatDate(d.pressId.expiresAt, lang)}
          </span>
        </Link>
      )}
      {!d.standing.ok && d.application.status === "approved" && <p className="rounded border border-warn bg-paper p-3 text-sm">{d.standing.message}</p>}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {stat(ta ? "மொத்தம்" : "Total submitted", d.stats.total, `/${lang}/reporter/articles`)}
        {stat(ta ? "நிலுவையில்" : "Pending", d.stats.pending, `/${lang}/reporter/articles?status=submitted`)}
        {stat(ta ? "ஒப்புதல்" : "Approved", d.stats.approved, `/${lang}/reporter/articles?status=approved`)}
        {stat(ta ? "வெளியானவை" : "Published", d.stats.published, `/${lang}/reporter/articles?status=published`)}
        {stat(ta ? "நிராகரிக்கப்பட்டவை" : "Rejected", d.stats.rejected, `/${lang}/reporter/articles?status=rejected`)}
      </section>

      <section className="rounded border border-rule bg-paper">
        <h2 className="headline border-b border-rule px-4 py-3 text-xl">{ta ? "அண்மைச் செயல்பாடு" : "Recent activity"}</h2>
        {d.recent.length === 0 ? (
          <p className="p-4 text-ink2">{ta ? "இன்னும் செய்திகள் இல்லை." : "No stories yet."}</p>
        ) : (
          <ul className="divide-y divide-rule">
            {d.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <Link href={`/${lang}/account/submissions/${r.id}`}>{r.title}</Link>
                <span className="flex items-center gap-2 text-xs text-ink3">
                  {formatDate(r.updatedAt, lang)} <StatusBadge status={r.status} lang={lang} />
                </span>
                {r.note && <p className="w-full text-sm text-ink2">{r.note}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
