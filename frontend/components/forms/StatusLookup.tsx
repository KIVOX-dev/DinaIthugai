"use client";
import Link from "next/link";
import { useState } from "react";
import type { Locale } from "@/lib/shared/i18n";
import { api } from "@/lib/client-api";
import { FormAlert, TextArea, TextField, buttonPrimary } from "@/components/forms/Field";

type Result = { reference: string; status: { key: string; en: string; ta: string }; title: string; submittedAt?: string; message?: string; canAddInfo: boolean; publishedUrl?: string };

export function StatusLookup({ lang, initialRef }: { lang: Locale; initialRef: string }) {
  const ta = lang === "ta";
  const [reference, setReference] = useState(initialRef);
  const [code, setCode] = useState("");
  const [r, setR] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState("");
  const [sent, setSent] = useState(false);

  async function lookup(e?: React.FormEvent) {
    e?.preventDefault();
    setErr(null);
    const res = await api<Result>("/public/submissions/status", { body: { reference, code } });
    if (!res.ok) {
      setR(null);
      return setErr(res.status === 404 ? (ta ? "குறிப்பு எண்ணும் குறியீடும் பொருந்தவில்லை." : "No submission matches that reference and code.") : res.error);
    }
    setR(res.data);
  }
  async function addInfo() {
    const res = await api("/public/submissions/info", { body: { reference, code, info } });
    if (!res.ok) return setErr(res.error);
    setSent(true);
    setInfo("");
    await lookup();
  }

  return (
    <div className="mt-4 space-y-5">
      <form onSubmit={lookup} className="space-y-3 rounded border border-rule bg-paper p-4">
        <TextField id="ref" lang={lang} label={ta ? "குறிப்பு எண்" : "Reference number"} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="PUB-2026-00001" required />
        <TextField id="code" lang={lang} label={ta ? "ரகசியக் குறியீடு" : "Private code"} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
        <button className={buttonPrimary}>{ta ? "நிலையைப் பார்" : "Check status"}</button>
      </form>
      {err && <FormAlert>{err}</FormAlert>}
      {r && (
        <section className="space-y-2 rounded border border-rule bg-paper p-4" aria-live="polite">
          <p className="text-sm text-ink3">{r.reference}</p>
          <p className="headline text-xl">{r.title}</p>
          <p className="text-lg font-bold text-brand">{ta ? r.status.ta : r.status.en}</p>
          {r.message && <p className="rounded bg-paper2 p-3">{r.message}</p>}
          {r.publishedUrl && (
            <Link href={r.publishedUrl} className="text-brand underline">
              {ta ? "வெளியான செய்தியைப் படிக்க" : "Read the published story"}
            </Link>
          )}
          {r.canAddInfo && (
            <div className="space-y-2 pt-2">
              <TextArea id="info" lang={lang} label={ta ? "கூடுதல் தகவல்" : "Additional information"} rows={4} value={info} onChange={(e) => setInfo(e.target.value)} />
              <button type="button" className={buttonPrimary} onClick={addInfo} disabled={info.trim().length < 10}>
                {ta ? "அனுப்பு" : "Send"}
              </button>
            </div>
          )}
          {sent && <FormAlert kind="ok">{ta ? "நன்றி, தகவல் அனுப்பப்பட்டது." : "Thank you, your information was sent."}</FormAlert>}
        </section>
      )}
    </div>
  );
}
