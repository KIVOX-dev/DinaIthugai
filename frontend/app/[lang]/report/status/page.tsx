import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { StatusLookup } from "@/components/forms/StatusLookup";

export const metadata: Metadata = { title: "சமர்ப்பிப்பு நிலை · Submission status", robots: { index: false } };

export default async function ReportStatus({ params, searchParams }: PageProps<"/[lang]/report/status">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const sp = (await searchParams) as { ref?: string };
  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <h1 className="headline text-3xl">{lang === "ta" ? "சமர்ப்பிப்பு நிலை" : "Submission status"}</h1>
      <StatusLookup lang={lang} initialRef={sp.ref ?? ""} />
    </div>
  );
}
