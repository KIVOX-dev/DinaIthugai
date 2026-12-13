"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/lib/shared/i18n";
import { api } from "@/lib/client-api";
import type { PublicCardStatus } from "@/lib/platform-types";
import { FormAlert } from "@/components/forms/Field";

export function PressIdActions({ lang, status, renewalRequested, lostReported }: { lang: Locale; status: PublicCardStatus; renewalRequested: boolean; lostReported: boolean }) {
  const ta = lang === "ta";
  const router = useRouter();
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [note, setNote] = useState("");
  async function post(path: string, body: unknown, ok: string) {
    const r = await api(`/reporter/press-id/${path}`, { body });
    setMsg(r.ok ? { kind: "ok", text: ok } : { kind: "error", text: r.error });
    router.refresh();
  }
  return (
    <section id="renewal" className="space-y-3 rounded border border-rule bg-paper p-4">
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}
      <h2 className="headline text-xl">{ta ? "புதுப்பித்தல் & இழப்பு" : "Renewal & replacement"}</h2>
      {renewalRequested ? (
        <p className="text-sm text-ok">{ta ? "புதுப்பிக்கக் கோரப்பட்டுள்ளது." : "Renewal requested."}</p>
      ) : (
        status === "VERIFIED_ACTIVE" && (
          <button className="rounded border border-brand px-4 py-2 font-bold text-brand" onClick={() => post("renewal", {}, ta ? "புதுப்பித்தல் கோரிக்கை அனுப்பப்பட்டது" : "Renewal requested")}>
            {ta ? "அட்டையைப் புதுப்பிக்கக் கோரு" : "Request renewal"}
          </button>
        )
      )}
      {lostReported ? (
        <p className="text-sm text-warn">{ta ? "இழப்பு தெரிவிக்கப்பட்டது. புதிய அட்டை வழங்கப்படும் வரை பழைய அட்டை செல்லாது." : "Reported lost. The old card is invalid until a replacement is issued."}</p>
      ) : (
        status === "VERIFIED_ACTIVE" && (
          <div className="space-y-2">
            <p className="text-sm text-ink2">{ta ? "அட்டை தொலைந்தாலோ தவறாகப் பயன்படுத்தப்பட்டாலோ உடனே தெரிவிக்கவும். அட்டை உடனே இடைநிறுத்தப்படும்." : "If your card is lost or misused, report it now. It is suspended immediately."}</p>
            <input className="w-full rounded border border-rule bg-paper px-3 py-2" value={note} onChange={(e) => setNote(e.target.value)} placeholder={ta ? "என்ன நடந்தது (விருப்பம்)" : "What happened (optional)"} />
            <button
              className="rounded border border-accent px-4 py-2 font-bold text-accent"
              onClick={() => window.confirm(ta ? "அட்டை உடனே இடைநிறுத்தப்படும். தொடரவா?" : "Your card will be suspended immediately. Continue?") && post("lost", { note }, ta ? "தெரிவிக்கப்பட்டது" : "Reported")}
            >
              {ta ? "தொலைந்தது / பாதிக்கப்பட்டது எனத் தெரிவி" : "Report lost or compromised"}
            </button>
          </div>
        )
      )}
    </section>
  );
}
