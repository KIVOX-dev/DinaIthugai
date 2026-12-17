import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/lib/shared/i18n";
import { requireUserPage } from "@/lib/api";

export const dynamic = "force-dynamic";

/** Reporter workspace: verified reporters file stories here; everyone else can apply. Never part of /admin. */
export default async function ReporterLayout({ children, params }: LayoutProps<"/[lang]/reporter">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();
  const user = await requireUserPage(lang, `/${lang}/reporter`);
  const ta = lang === "ta";
  const isReporter = user.role === "reporter";
  const nav: [string, string][] = [
    ["", ta ? "முகப்பு" : "Dashboard"],
    ["/apply", ta ? "என் சுயவிவரம்" : "My profile"],
    ...(isReporter
      ? ([
          ["/press-id", ta ? "என் பத்திரிகை அடையாள அட்டை" : "My press ID"],
          ["/submit", ta ? "செய்தி அனுப்பு" : "Submit news"],
          ["/articles?status=published", ta ? "என் செய்திகள்" : "My articles"],
          ["/articles", ta ? "சமர்ப்பிப்பு வரலாறு" : "Submission history"],
          ["/press-id#renewal", ta ? "அட்டை புதுப்பித்தல்" : "ID renewal"],
        ] as [string, string][])
      : []),
  ];
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:grid md:grid-cols-[13rem_1fr] md:gap-6">
      <nav aria-label={ta ? "செய்தியாளர்" : "Reporter"} className="no-scrollbar mb-4 flex gap-1 overflow-x-auto md:mb-0 md:flex-col">
        <p className="hidden px-3 pb-2 text-xs font-bold uppercase tracking-widest text-ink3 md:block">{ta ? "செய்தியாளர் பகுதி" : "Reporter desk"}</p>
        {nav.map(([href, label]) => (
          <Link key={href} href={`/${lang}/reporter${href}`} className="whitespace-nowrap rounded px-3 md:whitespace-normal py-2 text-sm font-medium no-underline hover:bg-paper2">
            {label}
          </Link>
        ))}
        <Link href={`/${lang}/account`} className="whitespace-nowrap rounded px-3 md:whitespace-normal py-2 text-sm font-medium no-underline hover:bg-paper2">
          {ta ? "கணக்கு அமைப்புகள்" : "Account settings"}
        </Link>
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
