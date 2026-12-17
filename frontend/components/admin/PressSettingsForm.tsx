"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import { FormAlert } from "@/components/forms/Field";

export type PlatformSettings = {
  pressCard: { orgName: string; orgAddress: string; orgPhone: string; orgWebsite: string; numberFormat: string; validityMonths: number; signatoryName: string; signatoryTitle: string; disclaimer: string; signatoryUrl?: string; cardFrontUrl?: string; cardBackUrl?: string };
  publicSubmissions: { enabled: boolean; allowAnonymous: boolean; requireContact: boolean; maxFiles: number };
};
const field = "mt-1 block w-full rounded border border-rule bg-paper px-2 py-1.5 text-sm";

export function PressSettingsForm({ initial, canSign }: { initial: PlatformSettings; canSign: boolean }) {
  const router = useRouter();
  const [pc, setPc] = useState(initial.pressCard);
  const [ps, setPs] = useState(initial.publicSubmissions);
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function save() {
    setMsg(null);
    const pressCard: Partial<typeof pc> = { ...pc };
    delete pressCard.signatoryUrl;
    delete pressCard.cardFrontUrl;
    delete pressCard.cardBackUrl;
    const r = await api("/admin/platform-settings", { method: "PUT", body: { pressCard, publicSubmissions: ps } });
    setMsg(r.ok ? { kind: "ok", text: "Settings saved" } : { kind: "error", text: r.error });
    router.refresh();
  }
  async function uploadSignatory(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const r = await api<{ signatoryUrl: string }>("/admin/platform-settings/signatory", { form: fd });
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setPc({ ...pc, signatoryUrl: r.data.signatoryUrl });
    setMsg({ kind: "ok", text: "Signatory image updated" });
  }
  async function uploadArtwork(side: "front" | "back", f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const r = await api<{ url: string }>(`/admin/platform-settings/card-artwork/${side}`, { form: fd });
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setPc((x) => ({ ...x, [side === "front" ? "cardFrontUrl" : "cardBackUrl"]: r.data.url }));
    setMsg({ kind: "ok", text: `Card ${side} artwork saved` });
  }
  const text = (k: keyof PlatformSettings["pressCard"], label: string, hint?: string) => (
    <label className="text-sm font-bold">
      {label}
      <input className={field} value={String(pc[k] ?? "")} onChange={(e) => setPc({ ...pc, [k]: k === "validityMonths" ? Number(e.target.value) : e.target.value })} />
      {hint && <span className="text-xs font-normal text-ink3">{hint}</span>}
    </label>
  );

  return (
    <div className="space-y-5">
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}
      <section className="space-y-3 rounded border border-rule bg-paper p-4">
        <h2 className="headline text-xl">Digital press ID card</h2>
        <div className="rounded border border-rule p-3">
          <p className="text-sm font-bold">Our ID card design</p>
          <p className="text-xs text-ink2">Upload the front and back of the newspaper&apos;s card. Photo, ID number, name, personal details, QR code and validity year are filled in on top of it. The files are stored privately.</p>
          <div className="mt-2 flex flex-wrap gap-6">
            {(["front", "back"] as const).map((side) => {
              const url = side === "front" ? pc.cardFrontUrl : pc.cardBackUrl;
              return (
                <div key={side} className="text-sm">
                  <p className="font-bold capitalize">{side}</p>
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={url} alt={`ID card ${side}`} className="h-40 w-auto rounded border border-rule" />
                  ) : (
                    <p className="text-warn">Not uploaded</p>
                  )}
                  {canSign && <input type="file" accept="image/png,image/jpeg,image/webp" className="mt-1 block text-xs" onChange={(e) => e.target.files?.[0] && uploadArtwork(side, e.target.files[0])} />}
                </div>
              );
            })}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {text("orgName", "Organisation name")}
          {text("orgWebsite", "Website")}
          {text("orgPhone", "Phone")}
          {text("orgAddress", "Address")}
          {text("numberFormat", "Press ID number format", "{YYYY} = year, {SEQ4} = 4-digit sequence. Example: DI{SEQ4} → DI0001, or DINA-{YYYY}-{SEQ4} → DINA-2026-0001")}
          {text("validityMonths", "Validity (months)")}
          {text("signatoryName", "Authorised signatory name")}
          {text("signatoryTitle", "Signatory title")}
        </div>
        <label className="block text-sm font-bold">
          Disclaimer printed on the card and verification page
          <textarea className={field} rows={2} value={pc.disclaimer} onChange={(e) => setPc({ ...pc, disclaimer: e.target.value })} />
        </label>
        <div className="flex items-center gap-4">
          {pc.signatoryUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pc.signatoryUrl} alt="Authorised signature" className="h-16 rounded border border-rule bg-white p-1" />
          ) : (
            <span className="text-sm text-warn">No signatory image yet.</span>
          )}
          {canSign ? (
            <label className="text-sm text-brand underline">
              Upload signature (PNG with transparent background works best)
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && uploadSignatory(e.target.files[0])} />
            </label>
          ) : (
            <span className="text-xs text-ink3">Only an administrator can change the signatory.</span>
          )}
        </div>
      </section>

      <section className="space-y-3 rounded border border-rule bg-paper p-4">
        <h2 className="headline text-xl">Public news & incident reports</h2>
        {(
          [
            ["enabled", "Accept public reports"],
            ["allowAnonymous", "Allow anonymous reports"],
            ["requireContact", "Always require a phone or email (even when anonymous to the public)"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={ps[k]} onChange={(e) => setPs({ ...ps, [k]: e.target.checked })} /> {label}
          </label>
        ))}
        <label className="block w-48 text-sm font-bold">
          Max files per report
          <input type="number" min={0} max={10} className={field} value={ps.maxFiles} onChange={(e) => setPs({ ...ps, maxFiles: Number(e.target.value) })} />
        </label>
      </section>
      <button className="rounded bg-brand px-5 py-2 font-bold text-brand-ink" onClick={save}>
        Save settings
      </button>
    </div>
  );
}
