import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet } from "@/lib/api";
import type { ReportConfig, ReporterDashboard } from "@/lib/platform-types";
import { NewsReportForm } from "@/components/forms/NewsReportForm";

export const metadata: Metadata = { title: "செய்தி அனுப்பு · Submit news", robots: { index: false } };

export default async function ReporterSubmit({ params }: PageProps<"/[lang]/reporter/submit">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const ta = lang === "ta";
  const [d, config] = await Promise.all([apiGet<ReporterDashboard>("/reporter/dashboard"), apiGet<ReportConfig>("/public/report-config")]);
  return (
    <div className="space-y-4">
      <h1 className="headline text-3xl">{ta ? "செய்தி அனுப்பு" : "Submit news"}</h1>
      {!d.standing.ok ? (
        <p className="rounded border border-warn bg-paper p-3">
          {d.standing.message}{" "}
          <Link href={`/${lang}/reporter`} className="text-brand underline">
            {ta ? "முகப்பு" : "Dashboard"}
          </Link>
        </p>
      ) : (
        <>
          <p className="text-sm text-ink2">
            {ta
              ? "ஒவ்வொரு செய்தியும் ஆசிரியர் குழுவால் சரிபார்க்கப்பட்ட பின்னரே வெளியிடப்படும். உங்கள் செய்தியாளர் எண் தானாக இணைக்கப்படும்."
              : "Every story is verified by the editors before publication. Your reporter ID is attached automatically."}
          </p>
          <NewsReportForm lang={lang} config={config} mode="reporter" />
        </>
      )}
    </div>
  );
}
