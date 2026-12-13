import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet } from "@/lib/api";
import type { ReportConfig } from "@/lib/platform-types";
import { NewsReportForm } from "@/components/forms/NewsReportForm";
import { FormAlert } from "@/components/forms/Field";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "செய்தி / புகார் அனுப்புங்கள் · Report news" };

export default async function Report({ params }: PageProps<"/[lang]/report">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const config = await apiGet<ReportConfig>("/public/report-config");
  const ta = lang === "ta";
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="headline text-3xl">{ta ? "செய்தி அல்லது புகார் அனுப்புங்கள்" : "Report news or a local issue"}</h1>
      <p className="mb-2 mt-1 text-ink2">
        {ta
          ? "விபத்துகள், சாலை சேதம், குழிகள், சமூக மற்றும் குடிமைப் பிரச்சினைகள், சுற்றுச்சூழல், உள்ளூர் நிகழ்வுகள், பொதுநலத் தகவல்கள். எங்கள் ஆசிரியர் குழு சரிபார்த்த பின்னரே வெளியிடப்படும்."
          : "Accidents, road damage, potholes, social and civic issues, environmental problems, local incidents, community events and public-interest information. Our editors verify every report before anything is published."}
      </p>
      <p className="mb-5 text-sm">
        <Link href={`/${lang}/report/status`} className="text-brand underline">
          {ta ? "முன்பு அனுப்பியதன் நிலையை அறிய" : "Check the status of an earlier report"}
        </Link>
      </p>
      {config.enabled ? <NewsReportForm lang={lang} config={config} mode="public" /> : <FormAlert>{ta ? "பொது சமர்ப்பிப்புகள் தற்போது நிறுத்தப்பட்டுள்ளன." : "Public submissions are currently closed."}</FormAlert>}
    </div>
  );
}
