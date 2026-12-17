/** Reporter registration, admin cross-verification, digital press IDs and public QR verification. */
import crypto from "node:crypto";
import { z } from "zod";
import { connectDB, oid } from "../db";
import { env } from "../env";
import { Article, MediaAsset, PressId, ReporterApplication, SecureDocument, User, type LooseDoc } from "../models";
import { ServiceError, forbidden, invalid, notFound, type Principal } from "../services/common";
import { audit, enforceRateLimit, notify } from "../services/platform";
import { getSettings } from "../services/settings";
import { mediaUrl, uploadImage } from "../services/media";
import { deleteSecureDocument, hashIdentifier, nextSeq, storeSecureDocument } from "../services/secure-docs";
import { can, ROLE_RANK } from "../shared/permissions";
import { escapeRegex, plain } from "../text";
import type { ApplicationStatus } from "../models/platform";

const EDITABLE: ApplicationStatus[] = ["draft", "info_required", "rejected"];
const MAX_DOCS = 5;

/* ------------------------------------------ helpers ------------------------------------------ */

const needAdmin = (actor: Principal) => {
  if (!can(actor, "reporters.manage")) throw forbidden();
};

function newToken() {
  return crypto.randomBytes(32).toString("base64url"); // 43 chars, 256 bits: unguessable
}

export function verifyUrl(token: string) {
  const base = (env().VERIFY_BASE_URL || env().FRONTEND_URL || env().APP_URL).replace(/\/$/, "");
  return `${base}/verify/${token}`;
}

export async function formatPressNumber(format: string) {
  const year = new Date().getFullYear();
  // the sequence restarts each year only when the year is part of the number, otherwise numbers would repeat
  const seq = await nextSeq(format.includes("{YYYY}") ? `pressid:${year}` : "pressid");
  return format
    .replace(/\{YYYY\}/g, String(year))
    .replace(/\{SEQ(\d)?\}/g, (_, d) => String(seq).padStart(Number(d ?? 4), "0"));
}

/** Effective public status of a card, computed from the database at read time (never stored in the QR). */
export type PublicStatus = "VERIFIED_ACTIVE" | "EXPIRED" | "SUSPENDED" | "REVOKED" | "INVALID";
export function effectiveStatus(p: { status: string; expiresAt: Date } | null, reporter?: { accountStatus?: string } | null): PublicStatus {
  if (!p) return "INVALID";
  if (p.status === "revoked" || p.status === "replaced") return "REVOKED";
  if (p.status === "suspended" || (reporter && reporter.accountStatus !== "active")) return "SUSPENDED";
  if (p.expiresAt.getTime() < Date.now()) return "EXPIRED";
  return "VERIFIED_ACTIVE";
}

/** Whether a reporter may currently file stories (used by the article service and moderation). */
export async function reporterStanding(userId: string): Promise<{ ok: boolean; message: string; application?: string; pressId?: PublicStatus; number?: string }> {
  await connectDB();
  const [user, app, card] = await Promise.all([
    User.findById(userId).select("role accountStatus").lean(),
    ReporterApplication.findOne({ user: userId }).select("status").lean(),
    PressId.findOne({ reporter: userId, status: { $in: ["active", "suspended"] } }).sort({ issuedAt: -1 }).lean(),
  ]);
  if (!user || user.role !== "reporter") return { ok: false, message: "Not a verified reporter." };
  if (user.accountStatus !== "active") return { ok: false, message: "The reporter account is not active." };
  if (!app || app.status !== "approved") return { ok: false, message: app?.status === "suspended" ? "Reporter status is suspended." : "Reporter verification is not approved.", application: app?.status };
  const st = effectiveStatus(card as never, user);
  if (st !== "VERIFIED_ACTIVE") return { ok: false, message: st === "EXPIRED" ? "The press ID has expired. Request a renewal." : st === "INVALID" ? "No press ID has been issued yet." : `The press ID is ${st.toLowerCase()}.`, application: app.status, pressId: st };
  return { ok: true, message: "Active reporter", application: app.status, pressId: st, number: card?.number };
}

async function notifyReporterAdmins(title: string, link: string, dedupeKey: string) {
  const admins = await User.find({ accountStatus: "active", $or: [{ role: { $in: ["admin", "super_admin"] } }, { permissions: "reporters.manage" }] }).select("_id").limit(20).lean();
  await Promise.all(admins.map((u) => notify(String(u._id), { type: "reporter.application", title: { en: title, ta: title }, link, dedupeKey, email: false })));
}

const appDTO = (a: LooseDoc, docs: LooseDoc[] = [], forAdmin = false) => ({
  id: String(a._id),
  status: a.status as ApplicationStatus,
  fullName: a.fullName ?? "",
  photoUrl: a.photo ? mediaUrl(a.photo, "md") : undefined,
  photoId: a.photo ? String(a.photo) : undefined,
  dateOfBirth: a.dateOfBirth ? (a.dateOfBirth as Date).toISOString().slice(0, 10) : "",
  fatherName: a.fatherName ?? "",
  bloodGroup: a.bloodGroup ?? "",
  phone: a.phone ?? "",
  email: a.email ?? "",
  address: a.address ?? "",
  district: a.district ?? "",
  city: a.city ?? "",
  region: a.region ?? "",
  designation: a.designation ?? "",
  idDocType: a.idDocType ?? "",
  idNumberMasked: a.idNumberMasked ?? "",
  documents: docs.map((d) => ({ id: String(d._id), name: d.originalName ?? "document", mime: d.mime, size: d.size, purpose: d.purpose, uploadedAt: d.createdAt.toISOString() })),
  experience: a.experience ?? "",
  credentials: a.credentials ?? "",
  declaration: !!a.declaration,
  submittedAt: a.submittedAt?.toISOString(),
  infoRequest: a.infoRequest ?? undefined,
  decisionReason: a.decisionReason ?? undefined,
  decidedAt: a.decidedAt?.toISOString(),
  ...(forAdmin
    ? {
        verification: { phoneVerified: false, emailVerified: false, identityVerified: false, duplicatesChecked: false, regionReviewed: false, ...(a.verification ?? {}) },
        notes: (a.notes ?? []).map((n: { note: string; at: Date; by?: { name?: string } }) => ({ note: n.note, at: n.at.toISOString(), by: n.by?.name ?? "—" })),
      }
    : {}),
});

/* -------------------------------------- applicant side -------------------------------------- */

const appInput = z.object({
  fullName: z.string().trim().min(3, "v.required").max(150),
  dateOfBirth: z.string().trim().max(10).optional(),
  fatherName: z.string().trim().max(150).optional(),
  bloodGroup: z.enum(["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]).optional(),
  phone: z.string().trim().regex(/^\+?[0-9 ]{8,16}$/, "v.phone"),
  email: z.string().trim().email("v.email").max(254),
  address: z.string().trim().max(400).optional(),
  district: z.string().trim().min(2, "v.required").max(100),
  city: z.string().trim().min(2, "v.required").max(100),
  region: z.string().trim().min(2, "v.required").max(150),
  designation: z.string().trim().min(2, "v.required").max(100),
  idDocType: z.enum(["aadhaar", "voter_id", "driving_licence", "passport", "pan", "other"]),
  idNumber: z.string().trim().max(30).optional(), // only kept masked + hashed
  experience: z.string().trim().max(3000).optional(),
  credentials: z.string().trim().max(2000).optional(),
  declaration: z.boolean().default(false),
});

async function myApp(actor: Principal) {
  await connectDB();
  return ReporterApplication.findOne({ user: actor.id });
}

export async function getMyApplication(actor: Principal) {
  const a = await myApp(actor);
  if (!a) return { application: null };
  const docs = await SecureDocument.find({ _id: { $in: a.documents ?? [] } }).lean();
  return { application: appDTO(a.toObject() as LooseDoc, docs as LooseDoc[]) };
}

export async function saveMyApplication(actor: Principal, raw: unknown) {
  await connectDB();
  if (actor.status !== "active") throw forbidden();
  const parsed = appInput.safeParse(raw);
  if (!parsed.success) throw invalid("Please correct the highlighted fields.", Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), typeof i.message === "string" && i.message.startsWith("v.") ? i.message : "v.invalid"])));
  const d = parsed.data;
  let a = await myApp(actor);
  if (a && !EDITABLE.includes(a.status as ApplicationStatus)) throw new ServiceError("conflict", "Your application is being reviewed and can no longer be edited.");
  const dob = d.dateOfBirth && !isNaN(Date.parse(d.dateOfBirth)) ? new Date(d.dateOfBirth) : undefined;
  const fields: Record<string, unknown> = {
    fullName: plain(d.fullName),
    dateOfBirth: dob,
    fatherName: d.fatherName ? plain(d.fatherName) : undefined,
    bloodGroup: d.bloodGroup || undefined,
    phone: d.phone.replace(/\s+/g, ""),
    email: d.email.toLowerCase(),
    address: d.address ? plain(d.address) : undefined,
    district: plain(d.district),
    city: plain(d.city),
    region: plain(d.region),
    designation: plain(d.designation),
    idDocType: d.idDocType,
    experience: d.experience ? plain(d.experience) : undefined,
    credentials: d.credentials ? plain(d.credentials) : undefined,
    declaration: d.declaration,
  };
  if (d.idNumber) {
    const clean = d.idNumber.replace(/\s+/g, "");
    fields.idNumberMasked = `${"•".repeat(Math.max(0, clean.length - 4))}${clean.slice(-4)}`;
    fields.idNumberHash = hashIdentifier(clean);
  }
  if (!a) a = await ReporterApplication.create({ user: actor.id, status: "draft", ...fields });
  else {
    a.set(fields);
    if (a.status === "rejected") a.status = "draft"; // re-applying after a rejection starts a new draft
    await a.save();
  }
  await audit(actor, "reporter.application_save", { type: "reporter_application", id: String(a._id) });
  return getMyApplication(actor);
}

export async function uploadMyPhoto(actor: Principal, buffer: Buffer, name?: string) {
  const a = await myApp(actor);
  if (!a) throw invalid("Save your application details first.");
  if (!EDITABLE.includes(a.status as ApplicationStatus)) throw new ServiceError("conflict", "Your application can no longer be edited.");
  const media = await uploadImage(actor, { buffer, name });
  await MediaAsset.updateOne({ _id: media.id }, { $set: { "rights.source": "reporter", "rights.note": "Reporter profile photograph" } });
  a.photo = oid(media.id);
  await a.save();
  return { photoUrl: media.url };
}

export async function uploadMyDocument(actor: Principal, buffer: Buffer, name?: string, purpose: "identity" | "credential" = "identity") {
  const a = await myApp(actor);
  if (!a) throw invalid("Save your application details first.");
  if (!EDITABLE.includes(a.status as ApplicationStatus)) throw new ServiceError("conflict", "Your application can no longer be edited.");
  if ((a.documents ?? []).length >= MAX_DOCS) throw invalid(`At most ${MAX_DOCS} documents can be uploaded.`);
  await enforceRateLimit(`secure-doc:${actor.id}`, 20, 3600);
  const doc = await storeSecureDocument(actor.id, { buffer, name }, purpose);
  a.documents = [...(a.documents ?? []), oid(doc.id)];
  await a.save();
  return doc;
}

export async function removeMyDocument(actor: Principal, docId: string) {
  const a = await myApp(actor);
  if (!a || !EDITABLE.includes(a.status as ApplicationStatus)) throw forbidden();
  if (!(a.documents ?? []).map(String).includes(docId)) throw notFound();
  a.documents = (a.documents ?? []).filter((d: unknown) => String(d) !== docId);
  await a.save();
  await deleteSecureDocument(docId);
  return { ok: true };
}

export async function submitMyApplication(actor: Principal) {
  const a = await myApp(actor);
  if (!a) throw invalid("Fill in the application first.");
  if (!EDITABLE.includes(a.status as ApplicationStatus) || a.status === "rejected") throw new ServiceError("conflict", "This application has already been submitted.");
  if (!actor.emailVerified) throw forbidden("Verify your email address before applying.");
  const missing: Record<string, string> = {};
  for (const f of ["fullName", "phone", "email", "district", "city", "region", "designation", "idDocType"]) if (!a.get(f)) missing[f] = "v.required";
  if (!a.photo) missing.photo = "v.photo_required";
  if (!(a.documents ?? []).length) missing.documents = "v.document_required";
  if (!a.declaration) missing.declaration = "v.declaration";
  if (Object.keys(missing).length) throw invalid("Complete the missing parts of your application.", missing);
  const wasInfo = a.status === "info_required";
  a.status = "submitted";
  a.submittedAt = new Date();
  await a.save();
  await audit(actor, "reporter.application_submit", { type: "reporter_application", id: String(a._id) });
  await notifyReporterAdmins(wasInfo ? `Reporter application updated: ${a.fullName}` : `New reporter application: ${a.fullName}`, `/admin/reporters/${a._id}`, `reporter.app:${a._id}:${+a.submittedAt}`);
  return getMyApplication(actor);
}

/* ------------------------------------- reporter dashboard ------------------------------------- */

export async function reporterDashboard(actor: Principal) {
  await connectDB();
  const [app, card, counts, recent, standing] = await Promise.all([
    ReporterApplication.findOne({ user: actor.id }).lean(),
    PressId.findOne({ reporter: actor.id }).sort({ issuedAt: -1 }).lean(),
    Article.aggregate([{ $match: { submitter: oid(actor.id), source: "reporter", deletedAt: { $exists: false } } }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Article.find({ submitter: actor.id, source: "reporter", deletedAt: { $exists: false } }).sort({ updatedAt: -1 }).limit(8).select("title status updatedAt submission.reviewNote slug").lean(),
    reporterStanding(actor.id),
  ]);
  const c = Object.fromEntries(counts.map((x) => [x._id as string, x.n as number])) as Record<string, number>;
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  return {
    name: app?.fullName || actor.name,
    application: app ? { status: app.status, infoRequest: app.infoRequest ?? undefined, decisionReason: app.decisionReason ?? undefined } : null,
    standing,
    pressId: card ? { number: card.number, status: effectiveStatus(card as never), expiresAt: card.expiresAt.toISOString(), issuedAt: card.issuedAt.toISOString(), renewalRequested: !!card.renewalRequestedAt } : null,
    stats: {
      total,
      pending: (c.submitted ?? 0) + (c.in_review ?? 0) + (c.changes_requested ?? 0),
      approved: (c.approved ?? 0) + (c.scheduled ?? 0),
      published: c.published ?? 0,
      rejected: c.rejected ?? 0,
      drafts: c.draft ?? 0,
    },
    recent: recent.map((r) => ({ id: String(r._id), title: r.title?.ta || r.title?.en || "(untitled)", status: r.status, updatedAt: r.updatedAt.toISOString(), note: r.submission?.reviewNote ?? undefined, slug: r.slug?.ta ?? undefined })),
  };
}

export async function myPressId(actor: Principal) {
  await connectDB();
  const card = await PressId.findOne({ reporter: actor.id, status: { $ne: "replaced" } }).sort({ issuedAt: -1 }).lean();
  if (!card) return { pressId: null };
  const app = await ReporterApplication.findOne({ user: actor.id }).lean();
  return {
    pressId: {
      id: String(card._id),
      number: card.number,
      status: effectiveStatus(card as never),
      designation: card.designation,
      region: card.region,
      issuedAt: card.issuedAt.toISOString(),
      expiresAt: card.expiresAt.toISOString(),
      verifyUrl: verifyUrl(card.token),
      renewalRequested: !!card.renewalRequestedAt,
      lostReported: !!card.lostReportedAt,
      name: app?.fullName ?? actor.name,
    },
  };
}

export async function requestRenewal(actor: Principal) {
  await connectDB();
  const card = await PressId.findOne({ reporter: actor.id, status: { $in: ["active"] } }).sort({ issuedAt: -1 });
  if (!card) throw invalid("There is no active press ID to renew.");
  card.renewalRequestedAt = new Date();
  await card.save();
  await audit(actor, "pressid.renewal_requested", { type: "press_id", id: String(card._id) });
  await notifyReporterAdmins(`Press ID renewal requested: ${card.number}`, `/admin/reporters?press=renewal`, `pressid.renew:${card._id}:${new Date().toISOString().slice(0, 10)}`);
  return { ok: true };
}

/** Lost or compromised: the card is suspended at once (the QR shows SUSPENDED) until an admin issues a replacement. */
export async function reportLost(actor: Principal, note?: string) {
  await connectDB();
  const card = await PressId.findOne({ reporter: actor.id, status: "active" }).sort({ issuedAt: -1 });
  if (!card) throw invalid("There is no active press ID.");
  card.status = "suspended";
  card.lostReportedAt = new Date();
  card.statusReason = `Reported lost/compromised by the reporter${note ? `: ${plain(note).slice(0, 300)}` : ""}`;
  card.statusChangedAt = new Date();
  await card.save();
  await audit(actor, "pressid.reported_lost", { type: "press_id", id: String(card._id) });
  await notifyReporterAdmins(`Press ID reported lost: ${card.number}`, `/admin/reporters?press=lost`, `pressid.lost:${card._id}`);
  return { ok: true };
}

/* ---------------------------------------- admin side ---------------------------------------- */

export async function listApplications(actor: Principal, f: { status?: string; q?: string; page?: number; press?: string }) {
  needAdmin(actor);
  await connectDB();
  const filter: Record<string, unknown> = { status: { $ne: "draft" } };
  if (f.status) filter.status = f.status;
  if (f.q) {
    const rx = new RegExp(escapeRegex(f.q.slice(0, 80)), "i");
    filter.$or = [{ fullName: rx }, { email: rx }, { phone: rx }, { district: rx }, { region: rx }];
  }
  if (f.press === "renewal" || f.press === "lost") {
    const cards = await PressId.find(f.press === "renewal" ? { renewalRequestedAt: { $exists: true }, status: "active" } : { lostReportedAt: { $exists: true }, status: "suspended" }).select("reporter").lean();
    filter.user = { $in: cards.map((c) => c.reporter) };
    delete filter.status;
  }
  const page = Math.max(1, f.page ?? 1);
  const [rows, total, counts] = await Promise.all([
    ReporterApplication.find(filter).sort({ submittedAt: -1, updatedAt: -1 }).skip((page - 1) * 25).limit(25).lean(),
    ReporterApplication.countDocuments(filter),
    ReporterApplication.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
  ]);
  const cards = await PressId.find({ reporter: { $in: rows.map((r) => r.user) }, status: { $ne: "replaced" } }).sort({ issuedAt: -1 }).lean();
  return {
    items: rows.map((r) => {
      const card = cards.find((c) => String(c.reporter) === String(r.user));
      return {
        id: String(r._id),
        fullName: r.fullName ?? "(no name)",
        email: r.email,
        phone: r.phone,
        district: r.district,
        region: r.region,
        designation: r.designation,
        status: r.status,
        submittedAt: r.submittedAt?.toISOString(),
        pressId: card ? { number: card.number, status: effectiveStatus(card as never), expiresAt: card.expiresAt.toISOString(), renewalRequested: !!card.renewalRequestedAt, lost: !!card.lostReportedAt } : null,
      };
    }),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / 25)),
    counts: Object.fromEntries(counts.map((c) => [c._id as string, c.n as number])) as Record<string, number>,
  };
}

async function loadApp(id: string) {
  await connectDB();
  const _id = oid(id);
  const a = _id && (await ReporterApplication.findById(_id).select("+idNumberHash"));
  if (!a) throw notFound();
  return a;
}

/** Other accounts/applications sharing this applicant's phone, email, identity number or name. */
async function findDuplicateApplicants(a: LooseDoc) {
  const or: Record<string, unknown>[] = [];
  if (a.phone) or.push({ phone: a.phone });
  if (a.email) or.push({ email: a.email });
  if (a.idNumberHash) or.push({ idNumberHash: a.idNumberHash });
  if (a.fullName) or.push({ fullName: new RegExp(`^${escapeRegex(a.fullName)}$`, "i") });
  const apps = or.length ? await ReporterApplication.find({ _id: { $ne: a._id }, $or: or }).select("fullName email phone status +idNumberHash").limit(10).lean() : [];
  const users = await User.find({ _id: { $ne: a.user }, $or: [...(a.email ? [{ normalizedEmail: a.email }] : []), ...(a.phone ? [{ phone: a.phone }] : [])] }).select("name email phone role").limit(10).lean();
  return [
    ...apps.map((x) => ({
      kind: "application",
      id: String(x._id),
      name: x.fullName,
      status: x.status,
      match: [x.phone === a.phone && "phone", x.email === a.email && "email", a.idNumberHash && x.idNumberHash === a.idNumberHash && "identity number", (x.fullName ?? "").toLowerCase() === (a.fullName ?? "").toLowerCase() && "name"].filter(Boolean).join(", "),
    })),
    ...users.map((u) => ({ kind: "account", id: String(u._id), name: u.name, status: u.role, match: [u.email === a.email && "email", u.phone === a.phone && "phone"].filter(Boolean).join(", ") })),
  ];
}

const cardDTO = (c: LooseDoc) => ({
  id: String(c._id),
  number: c.number,
  status: c.status,
  effective: effectiveStatus(c as never),
  designation: c.designation,
  region: c.region,
  issuedAt: c.issuedAt.toISOString(),
  expiresAt: c.expiresAt.toISOString(),
  statusReason: c.statusReason ?? undefined,
  renewalRequested: !!c.renewalRequestedAt,
  lostReported: !!c.lostReportedAt,
  verifyUrl: verifyUrl(c.token),
});

export async function getApplicationDetail(actor: Principal, id: string) {
  needAdmin(actor);
  const a = await loadApp(id);
  await a.populate("notes.by", "name");
  const obj = a.toObject() as LooseDoc;
  const [docs, user, cards, duplicates, articles] = await Promise.all([
    SecureDocument.find({ _id: { $in: a.documents ?? [] } }).lean(),
    User.findById(a.user).select("name email phone role accountStatus emailVerifiedAt createdAt").lean(),
    PressId.find({ reporter: a.user }).sort({ issuedAt: -1 }).lean(),
    findDuplicateApplicants(obj),
    Article.countDocuments({ submitter: a.user, source: "reporter", deletedAt: { $exists: false } }),
  ]);
  await audit(actor, "reporter.application_view", { type: "reporter_application", id });
  return {
    application: appDTO(obj, docs as LooseDoc[], true),
    user: user ? { id: String(user._id), name: user.name, email: user.email, phone: user.phone, role: user.role, accountStatus: user.accountStatus, emailVerified: !!user.emailVerifiedAt, createdAt: user.createdAt.toISOString() } : null,
    pressIds: cards.map((c) => cardDTO(c as LooseDoc)),
    duplicates,
    articles,
  };
}

const actionInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start_review") }),
  z.object({ action: z.literal("pending_verification") }),
  z.object({ action: z.literal("request_info"), message: z.string().trim().min(5).max(2000) }),
  z.object({ action: z.literal("approve"), designation: z.string().trim().max(100).optional(), region: z.string().trim().max(150).optional() }),
  z.object({ action: z.literal("reject"), reason: z.string().trim().min(5).max(2000) }),
  z.object({ action: z.literal("suspend"), reason: z.string().trim().min(5).max(2000) }),
  z.object({ action: z.literal("reactivate") }),
]);

const ALLOWED_FROM: Record<string, ApplicationStatus[]> = {
  start_review: ["submitted", "pending_verification", "info_required"],
  pending_verification: ["submitted", "under_review"],
  request_info: ["submitted", "pending_verification", "under_review"],
  approve: ["submitted", "pending_verification", "under_review"],
  reject: ["submitted", "pending_verification", "under_review", "info_required"],
  suspend: ["approved"],
  reactivate: ["suspended"],
};

export async function applicationAction(actor: Principal, id: string, raw: unknown) {
  needAdmin(actor);
  const d = actionInput.parse(raw);
  const a = await loadApp(id);
  if (!ALLOWED_FROM[d.action].includes(a.status as ApplicationStatus)) throw new ServiceError("conflict", `Cannot ${d.action.replace("_", " ")} an application that is "${a.status}".`);
  const now = new Date();
  const userId = String(a.user);
  let title = "";
  switch (d.action) {
    case "start_review":
      a.status = "under_review";
      break;
    case "pending_verification":
      a.status = "pending_verification";
      break;
    case "request_info":
      a.status = "info_required";
      a.infoRequest = plain(d.message);
      title = "More information is needed for your reporter application";
      break;
    case "approve": {
      const v = a.verification ?? {};
      // Uploading documents is never enough on its own: identity and duplicate checks must be recorded by an admin.
      if (!v.identityVerified || !v.duplicatesChecked || !(v.phoneVerified || v.emailVerified)) {
        throw invalid("Record the identity check, duplicate check and a contact (phone or email) verification before approving.");
      }
      if (!a.photo) throw invalid("The applicant has no profile photograph.");
      if (d.designation) a.designation = plain(d.designation);
      if (d.region) a.region = plain(d.region);
      a.status = "approved";
      a.decidedBy = oid(actor.id);
      a.decidedAt = now;
      a.decisionReason = undefined;
      a.infoRequest = undefined;
      const u = await User.findById(userId);
      if (u && ROLE_RANK[u.role as keyof typeof ROLE_RANK] < ROLE_RANK.reporter) {
        u.role = "reporter";
        await u.save();
      }
      title = "Your reporter application was approved";
      break;
    }
    case "reject":
      a.status = "rejected";
      a.decisionReason = plain(d.reason);
      a.decidedBy = oid(actor.id);
      a.decidedAt = now;
      title = "Your reporter application was not approved";
      break;
    case "suspend":
      a.status = "suspended";
      a.decisionReason = plain(d.reason);
      await PressId.updateMany({ reporter: userId, status: "active" }, { $set: { status: "suspended", statusReason: `Reporter suspended: ${plain(d.reason)}`, statusChangedAt: now } });
      title = "Your reporter status has been suspended";
      break;
    case "reactivate":
      a.status = "approved";
      a.decisionReason = undefined;
      // only cards suspended because of the reporter suspension come back; revoked cards never do
      await PressId.updateMany({ reporter: userId, status: "suspended", lostReportedAt: { $exists: false }, statusReason: /^Reporter suspended/ }, { $set: { status: "active", statusReason: "Reactivated", statusChangedAt: now } });
      title = "Your reporter status has been reactivated";
      break;
  }
  await a.save();
  if (d.action === "approve" && !(await PressId.exists({ reporter: userId, status: { $in: ["active", "suspended"] } }))) await issuePressIdFor(actor, a);
  await audit(actor, `reporter.${d.action}`, { type: "reporter_application", id }, { status: a.status });
  if (title) await notify(userId, { type: `reporter.${d.action}`, title: { en: title, ta: title }, body: d.action === "request_info" ? { en: d.message, ta: d.message } : undefined, link: "/ta/reporter", critical: true });
  return { status: a.status };
}

const verificationInput = z.object({
  phoneVerified: z.boolean().optional(),
  emailVerified: z.boolean().optional(),
  identityVerified: z.boolean().optional(),
  duplicatesChecked: z.boolean().optional(),
  regionReviewed: z.boolean().optional(),
});

export async function setVerification(actor: Principal, id: string, raw: unknown) {
  needAdmin(actor);
  const patch = verificationInput.parse(raw);
  const a = await loadApp(id);
  for (const [k, v] of Object.entries(patch)) a.set(`verification.${k}`, v);
  await a.save();
  await audit(actor, "reporter.verification", { type: "reporter_application", id }, patch);
  return { ok: true };
}

export async function addApplicationNote(actor: Principal, id: string, note: string) {
  needAdmin(actor);
  const text = plain(note).slice(0, 2000);
  if (text.length < 2) throw invalid("Write a note.");
  const a = await loadApp(id);
  a.notes = [...(a.notes ?? []), { by: oid(actor.id), note: text, at: new Date() }];
  await a.save();
  await audit(actor, "reporter.note", { type: "reporter_application", id });
  return { ok: true };
}

const editInput = z.object({
  fullName: z.string().trim().min(3).max(150).optional(),
  phone: z.string().trim().max(30).optional(),
  district: z.string().trim().max(100).optional(),
  city: z.string().trim().max(100).optional(),
  region: z.string().trim().max(150).optional(),
  designation: z.string().trim().max(100).optional(),
  fatherName: z.string().trim().max(150).optional(),
  bloodGroup: z.string().trim().max(5).optional(),
  address: z.string().trim().max(400).optional(),
});

export async function editReporter(actor: Principal, id: string, raw: unknown) {
  needAdmin(actor);
  const patch = editInput.parse(raw);
  const a = await loadApp(id);
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) a.set(k, plain(v));
  await a.save();
  // keep the active card's printed details in step
  if (patch.designation || patch.region) await PressId.updateMany({ reporter: a.user, status: "active" }, { $set: { ...(patch.designation ? { designation: plain(patch.designation) } : {}), ...(patch.region ? { region: plain(patch.region) } : {}) } });
  await audit(actor, "reporter.edit", { type: "reporter_application", id }, { fields: Object.keys(patch) });
  return { ok: true };
}

/** Admin adds a reporter directly for an existing account (e.g. a staff photographer). Still needs a photo for the card. */
export async function addReporter(actor: Principal, raw: unknown) {
  needAdmin(actor);
  const d = z
    .object({ email: z.string().trim().email(), fullName: z.string().trim().min(3).max(150), phone: z.string().trim().max(30), district: z.string().trim().min(2).max(100), city: z.string().trim().min(2).max(100), region: z.string().trim().min(2).max(150), designation: z.string().trim().min(2).max(100) })
    .parse(raw);
  await connectDB();
  const u = await User.findOne({ normalizedEmail: d.email.toLowerCase() });
  if (!u) throw invalid("No account uses that email. Ask the reporter to register first.", { email: "v.not_found" });
  if (await ReporterApplication.exists({ user: u._id })) throw invalid("This account already has a reporter application. Open it from the list.", { email: "v.taken" });
  const a = await ReporterApplication.create({
    user: u._id,
    status: "under_review",
    fullName: plain(d.fullName),
    phone: d.phone,
    email: d.email.toLowerCase(),
    district: plain(d.district),
    city: plain(d.city),
    region: plain(d.region),
    designation: plain(d.designation),
    declaration: true,
    submittedAt: new Date(),
    createdByAdmin: actor.id,
  });
  await audit(actor, "reporter.add", { type: "reporter_application", id: String(a._id) }, { user: String(u._id) });
  return { id: String(a._id) };
}

/** Admin uploads the reporter's photograph (for reporters added by an admin, or to replace a poor photo). */
export async function adminUploadPhoto(actor: Principal, id: string, buffer: Buffer, name?: string) {
  needAdmin(actor);
  const a = await loadApp(id);
  const media = await uploadImage(actor, { buffer, name });
  await MediaAsset.updateOne({ _id: media.id }, { $set: { owner: a.user, "rights.source": "reporter", "rights.note": "Reporter profile photograph" } });
  a.photo = oid(media.id);
  await a.save();
  // the verification page shows the photo of an issued card
  if (await PressId.exists({ reporter: a.user })) await MediaAsset.updateOne({ _id: media.id }, { $set: { visibility: "public" } });
  await audit(actor, "reporter.photo", { type: "reporter_application", id });
  return { photoUrl: media.url };
}

/* ------------------------------------------ press IDs ------------------------------------------ */

async function issuePressIdFor(actor: Principal, a: LooseDoc, keepNumber?: string) {
  const s = await getSettings();
  const months = s.pressCard?.validityMonths ?? 12;
  const now = new Date();
  const expires = new Date(now);
  expires.setMonth(expires.getMonth() + months);
  const card = await PressId.create({
    reporter: a.user,
    application: a._id,
    number: keepNumber ?? (await formatPressNumber(s.pressCard?.numberFormat || "DI{SEQ4}")),
    token: newToken(),
    status: "active",
    designation: a.designation,
    region: a.region,
    issuedAt: now,
    expiresAt: expires,
    issuedBy: actor.id,
  });
  if (a.photo) await MediaAsset.updateOne({ _id: a.photo }, { $set: { visibility: "public" } }); // shown on the public verification page
  await audit(actor, "pressid.issue", { type: "press_id", id: String(card._id) }, { number: card.number });
  await notify(String(a.user), { type: "pressid.issued", title: { en: `Your press ID ${card.number} is ready`, ta: `உங்கள் பத்திரிகை அடையாள அட்டை ${card.number} தயார்` }, link: "/ta/reporter/press-id", critical: true });
  return card;
}

async function loadCard(id: string) {
  await connectDB();
  const _id = oid(id);
  const c = _id && (await PressId.findById(_id));
  if (!c) throw notFound();
  return c;
}

const cardAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("issue"), applicationId: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.object({ action: z.literal("renew"), id: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.object({ action: z.literal("suspend"), id: z.string().regex(/^[a-f0-9]{24}$/), reason: z.string().trim().min(5).max(500) }),
  z.object({ action: z.literal("unsuspend"), id: z.string().regex(/^[a-f0-9]{24}$/) }),
  z.object({ action: z.literal("revoke"), id: z.string().regex(/^[a-f0-9]{24}$/), reason: z.string().trim().min(5).max(500) }),
  z.object({ action: z.literal("replace"), id: z.string().regex(/^[a-f0-9]{24}$/), reason: z.string().trim().min(5).max(500) }),
]);

export async function pressIdAction(actor: Principal, raw: unknown) {
  needAdmin(actor);
  const d = cardAction.parse(raw);
  const now = new Date();
  if (d.action === "issue") {
    const a = await loadApp(d.applicationId);
    if (a.status !== "approved") throw invalid("Only approved reporters can be issued a press ID.");
    if (!a.photo) throw invalid("Upload the reporter's photograph first.");
    if (await PressId.exists({ reporter: a.user, status: { $in: ["active", "suspended"] } })) throw new ServiceError("conflict", "This reporter already has a press ID. Renew or replace it instead.");
    const card = await issuePressIdFor(actor, a.toObject() as LooseDoc);
    return cardDTO(card.toObject() as LooseDoc);
  }
  const c = await loadCard(d.id);
  if (c.status === "revoked" || c.status === "replaced") throw new ServiceError("conflict", "A revoked or replaced press ID can never be reactivated. Issue a new one.");
  switch (d.action) {
    case "renew": {
      if (c.status !== "active") throw new ServiceError("conflict", "Only an active press ID can be renewed.");
      const s = await getSettings();
      const from = new Date(Math.max(Date.now(), c.expiresAt.getTime()));
      from.setMonth(from.getMonth() + (s.pressCard?.validityMonths ?? 12));
      c.expiresAt = from;
      c.renewalRequestedAt = undefined;
      break;
    }
    case "suspend":
      c.status = "suspended";
      c.statusReason = plain(d.reason);
      break;
    case "unsuspend": {
      if (c.status !== "suspended") throw new ServiceError("conflict", "This press ID is not suspended.");
      const app = await ReporterApplication.findOne({ user: c.reporter }).select("status").lean();
      if (app?.status !== "approved") throw new ServiceError("conflict", "Reactivate the reporter first.");
      if (c.lostReportedAt) throw new ServiceError("conflict", "This card was reported lost. Issue a replacement instead.");
      c.status = "active";
      c.statusReason = "Suspension lifted";
      break;
    }
    case "revoke":
      c.status = "revoked";
      c.statusReason = plain(d.reason);
      break;
    case "replace": {
      // the old token stops working for good; the reporter keeps their number on a fresh card
      const a = await ReporterApplication.findById(c.application ?? undefined).lean() ?? (await ReporterApplication.findOne({ user: c.reporter }).lean());
      if (!a || a.status !== "approved") throw new ServiceError("conflict", "The reporter must be approved to receive a replacement card.");
      c.status = "replaced";
      c.statusReason = `Replaced: ${plain(d.reason)}`;
      c.statusChangedAt = now;
      await c.save();
      const fresh = await issuePressIdFor(actor, a as LooseDoc, c.number);
      c.replacedBy = fresh._id;
      await c.save();
      await audit(actor, "pressid.replace", { type: "press_id", id: String(c._id) }, { replacement: String(fresh._id) });
      return cardDTO(fresh.toObject() as LooseDoc);
    }
  }
  c.statusChangedAt = now;
  await c.save();
  await audit(actor, `pressid.${d.action}`, { type: "press_id", id: String(c._id) }, { number: c.number });
  if (d.action !== "renew") await notify(String(c.reporter), { type: `pressid.${d.action}`, title: { en: `Your press ID ${c.number}: ${d.action === "unsuspend" ? "reactivated" : d.action + "d"}`, ta: `உங்கள் பத்திரிகை அடையாள அட்டை ${c.number}: நிலை மாற்றம்` }, link: "/ta/reporter/press-id", critical: true });
  return cardDTO(c.toObject() as LooseDoc);
}

/* ------------------------------------ public verification ------------------------------------ */

const STATUS_TEXT: Record<PublicStatus, { en: string; ta: string }> = {
  VERIFIED_ACTIVE: { en: "VERIFIED – ACTIVE", ta: "சரிபார்க்கப்பட்டது – செயலில் உள்ளது" },
  EXPIRED: { en: "EXPIRED", ta: "காலாவதியானது" },
  SUSPENDED: { en: "SUSPENDED", ta: "இடைநீக்கம் செய்யப்பட்டது" },
  REVOKED: { en: "REVOKED", ta: "ரத்து செய்யப்பட்டது" },
  INVALID: { en: "INVALID", ta: "செல்லாதது" },
};

/** Anyone can check a card: always the live status from the database. Exposes only what is printed on the card. */
export async function verifyPressId(token: string, ip?: string) {
  await connectDB();
  if (ip) await enforceRateLimit(`verify:${ip}`, 60, 60);
  const s = await getSettings();
  const pc = s.pressCard;
  const org = {
    name: pc?.orgName || "DINAIDHIGAI",
    address: pc?.orgAddress || undefined,
    phone: pc?.orgPhone || undefined,
    website: pc?.orgWebsite || undefined,
    disclaimer: pc?.disclaimer ?? "",
    signatory: { name: pc?.signatoryName || undefined, title: pc?.signatoryTitle || undefined, image: pc?.signatoryMediaId ? mediaUrl(pc.signatoryMediaId, "md") : undefined },
  };
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token);
  const card = valid ? await PressId.findOne({ token }).lean() : null;
  if (!card) return { status: "INVALID" as PublicStatus, statusText: STATUS_TEXT.INVALID, organisation: org, checkedAt: new Date().toISOString() };
  const [user, app] = await Promise.all([User.findById(card.reporter).select("accountStatus").lean(), ReporterApplication.findOne({ user: card.reporter }).select("fullName photo").lean()]);
  const status = effectiveStatus(card as never, user);
  return {
    status,
    statusText: STATUS_TEXT[status],
    organisation: org,
    reporter: {
      name: app?.fullName ?? "—",
      photo: app?.photo ? mediaUrl(app.photo, "md") : undefined,
      number: card.number,
      designation: card.designation,
      region: card.region,
      issuedAt: card.issuedAt.toISOString(),
      expiresAt: card.expiresAt.toISOString(),
    },
    checkedAt: new Date().toISOString(),
  };
}

/** Data for rendering a card (admin, or the reporter for their own card). */
export async function cardRenderData(actor: Principal, cardId?: string) {
  await connectDB();
  const card = cardId ? await PressId.findById(oid(cardId)).lean() : await PressId.findOne({ reporter: actor.id, status: { $nin: ["replaced", "revoked"] } }).sort({ issuedAt: -1 }).lean();
  if (!card) throw notFound("No press ID found.");
  if (String(card.reporter) !== actor.id && !can(actor, "reporters.manage")) throw forbidden();
  if (card.status === "replaced" || card.status === "revoked") throw new ServiceError("conflict", "This card is no longer valid and cannot be downloaded.");
  const [app, settings] = await Promise.all([ReporterApplication.findOne({ user: card.reporter }).lean(), getSettings()]);
  return { card, app, settings: settings.pressCard, verify: verifyUrl(card.token), status: effectiveStatus(card as never) };
}
