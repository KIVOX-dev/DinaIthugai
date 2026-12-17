"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Locale } from "@/lib/shared/i18n";
import { api } from "@/lib/client-api";
import { APP_STATUS_LABEL, type ReporterApplication } from "@/lib/platform-types";
import { FormAlert, SelectField, TextArea, TextField, buttonPrimary } from "@/components/forms/Field";

const T = {
  ta: {
    details: "தனிப்பட்ட விவரங்கள்",
    fullName: "முழுப் பெயர் (அரசு ஆவணத்தில் உள்ளபடி)",
    dob: "பிறந்த தேதி",
    father: "தந்தை பெயர்",
    blood: "இரத்த வகை",
    onCard: "அடையாள அட்டையின் பின்புறம் அச்சிடப்படும்",
    dobHint: "அடையாள அட்டையின் பின்புறம் அச்சிடப்படும்",
    phone: "கைபேசி எண்",
    email: "மின்னஞ்சல்",
    address: "முகவரி",
    district: "மாவட்டம்",
    city: "நகரம் / ஊர்",
    region: "செய்தி சேகரிக்கும் பகுதி",
    designation: "கோரும் பதவி",
    designationHint: "உதா: மாவட்டச் செய்தியாளர், புகைப்படச் செய்தியாளர்",
    identity: "அடையாளச் சரிபார்ப்பு",
    idType: "அடையாள ஆவண வகை",
    idNumber: "ஆவண எண்",
    idNumberHint: "கடைசி 4 இலக்கங்கள் மட்டுமே காட்டப்படும்; முழு எண் சேமிக்கப்படாது.",
    experience: "இதழியல் அனுபவம்",
    credentials: "பிற தகுதிகள்",
    optional: "விருப்பம்",
    declaration: "நான் தரும் தகவல்கள் அனைத்தும் உண்மையானவை என உறுதியளிக்கிறேன்.",
    save: "சேமி",
    photo: "உங்கள் புகைப்படம்",
    photoHint: "தெளிவான, முகம் தெரியும் சமீபத்திய புகைப்படம் (அடையாள அட்டையில் அச்சிடப்படும்)",
    docs: "அடையாள ஆவணங்கள்",
    docsHint: "PDF, JPEG, PNG (அதிகபட்சம் 10 MB, 5 கோப்புகள்). இவை ரகசியமாகச் சேமிக்கப்படும்; நிர்வாகிகள் மட்டுமே பார்க்க முடியும்.",
    remove: "நீக்கு",
    submit: "விண்ணப்பத்தைச் சமர்ப்பி",
    saved: "சேமிக்கப்பட்டது",
    submitted: "விண்ணப்பம் சமர்ப்பிக்கப்பட்டது. சரிபார்ப்பு முடிந்ததும் தெரிவிப்போம்.",
    locked: "உங்கள் விண்ணப்பம் பரிசீலனையில் உள்ளதால் திருத்த இயலாது.",
    saveFirst: "புகைப்படம், ஆவணங்களைப் பதிவேற்றும் முன் விவரங்களைச் சேமிக்கவும்.",
    status: "நிலை",
  },
  en: {
    details: "Personal details",
    fullName: "Full legal name (as on your ID)",
    dob: "Date of birth",
    father: "Father's name",
    blood: "Blood group",
    onCard: "Printed on the back of your ID card",
    dobHint: "Printed on the back of your ID card",
    phone: "Mobile number",
    email: "Email",
    address: "Address",
    district: "District",
    city: "City or town",
    region: "Reporting region",
    designation: "Requested designation",
    designationHint: "e.g. District Reporter, Photojournalist",
    identity: "Identity verification",
    idType: "Identity document type",
    idNumber: "Document number",
    idNumberHint: "Only the last 4 characters are shown; the full number is not stored.",
    experience: "Journalism experience",
    credentials: "Supporting credentials",
    optional: "optional",
    declaration: "I declare that all the information I have given is accurate.",
    save: "Save",
    photo: "Your photograph",
    photoHint: "A recent, clear photo showing your face (printed on the press ID)",
    docs: "Identity documents",
    docsHint: "PDF, JPEG, PNG (max 10 MB, 5 files). Stored securely; only administrators can view them.",
    remove: "Remove",
    submit: "Submit application",
    saved: "Saved",
    submitted: "Application submitted. We will let you know once verification is complete.",
    locked: "Your application is being reviewed and cannot be edited.",
    saveFirst: "Save your details before uploading the photo and documents.",
    status: "Status",
  },
};

const ID_TYPES = [
  ["aadhaar", "Aadhaar / ஆதார்"],
  ["voter_id", "Voter ID / வாக்காளர் அடையாள அட்டை"],
  ["driving_licence", "Driving licence / ஓட்டுநர் உரிமம்"],
  ["passport", "Passport / கடவுச்சீட்டு"],
  ["pan", "PAN"],
  ["other", "Other / பிற"],
];

export function ReporterApplicationForm({ lang, initial, defaults }: { lang: Locale; initial: ReporterApplication | null; defaults: { name: string; email: string } }) {
  const t = T[lang];
  const router = useRouter();
  const a = initial;
  const editable = !a || ["draft", "info_required", "rejected"].includes(a.status);
  const [f, setF] = useState({
    fullName: a?.fullName || defaults.name,
    dateOfBirth: a?.dateOfBirth ?? "",
    fatherName: a?.fatherName ?? "",
    bloodGroup: a?.bloodGroup ?? "",
    phone: a?.phone ?? "",
    email: a?.email || defaults.email,
    address: a?.address ?? "",
    district: a?.district ?? "",
    city: a?.city ?? "",
    region: a?.region ?? "",
    designation: a?.designation ?? "",
    idDocType: a?.idDocType || "aadhaar",
    idNumber: "",
    experience: a?.experience ?? "",
    credentials: a?.credentials ?? "",
    declaration: a?.declaration ?? false,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await api("/reporter/application", { method: "PUT", body: { ...f, idNumber: f.idNumber || undefined, dateOfBirth: f.dateOfBirth || undefined } });
    setBusy(false);
    if (!r.ok) {
      setErrors(r.fieldErrors ?? {});
      return setMsg({ kind: "error", text: r.error });
    }
    setErrors({});
    setMsg({ kind: "ok", text: t.saved });
    router.refresh();
    return true;
  }
  async function upload(path: string, file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const r = await api(`/reporter/application/${path}`, { form: fd });
    setMsg(r.ok ? { kind: "ok", text: t.saved } : { kind: "error", text: r.error });
    router.refresh();
  }
  async function removeDoc(id: string) {
    await api(`/reporter/application/documents/${id}`, { method: "DELETE" });
    router.refresh();
  }
  async function submit() {
    if (!(await save())) return;
    const r = await api("/reporter/application/submit", { body: {} });
    if (!r.ok) {
      setErrors(r.fieldErrors ?? {});
      return setMsg({ kind: "error", text: r.error });
    }
    setMsg({ kind: "ok", text: t.submitted });
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {a && (
        <p>
          {t.status}: <strong>{APP_STATUS_LABEL[a.status][lang]}</strong>
        </p>
      )}
      {a?.infoRequest && a.status === "info_required" && <p className="rounded border border-warn bg-paper p-3">{a.infoRequest}</p>}
      {!editable && <FormAlert kind="ok">{t.locked}</FormAlert>}
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}

      <fieldset disabled={!editable} className="space-y-3 rounded border border-rule bg-paper p-4">
        <legend className="headline px-1 text-lg">{t.details}</legend>
        <TextField id="fullName" lang={lang} label={t.fullName} value={f.fullName} onChange={(e) => set({ fullName: e.target.value })} error={errors.fullName} autoComplete="name" />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id="phone" lang={lang} label={t.phone} type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} error={errors.phone} autoComplete="tel" />
          <TextField id="email" lang={lang} label={t.email} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} error={errors.email} />
          <TextField id="dob" lang={lang} label={t.dob} type="date" value={f.dateOfBirth} onChange={(e) => set({ dateOfBirth: e.target.value })} hint={t.dobHint} optional={t.optional} />
          <TextField id="fatherName" lang={lang} label={t.father} value={f.fatherName} onChange={(e) => set({ fatherName: e.target.value })} error={errors.fatherName} hint={t.onCard} optional={t.optional} />
          <SelectField id="bloodGroup" lang={lang} label={t.blood} value={f.bloodGroup} onChange={(e) => set({ bloodGroup: e.target.value })} hint={t.onCard} optional={t.optional}>
            <option value="">—</option>
            {["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </SelectField>
          <TextField id="district" lang={lang} label={t.district} value={f.district} onChange={(e) => set({ district: e.target.value })} error={errors.district} />
          <TextField id="city" lang={lang} label={t.city} value={f.city} onChange={(e) => set({ city: e.target.value })} error={errors.city} />
          <TextField id="region" lang={lang} label={t.region} value={f.region} onChange={(e) => set({ region: e.target.value })} error={errors.region} />
          <TextField id="designation" lang={lang} label={t.designation} value={f.designation} onChange={(e) => set({ designation: e.target.value })} error={errors.designation} hint={t.designationHint} />
        </div>
        <TextArea id="address" lang={lang} label={t.address} rows={2} value={f.address} onChange={(e) => set({ address: e.target.value })} hint={t.onCard} optional={t.optional} />
      </fieldset>

      <fieldset disabled={!editable} className="space-y-3 rounded border border-rule bg-paper p-4">
        <legend className="headline px-1 text-lg">{t.identity}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField id="idDocType" lang={lang} label={t.idType} value={f.idDocType} onChange={(e) => set({ idDocType: e.target.value })} error={errors.idDocType}>
            {ID_TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </SelectField>
          <TextField id="idNumber" lang={lang} label={t.idNumber} value={f.idNumber} onChange={(e) => set({ idNumber: e.target.value })} placeholder={a?.idNumberMasked || ""} hint={t.idNumberHint} optional={t.optional} autoComplete="off" />
        </div>
        <TextArea id="experience" lang={lang} label={t.experience} rows={3} value={f.experience} onChange={(e) => set({ experience: e.target.value })} optional={t.optional} />
        <TextArea id="credentials" lang={lang} label={t.credentials} rows={2} value={f.credentials} onChange={(e) => set({ credentials: e.target.value })} optional={t.optional} />

        {!a ? (
          <p className="text-sm text-ink3">{t.saveFirst}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <p className={`text-sm font-bold ${errors.photo ? "text-accent" : ""}`}>{t.photo}</p>
              <p className="text-xs text-ink3">{t.photoHint}</p>
              {a.photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.photoUrl} alt="" className="mt-2 h-40 w-32 rounded border border-rule object-cover" />
              )}
              {editable && <input type="file" accept="image/jpeg,image/png,image/webp" className="mt-2 block text-sm" onChange={(e) => e.target.files?.[0] && upload("photo", e.target.files[0])} />}
            </div>
            <div>
              <p className={`text-sm font-bold ${errors.documents ? "text-accent" : ""}`}>{t.docs}</p>
              <p className="text-xs text-ink3">{t.docsHint}</p>
              <ul className="mt-2 space-y-1 text-sm">
                {a.documents.map((d) => (
                  <li key={d.id} className="flex items-center gap-2">
                    {d.name}
                    {editable && (
                      <button type="button" className="text-xs text-accent underline" onClick={() => removeDoc(d.id)}>
                        {t.remove}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {editable && a.documents.length < 5 && <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="mt-2 block text-sm" onChange={(e) => e.target.files?.[0] && upload("documents", e.target.files[0])} />}
            </div>
          </div>
        )}
      </fieldset>

      {editable && (
        <>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1.5" checked={f.declaration} onChange={(e) => set({ declaration: e.target.checked })} />
            <span className={errors.declaration ? "text-accent" : ""}>{t.declaration}</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="rounded border border-brand px-5 py-2.5 font-bold text-brand" disabled={busy} onClick={save}>
              {t.save}
            </button>
            {a && (
              <button type="button" className={buttonPrimary} disabled={busy} onClick={submit}>
                {t.submit}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
