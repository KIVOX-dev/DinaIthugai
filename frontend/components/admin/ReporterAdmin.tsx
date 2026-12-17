"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client-api";
import { fmt } from "@/lib/admin-format";
import { APP_STATUS_LABEL, CARD_STATUS_LABEL, type ApplicationDetail } from "@/lib/platform-types";
import { FormAlert } from "@/components/forms/Field";

const btn = "rounded border border-rule px-3 py-1.5 text-sm font-bold hover:bg-paper2 disabled:opacity-50";
const primary = "rounded bg-brand px-3 py-1.5 text-sm font-bold text-brand-ink disabled:opacity-50";
const danger = "rounded border border-accent px-3 py-1.5 text-sm font-bold text-accent disabled:opacity-50";
const field = "w-full rounded border border-rule bg-paper px-2 py-1.5 text-sm";
const ID_LABEL: Record<string, string> = { aadhaar: "Aadhaar", voter_id: "Voter ID", driving_licence: "Driving licence", passport: "Passport", pan: "PAN", other: "Other" };

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded border border-rule bg-paper p-4">
      <h2 className="headline mb-2 text-lg">{title}</h2>
      {children}
    </section>
  );
}

export function ReporterAdmin({ data }: { data: ApplicationDetail }) {
  const router = useRouter();
  const a = data.application;
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [edit, setEdit] = useState({ fullName: a.fullName, phone: a.phone, district: a.district, city: a.city, region: a.region, designation: a.designation, fatherName: a.fatherName, bloodGroup: a.bloodGroup, address: a.address });
  const v = a.verification ?? { phoneVerified: false, emailVerified: false, identityVerified: false, duplicatesChecked: false, regionReviewed: false };

  async function run(path: string, body: unknown, ok: string, method?: string) {
    setBusy(true);
    setMsg(null);
    const r = await api(`/admin/reporters${path}`, { body, method });
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "error", text: r.error });
    setMsg({ kind: "ok", text: ok });
    setText("");
    router.refresh();
  }
  const action = (act: string, extra: Record<string, string> = {}, ok = "Done") => run(`/${a.id}/action`, { action: act, ...extra }, ok);
  const needText = (label: string) => {
    if (text.trim().length < 5) {
      setMsg({ kind: "error", text: `${label}: write at least 5 characters in the message box.` });
      return false;
    }
    return true;
  };
  async function uploadPhoto(f: File) {
    const fd = new FormData();
    fd.append("file", f);
    const r = await api(`/admin/reporters/${a.id}/photo`, { form: fd });
    setMsg(r.ok ? { kind: "ok", text: "Photograph updated" } : { kind: "error", text: r.error });
    router.refresh();
  }

  const current = data.pressIds.find((c) => c.status === "active" || c.status === "suspended");
  const s = a.status;

  return (
    <div className="space-y-4">
      {msg && <FormAlert kind={msg.kind}>{msg.text}</FormAlert>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="space-y-4">
          <Box title="Applicant">
            <div className="flex flex-wrap gap-4">
              <div>
                {a.photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.photoUrl} alt="Applicant" className="h-40 w-32 rounded border border-rule object-cover" />
                ) : (
                  <div className="flex h-40 w-32 items-center justify-center rounded border border-dashed border-rule text-xs text-ink3">No photo</div>
                )}
                <label className="mt-1 block text-xs text-brand underline">
                  Upload / replace
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && uploadPhoto(e.target.files[0])} />
                </label>
              </div>
              <dl className="grid flex-1 grid-cols-[9rem_1fr] gap-x-2 gap-y-1 text-sm">
                <dt className="text-ink3">Legal name</dt>
                <dd className="font-bold">{a.fullName}</dd>
                <dt className="text-ink3">Mobile</dt>
                <dd>{a.phone}</dd>
                <dt className="text-ink3">Email</dt>
                <dd>
                  {a.email} {data.user && (data.user.emailVerified ? <span className="text-xs text-ok">(account email verified)</span> : <span className="text-xs text-warn">(account email not verified)</span>)}
                </dd>
                <dt className="text-ink3">Date of birth</dt>
                <dd>{a.dateOfBirth || "—"}</dd>
                <dt className="text-ink3">Father&apos;s name</dt>
                <dd>{a.fatherName || "—"}</dd>
                <dt className="text-ink3">Blood group</dt>
                <dd>{a.bloodGroup || "—"}</dd>
                <dt className="text-ink3">Address</dt>
                <dd>{a.address || "—"}</dd>
                <dt className="text-ink3">District / town</dt>
                <dd>
                  {a.district} / {a.city}
                </dd>
                <dt className="text-ink3">Reporting region</dt>
                <dd>{a.region}</dd>
                <dt className="text-ink3">Designation</dt>
                <dd>{a.designation}</dd>
                <dt className="text-ink3">Identity document</dt>
                <dd>
                  {ID_LABEL[a.idDocType] ?? "—"} {a.idNumberMasked && <span className="font-mono">{a.idNumberMasked}</span>}
                </dd>
                <dt className="text-ink3">Account</dt>
                <dd>{data.user ? `${data.user.name} · ${data.user.role} · ${data.user.accountStatus} · joined ${fmt(data.user.createdAt)}` : "—"}</dd>
                <dt className="text-ink3">Stories filed</dt>
                <dd>{data.articles}</dd>
              </dl>
            </div>
            {(a.experience || a.credentials) && (
              <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
                <div>
                  <p className="text-xs font-bold uppercase text-ink3">Journalism experience</p>
                  <p className="whitespace-pre-line">{a.experience || "—"}</p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase text-ink3">Supporting credentials</p>
                  <p className="whitespace-pre-line">{a.credentials || "—"}</p>
                </div>
              </div>
            )}
          </Box>

          <Box title="Identity documents (private)">
            <p className="mb-2 text-xs text-ink2">Opened through a secure, logged download. Never public. Every view is recorded in the audit log.</p>
            {a.documents.length === 0 ? (
              <p className="text-sm text-ink3">No documents uploaded.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {a.documents.map((d) => (
                  <li key={d.id}>
                    <a href={`/api/admin/reporters/documents/${d.id}?inline=1`} target="_blank" rel="noopener" className="text-brand underline">
                      {d.name}
                    </a>{" "}
                    <span className="text-xs text-ink3">
                      {d.purpose} · {d.mime} · {(d.size / 1024).toFixed(0)} KB · {fmt(d.uploadedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Box>

          <Box title="Duplicate account check">
            {data.duplicates.length === 0 ? (
              <p className="text-sm text-ok">No other account or application shares this phone, email, identity number or name.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.duplicates.map((d) => (
                  <li key={`${d.kind}-${d.id}`}>
                    {d.kind === "application" ? (
                      <a href={`/admin/reporters/${d.id}`} className="text-brand underline">
                        {d.name}
                      </a>
                    ) : (
                      <a href={`/admin/users/${d.id}`} className="text-brand underline">
                        {d.name}
                      </a>
                    )}{" "}
                    <span className="text-xs text-ink3">
                      {d.kind} · {d.status} · matches {d.match}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Box>

          <Box title="Edit reporter details">
            <div className="grid gap-2 md:grid-cols-3">
              {(Object.keys(edit) as (keyof typeof edit)[]).map((k) => (
                <label key={k} className="text-xs font-bold capitalize">
                  {k.replace(/([A-Z])/g, " $1")}
                  <input className={`${field} mt-1`} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} />
                </label>
              ))}
            </div>
            <button className={`${btn} mt-2`} disabled={busy} onClick={() => run(`/${a.id}`, edit, "Details saved", "PUT")}>
              Save details
            </button>
          </Box>
        </div>

        <div className="space-y-4">
          <Box title={`Status: ${APP_STATUS_LABEL[s].en}`}>
            {a.infoRequest && s === "info_required" && <p className="mb-2 rounded bg-paper2 p-2 text-sm">Asked: {a.infoRequest}</p>}
            {a.decisionReason && <p className="mb-2 rounded bg-paper2 p-2 text-sm">Reason: {a.decisionReason}</p>}
            <fieldset className="space-y-1 text-sm">
              <legend className="mb-1 text-xs font-bold uppercase text-ink3">Cross-verification (required before approval)</legend>
              {(
                [
                  ["identityVerified", "Identity documents checked against the applicant"],
                  ["phoneVerified", "Mobile number verified (called / OTP)"],
                  ["emailVerified", "Email address verified"],
                  ["duplicatesChecked", "Duplicate accounts checked"],
                  ["regionReviewed", "Reporting region reviewed"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2">
                  <input type="checkbox" checked={v[k]} disabled={busy} onChange={(e) => run(`/${a.id}/verification`, { [k]: e.target.checked }, "Verification updated")} />
                  {label}
                </label>
              ))}
            </fieldset>
            <textarea className={`${field} mt-3`} rows={3} placeholder="Message to the applicant / reason (for request info, reject, suspend)" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-2">
              {["submitted", "pending_verification", "info_required"].includes(s) && (
                <button className={btn} disabled={busy} onClick={() => action("start_review", {}, "Review started")}>
                  Start review
                </button>
              )}
              {["submitted", "under_review"].includes(s) && (
                <button className={btn} disabled={busy} onClick={() => action("pending_verification", {}, "Marked pending verification")}>
                  Pending verification
                </button>
              )}
              {["submitted", "pending_verification", "under_review"].includes(s) && (
                <>
                  <button className={btn} disabled={busy} onClick={() => needText("Request information") && action("request_info", { message: text }, "Applicant asked for more information")}>
                    Request more information
                  </button>
                  <button className={primary} disabled={busy} onClick={() => window.confirm("Approve this reporter and issue a press ID?") && action("approve", {}, "Approved: press ID issued")}>
                    Approve & issue press ID
                  </button>
                </>
              )}
              {["submitted", "pending_verification", "under_review", "info_required"].includes(s) && (
                <button className={danger} disabled={busy} onClick={() => needText("Reject") && window.confirm("Reject this application?") && action("reject", { reason: text }, "Application rejected")}>
                  Reject
                </button>
              )}
              {s === "approved" && (
                <button className={danger} disabled={busy} onClick={() => needText("Suspend") && window.confirm("Suspend this reporter? Their press ID will show SUSPENDED immediately.") && action("suspend", { reason: text }, "Reporter suspended")}>
                  Suspend reporter
                </button>
              )}
              {s === "suspended" && (
                <button className={primary} disabled={busy} onClick={() => action("reactivate", {}, "Reporter reactivated")}>
                  Reactivate reporter
                </button>
              )}
            </div>
          </Box>

          <Box title="Press ID">
            {data.pressIds.length === 0 ? (
              <div className="space-y-2 text-sm">
                <p className="text-ink2">No press ID issued.</p>
                {s === "approved" && (
                  <button className={primary} disabled={busy} onClick={() => run("/press-ids", { action: "issue", applicationId: a.id }, "Press ID issued")}>
                    Issue press ID
                  </button>
                )}
              </div>
            ) : (
              <ul className="space-y-3 text-sm">
                {data.pressIds.map((c) => (
                  <li key={c.id} className={`rounded border p-2 ${c === current ? "border-brand" : "border-rule opacity-80"}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold">{c.number}</span>
                      <span className={`rounded px-2 py-0.5 text-xs font-bold ${CARD_STATUS_LABEL[c.effective].tone}`}>{CARD_STATUS_LABEL[c.effective].en}</span>
                    </div>
                    <p className="text-xs text-ink3">
                      Issued {fmt(c.issuedAt)} · expires {fmt(c.expiresAt)} {c.status === "replaced" && "· replaced"}
                    </p>
                    {c.statusReason && <p className="text-xs text-ink2">{c.statusReason}</p>}
                    {c.renewalRequested && <p className="text-xs font-bold text-brand">Renewal requested by the reporter</p>}
                    {c.lostReported && c.status === "suspended" && <p className="text-xs font-bold text-accent">Reported lost / compromised</p>}
                    {c === current && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <a className={btn} href={`/api/admin/reporters/press-ids/${c.id}/card.png?inline=1`} target="_blank" rel="noopener">
                          Preview
                        </a>
                        <a className={btn} href={`/api/admin/reporters/press-ids/${c.id}/card.pdf`}>
                          PDF
                        </a>
                        <a className={btn} href={c.verifyUrl} target="_blank" rel="noopener">
                          Verification page
                        </a>
                        {c.status === "active" && (
                          <button className={btn} disabled={busy} onClick={() => run("/press-ids", { action: "renew", id: c.id }, "Press ID renewed")}>
                            Renew
                          </button>
                        )}
                        {c.status === "active" && (
                          <button className={danger} disabled={busy} onClick={() => needText("Suspend ID") && run("/press-ids", { action: "suspend", id: c.id, reason: text }, "Press ID suspended")}>
                            Suspend ID
                          </button>
                        )}
                        {c.status === "suspended" && !c.lostReported && (
                          <button className={btn} disabled={busy} onClick={() => run("/press-ids", { action: "unsuspend", id: c.id }, "Press ID reactivated")}>
                            Lift suspension
                          </button>
                        )}
                        <button
                          className={btn}
                          disabled={busy}
                          onClick={() => needText("Replace") && window.confirm("Issue a replacement card? The current QR code stops working permanently.") && run("/press-ids", { action: "replace", id: c.id, reason: text }, "Replacement issued")}
                        >
                          Replace (lost / damaged)
                        </button>
                        <button
                          className={danger}
                          disabled={busy}
                          onClick={() => needText("Revoke") && window.confirm("Revoke this press ID permanently? It can never become valid again.") && run("/press-ids", { action: "revoke", id: c.id, reason: text }, "Press ID revoked")}
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {data.pressIds.length > 0 && !current && s === "approved" && (
              <button className={`${primary} mt-2`} disabled={busy} onClick={() => run("/press-ids", { action: "issue", applicationId: a.id }, "New press ID issued")}>
                Issue new press ID
              </button>
            )}
            <p className="mt-2 text-xs text-ink3">Reasons for suspend / replace / revoke come from the message box above.</p>
          </Box>

          <Box title="Verification notes">
            <ul className="mb-2 space-y-2 text-sm">
              {(a.notes ?? []).length === 0 && <li className="text-ink3">No notes yet.</li>}
              {(a.notes ?? []).map((n, i) => (
                <li key={i} className="rounded bg-paper2 p-2">
                  <p className="whitespace-pre-line">{n.note}</p>
                  <p className="text-xs text-ink3">
                    {n.by} · {fmt(n.at)}
                  </p>
                </li>
              ))}
            </ul>
            <textarea className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called applicant on 12 Dec; confirmed identity." />
            <button
              className={`${btn} mt-2`}
              disabled={busy || note.trim().length < 2}
              onClick={async () => {
                await run(`/${a.id}/notes`, { note }, "Note added");
                setNote("");
              }}
            >
              Add note
            </button>
          </Box>
        </div>
      </div>
    </div>
  );
}

/** Admin adds a reporter for an existing account (the account owner registers first). */
export function AddReporterForm() {
  const router = useRouter();
  const [f, setF] = useState({ email: "", fullName: "", phone: "", district: "", city: "", region: "", designation: "" });
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  async function save() {
    setErr(null);
    const r = await api<{ id: string }>("/admin/reporters", { body: f });
    if (!r.ok) return setErr(r.error);
    router.push(`/admin/reporters/${r.data.id}`);
  }
  if (!open)
    return (
      <button className={primary} onClick={() => setOpen(true)}>
        Add reporter
      </button>
    );
  return (
    <div className="w-full space-y-2 rounded border border-rule bg-paper p-3">
      <p className="text-sm text-ink2">The person must already have an account. After adding, upload their photograph, record verification and approve to issue the press ID.</p>
      <div className="grid gap-2 md:grid-cols-4">
        {(Object.keys(f) as (keyof typeof f)[]).map((k) => (
          <label key={k} className="text-xs font-bold capitalize">
            {k.replace(/([A-Z])/g, " $1")}
            <input className={`${field} mt-1`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </label>
        ))}
      </div>
      {err && <p className="text-sm text-accent">{err}</p>}
      <div className="flex gap-2">
        <button className={primary} onClick={save}>
          Add
        </button>
        <button className={btn} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
