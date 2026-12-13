"use client";
import Link from "next/link";
import { useState } from "react";
import type { Locale } from "@/lib/shared/i18n";
import { api } from "@/lib/client-api";
import type { ReportConfig } from "@/lib/platform-types";
import { FormAlert, SelectField, TextArea, TextField, buttonPrimary } from "@/components/forms/Field";

const T = {
  ta: {
    you: "உங்கள் விவரங்கள்",
    anon: "என் பெயரை வெளியிடாமல் (அநாமதேயமாக) அனுப்புகிறேன்",
    anonHint: "உங்கள் தொடர்பு விவரங்கள் பொதுவில் காட்டப்படாது; சரிபார்ப்புக்கு மட்டுமே பயன்படுத்தப்படும்.",
    name: "பெயர்",
    phone: "தொலைபேசி எண்",
    email: "மின்னஞ்சல்",
    news: "செய்தி",
    headline: "தலைப்பு",
    description: "விவரம்",
    descHint: "என்ன, எங்கே, எப்போது, யார் என்பதைத் தெளிவாக எழுதவும். பத்திகளுக்கு இடையே ஒரு வெற்று வரி விடவும்.",
    category: "பிரிவு",
    choose: "தேர்ந்தெடுக்கவும்",
    location: "இடம்",
    date: "நிகழ்வு நாள்",
    time: "நேரம்",
    files: "புகைப்படங்கள், வீடியோக்கள், ஆதார ஆவணங்கள்",
    filesHint: (n: number) => `அதிகபட்சம் ${n} கோப்புகள் · JPEG/PNG/WebP படங்கள், MP4/MOV/WebM வீடியோ (60 MB), PDF (10 MB)`,
    sourceInfo: "செய்தி ஆதாரம்",
    sourceHint: "யாரிடம் பேசினீர்கள், எந்த ஆவணங்களைப் பார்த்தீர்கள் (ஆசிரியர் குழுவுக்கு மட்டும்)",
    sourceLink: "ஆதார இணைப்பு (விருப்பம்)",
    declaration: "நான் தரும் தகவல்கள் உண்மை என்றும், இணைக்கும் படங்கள் / கோப்புகளை அனுப்ப எனக்கு உரிமை உள்ளது என்றும் உறுதியளிக்கிறேன்.",
    submit: "அனுப்பு",
    sending: "அனுப்பப்படுகிறது…",
    optional: "விருப்பம்",
    lang: "மொழி",
    doneTitle: "நன்றி! உங்கள் செய்தி பெறப்பட்டது",
    doneBody: "எங்கள் ஆசிரியர் குழு சரிபார்த்த பின்னரே எதுவும் வெளியிடப்படும். நிலையை அறிய கீழே உள்ள இரண்டையும் பாதுகாப்பாக வைத்திருங்கள்:",
    ref: "குறிப்பு எண்",
    code: "ரகசியக் குறியீடு",
    track: "நிலையை அறிய",
    another: "மற்றொரு செய்தி அனுப்ப",
    reporterDone: "உங்கள் செய்தி பரிசீலனைக்கு அனுப்பப்பட்டது.",
    myArticles: "என் செய்திகள்",
  },
  en: {
    you: "Your details",
    anon: "Send anonymously (do not show my name)",
    anonHint: "Your contact details are never shown publicly; they are used only to verify the report.",
    name: "Name",
    phone: "Phone number",
    email: "Email",
    news: "The news",
    headline: "Headline",
    description: "Description",
    descHint: "Say clearly what happened, where, when and who was involved. Leave a blank line between paragraphs.",
    category: "Category",
    choose: "Choose",
    location: "Location",
    date: "Incident date",
    time: "Time",
    files: "Photographs, videos, supporting documents",
    filesHint: (n: number) => `Up to ${n} files · JPEG/PNG/WebP photos, MP4/MOV/WebM video (60 MB), PDF (10 MB)`,
    sourceInfo: "Source information",
    sourceHint: "Who you spoke to and what documents you saw (seen by editors only)",
    sourceLink: "Source link (optional)",
    declaration: "I confirm the information is true and that I have the right to send the attached photographs and files.",
    submit: "Send",
    sending: "Sending…",
    optional: "optional",
    lang: "Language",
    doneTitle: "Thank you! Your report was received",
    doneBody: "Nothing is published until our editors have verified it. Keep both of these safe to check the status:",
    ref: "Reference number",
    code: "Private code",
    track: "Check status",
    another: "Send another report",
    reporterDone: "Your story was sent for review.",
    myArticles: "My articles",
  },
};

type Mode = "public" | "reporter";

export function NewsReportForm({ lang, config, mode }: { lang: Locale; config: ReportConfig; mode: Mode }) {
  const t = T[lang];
  const [f, setF] = useState({ name: "", phone: "", email: "", anonymous: false, headline: "", description: "", category: "", location: "", incidentDate: "", incidentTime: "", sourceInfo: "", sourceUrl: "", declaration: false, language: lang });
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ reference?: string; trackingCode?: string; id?: string } | null>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const maxFiles = mode === "public" ? config.maxFiles : 8;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const fd = new FormData();
    const fields: Record<string, string> = {
      headline: f.headline,
      description: f.description,
      category: f.category,
      location: f.location,
      incidentDate: f.incidentDate,
      incidentTime: f.incidentTime,
      declaration: String(f.declaration),
      language: f.language,
    };
    if (mode === "public") Object.assign(fields, { anonymous: String(f.anonymous), ...(f.anonymous ? {} : { name: f.name }), phone: f.phone, email: f.email });
    else Object.assign(fields, { sourceInfo: f.sourceInfo, sources: JSON.stringify(f.sourceUrl ? [{ label: f.sourceUrl, url: f.sourceUrl }] : []) });
    for (const [k, v] of Object.entries(fields)) if (v) fd.append(k, v);
    for (const file of files) fd.append("files", file);
    const r = await api<{ reference?: string; trackingCode?: string; id?: string }>(mode === "public" ? "/public/submissions" : "/reporter/submissions", { form: fd });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors ?? {});
      setError(r.error);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setErrors({});
    setDone(r.data);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  if (done) {
    return mode === "public" ? (
      <div className="space-y-4 rounded border border-ok bg-paper p-5">
        <h2 className="headline text-2xl">{t.doneTitle}</h2>
        <p>{t.doneBody}</p>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="rounded bg-paper2 p-3">
            <dt className="text-sm text-ink3">{t.ref}</dt>
            <dd className="font-mono text-2xl font-bold">{done.reference}</dd>
          </div>
          <div className="rounded bg-paper2 p-3">
            <dt className="text-sm text-ink3">{t.code}</dt>
            <dd className="font-mono text-2xl font-bold">{done.trackingCode}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-3">
          <Link href={`/${lang}/report/status?ref=${encodeURIComponent(done.reference ?? "")}`} className={`${buttonPrimary} no-underline`}>
            {t.track}
          </Link>
          <button type="button" className="rounded border border-rule px-4 py-2" onClick={() => window.location.reload()}>
            {t.another}
          </button>
        </div>
      </div>
    ) : (
      <div className="space-y-3 rounded border border-ok bg-paper p-5">
        <h2 className="headline text-2xl">{t.reporterDone}</h2>
        <Link href={`/${lang}/reporter/articles`} className={`${buttonPrimary} inline-block no-underline`}>
          {t.myArticles}
        </Link>
      </div>
    );
  }

  const tree = config.categories;
  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      {error && <FormAlert>{error}</FormAlert>}
      {mode === "public" && (
        <fieldset className="space-y-3 rounded border border-rule bg-paper p-4">
          <legend className="headline px-1 text-lg">{t.you}</legend>
          {config.allowAnonymous && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1.5" checked={f.anonymous} onChange={(e) => set({ anonymous: e.target.checked })} />
              <span>
                {t.anon}
                <span className="block text-xs text-ink3">{t.anonHint}</span>
              </span>
            </label>
          )}
          {!f.anonymous && <TextField id="name" lang={lang} label={t.name} value={f.name} onChange={(e) => set({ name: e.target.value })} error={errors.name} autoComplete="name" />}
          {(!f.anonymous || config.requireContact) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField id="phone" lang={lang} label={t.phone} type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} error={errors.phone} autoComplete="tel" />
              <TextField id="email" lang={lang} label={t.email} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} error={errors.email} optional={t.optional} autoComplete="email" />
            </div>
          )}
        </fieldset>
      )}

      <fieldset className="space-y-3 rounded border border-rule bg-paper p-4">
        <legend className="headline px-1 text-lg">{t.news}</legend>
        <TextField id="headline" lang={lang} label={t.headline} value={f.headline} maxLength={300} onChange={(e) => set({ headline: e.target.value })} error={errors.headline} required />
        <TextArea id="description" lang={lang} label={t.description} rows={9} value={f.description} onChange={(e) => set({ description: e.target.value })} error={errors.description} hint={t.descHint} required />
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField id="category" lang={lang} label={t.category} value={f.category} onChange={(e) => set({ category: e.target.value })} error={errors.category} required>
            <option value="">{t.choose}</option>
            {tree
              .filter((c) => !c.parent)
              .map((c) => [c, ...tree.filter((x) => x.parent === c.id)])
              .flat()
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parent ? "— " : ""}
                  {c.name[lang] || c.name.ta}
                </option>
              ))}
          </SelectField>
          <TextField id="location" lang={lang} label={t.location} value={f.location} onChange={(e) => set({ location: e.target.value })} error={errors.location} required />
          <TextField id="incidentDate" lang={lang} label={t.date} type="date" value={f.incidentDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set({ incidentDate: e.target.value })} error={errors.incidentDate} optional={t.optional} />
          <TextField id="incidentTime" lang={lang} label={t.time} type="time" value={f.incidentTime} onChange={(e) => set({ incidentTime: e.target.value })} error={errors.incidentTime} optional={t.optional} />
          <SelectField id="language" lang={lang} label={t.lang} value={f.language} onChange={(e) => set({ language: e.target.value as Locale })}>
            <option value="ta">தமிழ்</option>
            <option value="en">English</option>
          </SelectField>
        </div>
        {mode === "reporter" && (
          <>
            <TextArea id="sourceInfo" lang={lang} label={t.sourceInfo} rows={3} value={f.sourceInfo} onChange={(e) => set({ sourceInfo: e.target.value })} hint={t.sourceHint} optional={t.optional} />
            <TextField id="sourceUrl" lang={lang} label={t.sourceLink} type="url" value={f.sourceUrl} onChange={(e) => set({ sourceUrl: e.target.value })} error={errors["sources.0.url"]} placeholder="https://" />
          </>
        )}
        {maxFiles > 0 && (
          <div>
            <label htmlFor="files" className="mb-1 block text-sm font-bold">
              {t.files} <span className="font-normal text-ink3">({t.optional})</span>
            </label>
            <input
              id="files"
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,application/pdf"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, maxFiles))}
              className="block w-full text-sm"
            />
            <p className="mt-1 text-xs text-ink3">{t.filesHint(maxFiles)}</p>
            {files.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-sm">
                {files.map((x) => (
                  <li key={x.name}>
                    {x.name} <span className="text-xs text-ink3">({(x.size / 1048576).toFixed(1)} MB)</span>
                  </li>
                ))}
              </ul>
            )}
            {errors.files && <p className="mt-1 text-sm text-accent">{errors.files}</p>}
          </div>
        )}
      </fieldset>

      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1.5" checked={f.declaration} onChange={(e) => set({ declaration: e.target.checked })} />
        <span className={errors.declaration ? "text-accent" : ""}>{t.declaration}</span>
      </label>
      <button type="submit" className={buttonPrimary} disabled={busy}>
        {busy ? t.sending : t.submit}
      </button>
    </form>
  );
}
