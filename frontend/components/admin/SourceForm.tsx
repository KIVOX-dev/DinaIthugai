"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import type { NewsSourceDTO } from "@/lib/platform-types";
import { FormAlert } from "@/components/forms/Field";

const field = "mt-1 block w-full rounded border border-rule bg-paper px-2 py-1.5 text-sm";
const empty: Omit<NewsSourceDTO, "id" | "running"> = {
  key: "",
  name: "",
  publisher: "",
  kind: "rss",
  endpoint: "",
  host: "",
  sections: [],
  defaultCategory: "",
  enabled: false,
  frequencyMinutes: 360,
  perRun: 6,
  licence: { status: "unconfirmed", reference: "", note: "" },
  attribution: "",
};

export function SourceForm({ source, sections }: { source: NewsSourceDTO | null; sections: { key: string; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState(source ?? { ...empty, id: "", running: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<NewsSourceDTO>) => setF((x) => ({ ...x, ...patch }));

  async function save() {
    setBusy(true);
    setMsg(null);
    const body = { ...f, host: f.host || undefined, defaultCategory: f.defaultCategory || undefined, attribution: f.attribution || undefined };
    const r = source ? await api<{ source: NewsSourceDTO }>(`/admin/sources/${source.id}`, { method: "PUT", body }) : await api<{ source: NewsSourceDTO }>("/admin/sources", { body });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors ?? {});
      return setMsg({ kind: "error", text: r.error });
    }
    setErrors({});
    setMsg({ kind: "ok", text: "Saved" });
    if (!source) router.push(`/admin/sources/${r.data.source.id}`);
    else router.refresh();
  }
  async function run() {
    const r = await api(`/admin/sources/${source!.id}/run`, { body: {} });
    setMsg(r.ok ? { kind: "ok", text: "Fetch started. Stories will appear in External news verification; refresh in a minute." } : { kind: "error", text: r.error });
  }
  async function remove() {
    if (!window.confirm("Delete this source? Only possible when none of its articles remain.")) return;
    const r = await api(`/admin/sources/${source!.id}`, { method: "DELETE" });
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    router.push("/admin/sources");
  }

  const err = (k: string) => errors[k] && <span className="text-xs text-accent">{errors[k] === "v.licence_required" ? "Record the licence first" : "Check this field"}</span>;

  return (
    <div className="space-y-4 rounded border border-rule bg-paper p-4">
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm font-bold">
          Key (short id) {err("key")}
          <input className={field} value={f.key} disabled={!!source} onChange={(e) => set({ key: e.target.value })} placeholder="e.g. dinamani-rss" />
        </label>
        <label className="text-sm font-bold">
          Source name {err("name")}
          <input className={field} value={f.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="text-sm font-bold">
          Newspaper / publisher {err("publisher")}
          <input className={field} value={f.publisher} onChange={(e) => set({ publisher: e.target.value })} />
        </label>
        <label className="text-sm font-bold">
          Connection type
          <select className={field} value={f.kind} onChange={(e) => set({ kind: e.target.value as NewsSourceDTO["kind"] })}>
            <option value="rss">RSS feed (licensed)</option>
            <option value="dinamalar_html">Dinamalar licensed sections</option>
          </select>
        </label>
        <label className="text-sm font-bold md:col-span-2">
          {f.kind === "rss" ? "Feed URL" : "Site address"} {err("endpoint")}
          <input className={field} value={f.endpoint} onChange={(e) => set({ endpoint: e.target.value })} placeholder="https://" />
        </label>
        {f.kind === "rss" && (
          <>
            <label className="text-sm font-bold">
              Article host (only links on this host are fetched)
              <input className={field} value={f.host} onChange={(e) => set({ host: e.target.value })} placeholder="www.example.com" />
            </label>
            <label className="text-sm font-bold">
              Default category slug (optional)
              <input className={field} value={f.defaultCategory} onChange={(e) => set({ defaultCategory: e.target.value })} />
            </label>
          </>
        )}
        {f.kind === "dinamalar_html" && (
          <fieldset className="md:col-span-2">
            <legend className="text-sm font-bold">Licensed sections (only these are fetched)</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {sections.map((s) => (
                <label key={s.key} className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={f.sections.includes(s.key)} onChange={(e) => set({ sections: e.target.checked ? [...f.sections, s.key] : f.sections.filter((x) => x !== s.key) })} />
                  {s.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="text-sm font-bold">
          Fetch every (minutes)
          <input type="number" min={30} max={10080} className={field} value={f.frequencyMinutes} onChange={(e) => set({ frequencyMinutes: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-bold">
          Stories per run{f.kind === "dinamalar_html" ? " (per section)" : ""}
          <input type="number" min={1} max={30} className={field} value={f.perRun} onChange={(e) => set({ perRun: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-bold md:col-span-2">
          Attribution shown with published stories
          <input className={field} value={f.attribution} onChange={(e) => set({ attribution: e.target.value })} placeholder="செய்தி ஆதாரம்: …" />
        </label>
      </div>

      <fieldset className="rounded border border-rule p-3">
        <legend className="px-1 text-sm font-bold">Licence / permission</legend>
        <p className="text-xs text-ink2">Only use RSS feeds, APIs or sections the publisher has authorised. A source cannot be enabled until its licence is recorded.</p>
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          <label className="text-sm font-bold">
            Status {err("licence.status")}
            <select className={field} value={f.licence.status} onChange={(e) => set({ licence: { ...f.licence, status: e.target.value as "confirmed" | "unconfirmed" } })}>
              <option value="unconfirmed">Not confirmed</option>
              <option value="confirmed">Confirmed: we hold the publisher&apos;s permission</option>
            </select>
          </label>
          <label className="text-sm font-bold">
            Agreement reference
            <input className={field} value={f.licence.reference} onChange={(e) => set({ licence: { ...f.licence, reference: e.target.value } })} />
          </label>
          <label className="text-sm font-bold md:col-span-2">
            Notes (scope, conditions)
            <textarea className={field} rows={2} value={f.licence.note} onChange={(e) => set({ licence: { ...f.licence, note: e.target.value } })} />
          </label>
        </div>
      </fieldset>

      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Enabled (fetched on schedule; stories always go to verification, never straight to the site)
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="rounded bg-brand px-4 py-2 font-bold text-brand-ink disabled:opacity-50" disabled={busy} onClick={save}>
          {source ? "Save source" : "Add source"}
        </button>
        {source && (
          <>
            <button className="rounded border border-brand px-4 py-2 font-bold text-brand disabled:opacity-50" disabled={source.licence.status !== "confirmed" || source.running} onClick={run}>
              Fetch now
            </button>
            <button className="rounded border border-accent px-4 py-2 font-bold text-accent" onClick={remove}>
              Delete
            </button>
          </>
        )}
      </div>
    </div>
  );
}
