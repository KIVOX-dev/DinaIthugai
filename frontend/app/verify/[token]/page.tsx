import { BACKEND_URL } from "@/lib/api";
import { CARD_STATUS_LABEL, type VerifyResult } from "@/lib/platform-types";

export const dynamic = "force-dynamic"; // the status is always read live from the database

const d = (iso?: string) => (iso ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "—");

async function check(token: string): Promise<VerifyResult | null> {
  try {
    const res = await fetch(`${BACKEND_URL}/api/public/verify/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as VerifyResult;
  } catch {
    return null;
  }
}

export default async function VerifyPage({ params }: PageProps<"/verify/[token]">) {
  const { token } = await params;
  const r = await check(token);
  if (!r) {
    return (
      <main className="mx-auto max-w-md px-4 py-16 text-center">
        <h1 className="headline text-2xl">சரிபார்ப்பு சேவை தற்போது கிடைக்கவில்லை</h1>
        <p className="mt-2 text-ink2">Verification is temporarily unavailable. Please try again in a moment.</p>
      </main>
    );
  }
  const s = CARD_STATUS_LABEL[r.status];
  const ok = r.status === "VERIFIED_ACTIVE";
  return (
    <main className="mx-auto max-w-md px-4 py-8">
      <header className="mb-4 flex items-center justify-between gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="தின இதிகை" className="logo-img h-12 w-auto" />
        <span className="text-right text-xs font-bold uppercase tracking-widest text-ink3">
          Press ID
          <br />
          verification
        </span>
      </header>

      <div role="status" aria-live="polite" className={`rounded-t-lg px-4 py-4 text-center ${s.tone}`}>
        <p className="headline text-2xl">{r.statusText.ta}</p>
        <p className="text-lg font-bold tracking-wide">{r.statusText.en}</p>
      </div>

      <section className="rounded-b-lg border border-t-0 border-rule bg-paper p-4">
        {r.reporter ? (
          <>
            <div className="flex gap-4">
              {r.reporter.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.reporter.photo} alt={r.reporter.name} className="h-36 w-28 flex-none rounded border border-rule object-cover" />
              ) : (
                <div className="h-36 w-28 flex-none rounded border border-dashed border-rule" />
              )}
              <div className="min-w-0">
                <h1 className="headline text-2xl leading-tight">{r.reporter.name}</h1>
                {r.reporter.designation && <p className="text-ink2">{r.reporter.designation}</p>}
                {r.reporter.region && <p className="text-sm text-ink2">பகுதி / Region: {r.reporter.region}</p>}
                <p className="mt-2 font-mono text-lg font-bold text-brand">{r.reporter.number}</p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
              <div className="rounded bg-paper2 p-2">
                <dt className="text-xs text-ink3">வழங்கிய நாள் · Issued</dt>
                <dd className="font-bold">{d(r.reporter.issuedAt)}</dd>
              </div>
              <div className="rounded bg-paper2 p-2">
                <dt className="text-xs text-ink3">காலாவதி · Expires</dt>
                <dd className={`font-bold ${r.status === "EXPIRED" ? "text-accent" : ""}`}>{d(r.reporter.expiresAt)}</dd>
              </div>
            </dl>
            {!ok && (
              <p className="mt-3 rounded border border-accent p-2 text-sm font-bold text-accent">
                இந்த அடையாள அட்டை தற்போது செல்லுபடியாகாது. This card is not currently valid. Do not accept it as a DINAIDHIGAI press credential.
              </p>
            )}
          </>
        ) : (
          <p className="text-center text-ink2">
            இந்த QR குறியீடு எங்கள் பதிவுகளில் இல்லை. This QR code does not match any press ID issued by {r.organisation.name}. The card may be forged.
          </p>
        )}

        <div className="mt-5 border-t border-rule pt-3 text-sm">
          <p className="font-bold">{r.organisation.name}</p>
          {(r.organisation.signatory.image || r.organisation.signatory.name) && (
            <div className="mt-2 flex items-center gap-3">
              {r.organisation.signatory.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.organisation.signatory.image} alt="Authorised signature" className="h-10 w-auto" />
              )}
              <p className="text-xs text-ink2">
                {r.organisation.signatory.name}
                {r.organisation.signatory.title && <span className="block">{r.organisation.signatory.title}</span>}
              </p>
            </div>
          )}
          {(r.organisation.website || r.organisation.phone || r.organisation.address) && (
            <p className="mt-2 text-xs text-ink3">{[r.organisation.website, r.organisation.phone, r.organisation.address].filter(Boolean).join(" · ")}</p>
          )}
          <p className="mt-3 text-xs text-ink2">{r.organisation.disclaimer}</p>
          <p className="mt-2 text-xs text-ink3">Checked live at {new Date(r.checkedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST</p>
        </div>
      </section>
    </main>
  );
}
