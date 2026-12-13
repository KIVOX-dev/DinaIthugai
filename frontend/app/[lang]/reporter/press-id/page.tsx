import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet } from "@/lib/api";
import { formatDate } from "@/lib/i18n/dictionary";
import { CARD_STATUS_LABEL, type MyPressId } from "@/lib/platform-types";
import { PressIdActions } from "@/components/account/PressIdActions";

export const metadata: Metadata = { title: "பத்திரிகை அடையாள அட்டை · Press ID", robots: { index: false } };

export default async function PressIdPage({ params }: PageProps<"/[lang]/reporter/press-id">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const ta = lang === "ta";
  const { pressId: p } = await apiGet<{ pressId: MyPressId }>("/reporter/press-id");
  if (!p) {
    return (
      <div className="space-y-3">
        <h1 className="headline text-3xl">{ta ? "பத்திரிகை அடையாள அட்டை" : "Press ID"}</h1>
        <p className="text-ink2">{ta ? "உங்கள் விண்ணப்பம் ஒப்புதல் பெற்ற பின் அட்டை இங்கு தோன்றும்." : "Your card appears here once your application is approved."}</p>
        <Link href={`/${lang}/reporter`}>{ta ? "முகப்புக்குத் திரும்ப" : "Back to dashboard"}</Link>
      </div>
    );
  }
  const s = CARD_STATUS_LABEL[p.status];
  const downloadable = p.status !== "REVOKED";
  return (
    <div className="space-y-4">
      <h1 className="headline text-3xl">{ta ? "என் பத்திரிகை அடையாள அட்டை" : "My press ID"}</h1>
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-xl font-bold text-brand">{p.number}</span>
        <span className={`rounded px-2 py-0.5 text-sm font-bold ${s.tone}`}>{s[lang]}</span>
        <span className="text-sm text-ink2">
          {ta ? "வழங்கியது" : "Issued"} {formatDate(p.issuedAt, lang)} · {ta ? "காலாவதி" : "Expires"} {formatDate(p.expiresAt, lang)}
        </span>
      </div>
      {downloadable && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/api/reporter/press-id/card.png?inline=1" alt={ta ? "பத்திரிகை அடையாள அட்டை" : "Press ID card"} className="w-full max-w-xl rounded-xl border border-rule shadow-sm" />
      )}
      <div className="flex flex-wrap gap-2">
        {downloadable && (
          <>
            <a href="/api/reporter/press-id/card.pdf" className="rounded bg-brand px-4 py-2 font-bold text-brand-ink no-underline">
              {ta ? "PDF பதிவிறக்கு" : "Download PDF"}
            </a>
            <a href="/api/reporter/press-id/card.png" className="rounded border border-brand px-4 py-2 font-bold text-brand no-underline">
              {ta ? "படமாகப் பதிவிறக்கு" : "Download image"}
            </a>
          </>
        )}
        <a href={p.verifyUrl} target="_blank" rel="noopener" className="rounded border border-rule px-4 py-2 no-underline">
          {ta ? "சரிபார்ப்புப் பக்கம்" : "Verification page"}
        </a>
      </div>
      <p className="text-xs text-ink3">
        {ta
          ? "இது தின இதிகை நிறுவனம் வழங்கும் பத்திரிகை அடையாளச் சான்று; அரசு அங்கீகாரம் அல்லது காவல்துறை அனுமதி அல்ல."
          : "This is an organisational press credential issued by DINAIDHIGAI, not government accreditation or police authorisation."}
      </p>
      <PressIdActions lang={lang} status={p.status} renewalRequested={p.renewalRequested} lostReported={p.lostReported} />
    </div>
  );
}
