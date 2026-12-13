import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { apiGet, getCurrentUser } from "@/lib/api";
import type { ReporterApplication } from "@/lib/platform-types";
import { ReporterApplicationForm } from "@/components/account/ReporterApplicationForm";

export const metadata: Metadata = { title: "செய்தியாளர் விண்ணப்பம் · Reporter application", robots: { index: false } };

export default async function Apply({ params }: PageProps<"/[lang]/reporter/apply">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const [{ application }, user] = await Promise.all([apiGet<{ application: ReporterApplication | null }>("/reporter/application"), getCurrentUser()]);
  return (
    <div className="space-y-4">
      <h1 className="headline text-3xl">{lang === "ta" ? "செய்தியாளர் சுயவிவரம் / விண்ணப்பம்" : "Reporter profile & application"}</h1>
      <p className="text-sm text-ink2">
        {lang === "ta"
          ? "தேவையான தகவல்களை மட்டுமே கேட்கிறோம். அடையாள ஆவணங்கள் ஒருபோதும் பொதுவில் காட்டப்படாது."
          : "We only ask for what is needed. Identity documents are never made public."}
      </p>
      <ReporterApplicationForm lang={lang} initial={application} defaults={{ name: user?.name ?? "", email: user?.email ?? "" }} />
    </div>
  );
}
