"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, uploadFile } from "@/lib/client-api";
import { fmt } from "@/lib/admin-format";
import { CHECK_LABELS, SOURCE_LABELS, type ArticleSource } from "@/lib/shared/article-states";
import type { ModerationDetail } from "@/lib/platform-types";
import type { EditArticle, MediaItem } from "@/lib/types";
import { FormAlert } from "@/components/forms/Field";

const RIGHTS: { value: string; label: string }[] = [
  { value: "admin", label: "Admin-uploaded (our own photograph)" },
  { value: "reporter", label: "Reporter-uploaded" },
  { value: "public", label: "Sent in by the public contributor" },
  { value: "stock", label: "Licensed stock photograph" },
  { value: "publisher", label: "Original publisher's photograph (licence needed)" },
  { value: "other", label: "Other authorised photograph" },
];
const field = "w-full rounded border border-rule bg-paper px-2 py-1.5 text-sm";
const btn = "rounded border border-rule px-3 py-1.5 text-sm font-bold hover:bg-paper2 disabled:opacity-50";
const primary = "rounded bg-brand px-3 py-1.5 text-sm font-bold text-brand-ink disabled:opacity-50";
const plainText = (html: string) => html.replace(/<\/p>/g, "\n\n").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

function Section({ title, children, tone }: { title: string; children: React.ReactNode; tone?: string }) {
  return (
    <section className={`rounded border bg-paper p-4 ${tone ?? "border-rule"}`}>
      <h2 className="headline mb-2 text-lg">{title}</h2>
      {children}
    </section>
  );
}

export function ModerationPanel({ article, detail, canMedia }: { article: EditArticle; detail: ModerationDetail; canMedia: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);

  async function call(key: string, path: string, body?: unknown, method?: string, ok = "Saved") {
    setBusy(key);
    setMsg(null);
    const r = await api(`/admin/moderation/${detail.id}${path}`, { body: body ?? {}, method });
    setBusy(null);
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setMsg({ kind: "ok", text: ok });
    router.refresh();
  }

  const ext = detail.external;
  const src = SOURCE_LABELS[detail.source as ArticleSource]?.en ?? detail.source;
  const locked = ["published", "scheduled"].includes(detail.status);

  return (
    <div className="space-y-4">
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}

      {/* ---------------- origin ---------------- */}
      <Section title={`Source: ${src}`}>
        {ext && (
          <dl className="grid grid-cols-[8rem_1fr] gap-x-2 gap-y-1 text-sm">
            <dt className="text-ink3">Newspaper</dt>
            <dd>{ext.publisher}</dd>
            <dt className="text-ink3">Original headline</dt>
            <dd className="font-medium">{ext.originalTitle}</dd>
            <dt className="text-ink3">Original URL</dt>
            <dd className="break-all">
              <a href={ext.originalUrl} target="_blank" rel="noopener noreferrer nofollow" className="text-brand underline">
                {ext.originalUrl}
              </a>
            </dd>
            <dt className="text-ink3">Published</dt>
            <dd>{fmt(ext.originalPublishedAt)}</dd>
            {ext.originalCategory && (
              <>
                <dt className="text-ink3">Category</dt>
                <dd>{ext.originalCategory}</dd>
              </>
            )}
          </dl>
        )}
        {detail.source === "reporter" && detail.submitter && (
          <div className="space-y-1 text-sm">
            <p>
              <strong>{detail.submitter.name}</strong> · {detail.submitter.email} {detail.submitter.phone && `· ${detail.submitter.phone}`}
            </p>
            {detail.reporterStanding && (
              <p className={detail.reporterStanding.ok ? "text-ok" : "font-bold text-accent"}>
                {detail.reporterStanding.ok ? `Active reporter · press ID ${detail.reporterStanding.number ?? ""}` : detail.reporterStanding.message}
              </p>
            )}
            <p className="text-xs text-ink3">An active press ID does not verify the story: check the facts and evidence separately.</p>
          </div>
        )}
        {detail.source === "community" && (
          <div className="space-y-1 text-sm">
            {detail.reference && <p className="font-bold">{detail.reference}</p>}
            <p className="text-xs uppercase tracking-wide text-ink3">Citizen-submitted content</p>
            {detail.contributor?.anonymous ? (
              <p>Anonymous contributor</p>
            ) : detail.contributor?.name ? (
              <p>
                {detail.contributor.name} {detail.contributor.phone && `· ${detail.contributor.phone}`} {detail.contributor.email && `· ${detail.contributor.email}`}
              </p>
            ) : detail.submitter ? (
              <p>
                {detail.submitter.name} · {detail.submitter.email}
              </p>
            ) : null}
          </div>
        )}
        {(detail.incident || detail.location) && (
          <p className="mt-2 text-sm text-ink2">
            {detail.location && <>Location: {detail.location}. </>}
            {detail.incident && <>Incident: {new Date(detail.incident.date).toLocaleDateString("en-IN")} {detail.incident.time ?? ""}</>}
          </p>
        )}
        {detail.attachments.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-bold uppercase text-ink3">Photos, videos & documents sent in (private evidence)</p>
            <ul className="mt-1 space-y-1 text-sm">
              {detail.attachments.map((f) => (
                <li key={f.id}>
                  <a href={f.url} className="text-brand underline" target={f.kind === "image" ? "_blank" : undefined} rel="noopener">
                    {f.name ?? f.kind}
                  </a>{" "}
                  <span className="text-xs text-ink3">
                    ({f.kind}, {(f.size / 1048576).toFixed(1)} MB)
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      {/* ---------------- AI rewrite (external only) ---------------- */}
      {ext && (
        <Section title="AI rewrite" tone={ext.ai.status === "failed" ? "border-accent" : undefined}>
          <p className="text-sm">
            Status: <strong className={ext.ai.status === "failed" ? "text-accent" : ext.ai.status === "done" || ext.ai.status === "manual" ? "text-ok" : ""}>{ext.ai.status.replace("_", " ")}</strong>
            {ext.ai.provider && (
              <span className="text-ink3">
                {" "}
                · {ext.ai.provider} / {ext.ai.model}
              </span>
            )}
            {ext.ai.cached && <span className="text-ink3"> · reused a cached rewrite</span>}
            <span className="text-ink3"> · attempts: {ext.ai.attempts}</span>
          </p>
          {ext.ai.error && <p className="mt-1 text-sm text-accent">Last error: {ext.ai.error}</p>}
          {ext.ai.status !== "done" && ext.ai.status !== "manual" && (
            <p className="mt-1 text-xs text-ink2">The original text is never published in place of a rewrite. Retry the AI, or rewrite the article yourself in the editor and mark it below.</p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {ext.ai.status !== "done" ? (
              <button className={primary} disabled={!!busy || locked} onClick={() => call("ai", "/rewrite", {}, undefined, "Rewritten by AI")}>
                {busy === "ai" ? "Rewriting…" : "Retry AI rewrite"}
              </button>
            ) : (
              <button
                className={btn}
                disabled={!!busy || locked}
                onClick={() => window.confirm("Replace the current headline and text with a fresh AI rewrite?") && call("ai", "/rewrite", { force: true }, undefined, "Rewritten by AI")}
              >
                Rewrite again
              </button>
            )}
            {ext.ai.status !== "manual" && (
              <button className={btn} disabled={!!busy} onClick={() => call("manual", "/manual-rewrite", {}, undefined, "Marked as manually rewritten")}>
                I rewrote it by hand
              </button>
            )}
            <button className={btn} onClick={() => setCompare((c) => !c)}>
              {compare ? "Hide comparison" : "Compare with original"}
            </button>
          </div>
          {compare && (
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <div className="rounded border border-rule p-2">
                <p className="text-xs font-bold uppercase text-ink3">Original ({ext.publisher})</p>
                <p className="mt-1 font-bold">{ext.originalTitle}</p>
                <div className="mt-1 max-h-96 overflow-y-auto whitespace-pre-line text-sm">{ext.originalText}</div>
              </div>
              <div className="rounded border border-brand p-2">
                <p className="text-xs font-bold uppercase text-ink3">Rewritten (current)</p>
                <p className="mt-1 font-bold">{article.title.ta || article.title.en || "—"}</p>
                <div className="mt-1 max-h-96 overflow-y-auto whitespace-pre-line text-sm">{plainText(article.body.ta || article.body.en) || "—"}</div>
              </div>
            </div>
          )}
        </Section>
      )}

      {/* ---------------- duplicates ---------------- */}
      {ext && ext.duplicates.length > 0 && (
        <Section title="Possible duplicates" tone={ext.duplicateReviewed ? undefined : "border-warn"}>
          <ul className="space-y-1 text-sm">
            {ext.duplicates.map((d) => (
              <li key={d.id}>
                <a href={`/admin/articles/${d.id}`} className="text-brand underline">
                  {d.title}
                </a>{" "}
                <span className="text-xs text-ink3">
                  {Math.round(d.score * 100)}% · {d.reason} · {d.status}
                </span>
              </li>
            ))}
          </ul>
          {ext.duplicateReviewed ? (
            <p className="mt-2 text-sm text-ok">Duplicate check done.</p>
          ) : (
            <button className={`${btn} mt-2`} disabled={!!busy} onClick={() => call("dup", "/duplicates-reviewed", {}, undefined, "Duplicate check recorded")}>
              Not a duplicate: mark as reviewed
            </button>
          )}
        </Section>
      )}

      {/* ---------------- verification checks ---------------- */}
      <Checks detail={detail} busy={busy} onSet={(check, ok, note) => call(`check-${check}`, "/check", { check, ok, note }, undefined, `${CHECK_LABELS[check as keyof typeof CHECK_LABELS]}: ${ok ? "recorded" : "withdrawn"}`)} />

      {/* ---------------- photograph ---------------- */}
      {canMedia && <PhotoPanel article={article} detail={detail} busy={busy} call={call} />}
    </div>
  );
}

function Checks({ detail, busy, onSet }: { detail: ModerationDetail; busy: string | null; onSet: (check: string, ok: boolean, note?: string) => void }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const rows: ("editorial" | "source" | "photoRights" | "publication")[] = ["editorial", "source", "photoRights", "publication"];
  const hint: Record<string, string> = {
    editorial: "Facts, wording, headline accuracy, privacy, editorial quality.",
    source: detail.source === "external" ? "The newspaper source is authorised and the attribution is right." : detail.source === "reporter" ? "Reporter account and press ID in good standing; evidence supports the story." : "Contributor and evidence checked (called back where needed).",
    photoRights: "Set automatically when you confirm the attached photograph's rights, or allow publishing without one.",
    publication: "Recorded by the Approve action in the workflow panel.",
  };
  return (
    <Section title="Verification checks">
      <p className="mb-2 text-xs text-ink2">Each check is separate. Approval needs editorial + source; publication needs all four.</p>
      <ul className="space-y-3">
        {rows.map((k) => {
          const c = detail.checks[k];
          const manual = k === "editorial" || k === "source";
          return (
            <li key={k} className="rounded border border-rule p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold">
                  <span className={`mr-1 inline-block h-2.5 w-2.5 rounded-full ${c.ok ? "bg-ok" : "bg-rule"}`} />
                  {CHECK_LABELS[k]}
                </span>
                {manual &&
                  (c.ok ? (
                    <button className={btn} disabled={!!busy} onClick={() => onSet(k, false, notes[k])}>
                      Withdraw
                    </button>
                  ) : (
                    <button className={primary} disabled={!!busy} onClick={() => onSet(k, true, notes[k])}>
                      Mark verified
                    </button>
                  ))}
              </div>
              <p className="mt-1 text-xs text-ink3">{hint[k]}</p>
              {c.at && (
                <p className="mt-1 text-xs text-ink2">
                  {c.ok ? "Verified" : "Updated"} by {c.by ?? "—"} · {fmt(c.at)} {c.note && `· ${c.note}`}
                </p>
              )}
              {manual && !c.ok && <input className={`${field} mt-2`} placeholder="Verification note (optional)" value={notes[k] ?? ""} onChange={(e) => setNotes({ ...notes, [k]: e.target.value })} />}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

type LibItem = MediaItem & { kind?: string; rights?: { source?: string; confirmed: boolean } };

function PhotoPanel({ article, detail, busy, call }: { article: EditArticle; detail: ModerationDetail; busy: string | null; call: (key: string, path: string, body?: unknown, method?: string, ok?: string) => Promise<void> }) {
  const photo = detail.photo;
  const defaultRights = detail.source === "reporter" ? "reporter" : detail.source === "community" ? "public" : "admin";
  const [mediaId, setMediaId] = useState(photo?.id ?? "");
  const [captionTa, setCaptionTa] = useState(detail.caption.ta);
  const [captionEn, setCaptionEn] = useState(detail.caption.en);
  const [credit, setCredit] = useState(photo?.credit ?? "");
  const [rightsSource, setRightsSource] = useState(photo?.rights.source ?? defaultRights);
  const [rightsNote, setRightsNote] = useState(photo?.rights.note ?? "");
  const [confirm, setConfirm] = useState(false);
  const [library, setLibrary] = useState<LibItem[] | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [crop, setCrop] = useState(false);

  // candidates: photos sent in with the article, then the library on demand
  // photographs sent in with the story (private evidence until an admin attaches one) + images already in the article
  const submitted = [
    ...detail.attachments.filter((f) => f.kind === "image" && f.thumb).map((f) => ({ id: f.id, url: f.url, thumb: f.thumb!, caption: {} })),
    ...article.media.filter((m) => !detail.attachments.some((f) => f.id === m.id)),
  ];
  const selected = [...submitted, ...(library ?? [])].find((m) => m.id === mediaId) ?? (photo && photo.id === mediaId ? { id: photo.id, url: photo.url, thumb: photo.thumb } : null);

  async function loadLibrary() {
    const r = await api<{ items: LibItem[] }>("/media?page=1");
    if (r.ok) setLibrary(r.data.items.filter((m) => (m.kind ?? "image") === "image"));
  }
  async function onUpload(f: File) {
    setErr(null);
    setUploading(0);
    const r = await uploadFile(f, setUploading, { credit });
    setUploading(null);
    if (!r.ok) return setErr(r.error);
    setLibrary((l) => [r.data.media as LibItem, ...(l ?? [])]);
    setMediaId(r.data.media.id);
    setRightsSource("admin");
  }

  return (
    <Section title="Photograph" tone={!photo && !detail.noImageApproved ? "border-warn" : undefined}>
      <p className="mb-2 text-xs text-ink2">Attach the photograph by hand. Photographs are never generated or copied from the newspaper automatically.</p>
      {photo ? (
        <div className="mb-3 flex gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.thumb} alt="" className="h-24 w-32 rounded object-cover" />
          <div className="text-sm">
            <p>
              Rights: <strong>{RIGHTS.find((r) => r.value === photo.rights.source)?.label ?? "not recorded"}</strong>
            </p>
            {photo.rights.note && <p className="text-ink2">{photo.rights.note}</p>}
            <p className={photo.rights.confirmedAt ? "text-ok" : "font-bold text-warn"}>{photo.rights.confirmedAt ? `Confirmed by ${photo.rights.confirmedBy ?? "—"} · ${fmt(photo.rights.confirmedAt)}` : "Usage rights not confirmed"}</p>
            {photo.origin && <p className="text-xs font-bold text-accent">Imported from {photo.origin} (legacy import)</p>}
            <div className="mt-1 flex flex-wrap gap-2">
              <a href={photo.url} target="_blank" rel="noopener" className="text-xs text-brand underline">
                Preview
              </a>
              <button className="text-xs text-brand underline" onClick={() => setCrop((c) => !c)}>
                Crop / rotate
              </button>
              {!["published", "scheduled"].includes(detail.status) && (
                <button className="text-xs text-accent underline" disabled={!!busy} onClick={() => window.confirm("Remove the photograph from this article?") && call("rm", "/photo", undefined, "DELETE", "Photograph removed")}>
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>
      ) : detail.noImageApproved ? (
        <p className="mb-3 text-sm text-ok">Publishing without a photograph has been allowed.</p>
      ) : (
        <p className="mb-3 text-sm font-bold text-warn">No photograph attached.</p>
      )}
      {crop && photo && <Cropper mediaId={photo.id} url={photo.url} onDone={() => setCrop(false)} />}

      <div className="space-y-2">
        <p className="text-xs font-bold uppercase text-ink3">{photo ? "Replace photograph" : "Attach photograph"}</p>
        {submitted.length > 0 && <Picker label="Sent in with this article" items={submitted} value={mediaId} onPick={setMediaId} />}
        {library ? (
          <Picker label="Media library" items={library} value={mediaId} onPick={setMediaId} />
        ) : (
          <button className="text-sm text-brand underline" onClick={loadLibrary}>
            Choose from the media library
          </button>
        )}
        <label className="block text-sm">
          <span className="font-bold">Upload a photograph</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-1 block text-sm" onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />
          {uploading !== null && <span className="text-xs text-ink3">Uploading {uploading}%</span>}
        </label>
        {err && <p className="text-sm text-accent">{err}</p>}
        {selected && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={selected.thumb} alt="Selected photograph" className="h-28 rounded border border-brand object-cover" />
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <input className={field} placeholder="Caption (Tamil)" value={captionTa} onChange={(e) => setCaptionTa(e.target.value)} />
          <input className={field} placeholder="Caption (English)" value={captionEn} onChange={(e) => setCaptionEn(e.target.value)} />
          <input className={field} placeholder="Credit (photographer / agency)" value={credit} onChange={(e) => setCredit(e.target.value)} />
          <select className={field} value={rightsSource} onChange={(e) => setRightsSource(e.target.value)} aria-label="Image source">
            {RIGHTS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </div>
        <input className={field} placeholder={rightsSource === "publisher" ? "Licence / permission reference (required)" : "Source information (photographer, licence no., consent…)"} value={rightsNote} onChange={(e) => setRightsNote(e.target.value)} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-1" />
          <span>I confirm this photograph is authorised for publication by DINAIDHIGAI.</span>
        </label>
        <div className="flex flex-wrap gap-2">
          <button
            className={primary}
            disabled={!!busy || !mediaId}
            onClick={() => call("attach", "/photo", { mediaId, captionTa, captionEn, credit, rightsSource, rightsNote: rightsNote || undefined, confirmRights: confirm }, undefined, photo ? "Photograph replaced" : "Photograph attached")}
          >
            {photo && photo.id !== mediaId ? "Replace photograph" : photo ? "Save photograph details" : "Attach photograph"}
          </button>
          {photo && !photo.rights.confirmedAt && (
            <button className={btn} disabled={!!busy} onClick={() => call("rights", "/photo/rights", { rightsSource, rightsNote: rightsNote || undefined }, undefined, "Rights confirmed")}>
              Confirm rights only
            </button>
          )}
          {!photo &&
            (detail.noImageApproved ? (
              <button className={btn} disabled={!!busy} onClick={() => call("noimg", "/no-image", { allowed: false }, undefined, "No-image permission withdrawn")}>
                Withdraw no-image permission
              </button>
            ) : (
              <button className={btn} disabled={!!busy} onClick={() => window.confirm("Allow this article to be published without a photograph?") && call("noimg", "/no-image", { allowed: true }, undefined, "Publishing without a photograph allowed")}>
                Publish without a photograph
              </button>
            ))}
        </div>
      </div>
    </Section>
  );
}

function Picker({ label, items, value, onPick }: { label: string; items: { id: string; thumb: string; credit?: string }[]; value: string; onPick: (id: string) => void }) {
  return (
    <div>
      <p className="text-xs text-ink3">{label}</p>
      <div className="mt-1 flex max-h-44 flex-wrap gap-2 overflow-y-auto">
        {items.map((m) => (
          <button key={m.id} type="button" onClick={() => onPick(m.id)} className={`rounded border-2 ${value === m.id ? "border-brand" : "border-transparent"}`} aria-pressed={value === m.id} title={m.credit}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.thumb} alt="" className="h-16 w-20 rounded object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}

const ASPECTS: { label: string; value: number | null }[] = [
  { label: "Free (keep)", value: null },
  { label: "16:9", value: 16 / 9 },
  { label: "4:3", value: 4 / 3 },
  { label: "1:1", value: 1 },
  { label: "4:5", value: 4 / 5 },
];

/** Simple crop: aspect + zoom + position, previewed live, applied on the server (the image id stays the same). */
function Cropper({ mediaId, url, onDone }: { mediaId: string; url: string; onDone: () => void }) {
  const router = useRouter();
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [aspect, setAspect] = useState<number | null>(16 / 9);
  const [zoom, setZoom] = useState(1);
  const [px, setPx] = useState(0.5);
  const [py, setPy] = useState(0.5);
  const [rotate, setRotate] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => setNat({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = url;
  }, [url]);

  const box = useMemo(() => {
    if (!nat) return null;
    const rw = rotate % 180 ? nat.h : nat.w;
    const rh = rotate % 180 ? nat.w : nat.h;
    const ratio = aspect ?? rw / rh;
    let w = 1;
    let h = (rw / ratio) / rh;
    if (h > 1) {
      h = 1;
      w = (rh * ratio) / rw;
    }
    w /= zoom;
    h /= zoom;
    return { x: (1 - w) * px, y: (1 - h) * py, w, h };
  }, [nat, aspect, zoom, px, py, rotate]);

  async function apply() {
    if (!box) return;
    setBusy(true);
    const r = await api(`/admin/moderation/media/${mediaId}/crop`, { body: { ...box, rotate } });
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone();
    router.refresh();
  }

  return (
    <div className="mb-3 space-y-2 rounded border border-rule bg-paper2 p-3 text-sm">
      <div className="relative inline-block max-w-full">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="block max-h-64 max-w-full" style={{ transform: `rotate(${rotate}deg)` }} />
        {box && !rotate && <div className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} />}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <select className="rounded border border-rule bg-paper px-2 py-1" value={aspect ?? ""} onChange={(e) => setAspect(e.target.value ? Number(e.target.value) : null)} aria-label="Aspect ratio">
          {ASPECTS.map((a) => (
            <option key={a.label} value={a.value ?? ""}>
              {a.label}
            </option>
          ))}
        </select>
        <label>
          Zoom <input type="range" min={1} max={3} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
        <label>
          ↔ <input type="range" min={0} max={1} step={0.01} value={px} onChange={(e) => setPx(Number(e.target.value))} />
        </label>
        <label>
          ↕ <input type="range" min={0} max={1} step={0.01} value={py} onChange={(e) => setPy(Number(e.target.value))} />
        </label>
        <button className={btn} type="button" onClick={() => setRotate((r) => (r + 90) % 360)}>
          Rotate 90°
        </button>
      </div>
      {err && <p className="text-accent">{err}</p>}
      <div className="flex gap-2">
        <button className={primary} disabled={busy || !box} onClick={apply}>
          {busy ? "Applying…" : "Apply crop"}
        </button>
        <button className={btn} onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
