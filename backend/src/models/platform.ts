/* eslint-disable @typescript-eslint/no-explicit-any */
import mongoose, { Schema, type Model } from "mongoose";
import type { LooseDoc } from "./system";

function model<T>(name: string, schema: Schema<any>): Model<T> {
  return (mongoose.models[name] as unknown as Model<T>) || (mongoose.model(name, schema) as unknown as Model<T>);
}

/* ---------- atomic counters (press ID numbers, submission references) ---------- */
const counterSchema = new Schema<any>({ key: { type: String, required: true, unique: true }, seq: { type: Number, default: 0 } });
export const Counter = model<{ key: string; seq: number }>("Counter", counterSchema);

/* ---------- external news sources ---------- */
export const SOURCE_KINDS = ["dinamalar_html", "rss"] as const;
const newsSourceSchema = new Schema<any>(
  {
    key: { type: String, required: true, unique: true, lowercase: true, trim: true, match: /^[a-z0-9-]+$/ },
    name: { type: String, required: true, maxlength: 120 },
    publisher: { type: String, required: true, maxlength: 120 },
    kind: { type: String, enum: SOURCE_KINDS, required: true },
    endpoint: { type: String, required: true, maxlength: 500 }, // RSS feed URL, or the site origin for licensed HTML sections
    host: { type: String, maxlength: 200 }, // only articles on this host are fetched
    sections: { type: [String], default: [] }, // dinamalar_html: licensed section keys (category slugs)
    defaultCategory: { type: String, maxlength: 80 },
    enabled: { type: Boolean, default: false },
    frequencyMinutes: { type: Number, default: 360, min: 30, max: 10080 },
    perRun: { type: Number, default: 6, min: 1, max: 30 },
    licence: {
      status: { type: String, enum: ["confirmed", "unconfirmed"], default: "unconfirmed" },
      reference: { type: String, maxlength: 300 }, // agreement number / email reference
      note: { type: String, maxlength: 1000 },
    },
    attribution: { type: String, maxlength: 300 }, // e.g. "Source: Dinamalar"
    lastRunAt: Date,
    lastSuccessAt: Date,
    lastError: { type: String, maxlength: 500 },
    lastResult: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);
export type NewsSourceDoc = LooseDoc & {
  key: string;
  name: string;
  publisher: string;
  kind: (typeof SOURCE_KINDS)[number];
  endpoint: string;
  host?: string;
  sections: string[];
  defaultCategory?: string;
  enabled: boolean;
  frequencyMinutes: number;
  perRun: number;
  licence?: { status?: string; reference?: string; note?: string };
  attribution?: string;
  lastRunAt?: Date;
  lastSuccessAt?: Date;
  lastError?: string;
  lastResult?: unknown;
};
export const NewsSource = model<NewsSourceDoc>("NewsSource", newsSourceSchema);

const importRunSchema = new Schema<any>(
  {
    source: { type: Schema.Types.ObjectId, ref: "NewsSource", required: true },
    trigger: { type: String, enum: ["cron", "manual"], default: "cron" },
    startedAt: { type: Date, required: true },
    finishedAt: Date,
    checked: { type: Number, default: 0 },
    imported: { type: Number, default: 0 },
    skipped: { type: Number, default: 0 },
    duplicates: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    aiFailed: { type: Number, default: 0 },
    messages: { type: [String], default: [] }, // ("errors" is reserved by Mongoose)
    ok: Boolean,
  },
  { timestamps: false },
);
importRunSchema.index({ source: 1, startedAt: -1 });
importRunSchema.index({ startedAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });
export const ImportRun = model<LooseDoc>("ImportRun", importRunSchema);

/* ---------- reporter applications ---------- */
export const APPLICATION_STATUSES = ["draft", "submitted", "pending_verification", "under_review", "info_required", "approved", "rejected", "suspended"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const ID_DOC_TYPES = ["aadhaar", "voter_id", "driving_licence", "passport", "pan", "other"] as const;

const reporterApplicationSchema = new Schema<any>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    status: { type: String, enum: APPLICATION_STATUSES, default: "draft", index: true },
    fullName: { type: String, maxlength: 150 },
    photo: { type: Schema.Types.ObjectId, ref: "MediaAsset" }, // private until a press ID is issued
    dateOfBirth: Date,
    fatherName: { type: String, maxlength: 150 }, // printed on the back of the ID card
    bloodGroup: { type: String, maxlength: 5 },
    phone: { type: String, maxlength: 30 },
    email: { type: String, maxlength: 254 },
    address: { type: String, maxlength: 400 },
    district: { type: String, maxlength: 100 },
    city: { type: String, maxlength: 100 },
    region: { type: String, maxlength: 150 }, // assigned reporting region
    designation: { type: String, maxlength: 100 },
    idDocType: { type: String, enum: ID_DOC_TYPES },
    idNumberMasked: { type: String, maxlength: 30 }, // only the last 4 characters are kept readable
    idNumberHash: { type: String, select: false }, // HMAC/sha256, used to spot duplicate applicants
    documents: [{ type: Schema.Types.ObjectId, ref: "SecureDocument" }],
    experience: { type: String, maxlength: 3000 },
    credentials: { type: String, maxlength: 2000 },
    declaration: { type: Boolean, default: false },
    submittedAt: Date,
    infoRequest: { type: String, maxlength: 2000 }, // message shown to the applicant
    decisionReason: { type: String, maxlength: 2000 },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: Date,
    verification: {
      phoneVerified: { type: Boolean, default: false },
      emailVerified: { type: Boolean, default: false },
      identityVerified: { type: Boolean, default: false },
      duplicatesChecked: { type: Boolean, default: false },
      regionReviewed: { type: Boolean, default: false },
    },
    notes: [{ _id: false, by: { type: Schema.Types.ObjectId, ref: "User" }, note: { type: String, maxlength: 2000 }, at: { type: Date, default: Date.now } }],
    createdByAdmin: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
reporterApplicationSchema.index({ status: 1, submittedAt: 1 });
reporterApplicationSchema.index({ phone: 1 });
export const ReporterApplication = model<LooseDoc>("ReporterApplication", reporterApplicationSchema);

/* ---------- secure identity documents (never served by the public media route) ---------- */
const secureDocSchema = new Schema<any>(
  {
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    purpose: { type: String, enum: ["identity", "credential"], default: "identity" },
    key: { type: String, required: true, unique: true },
    storage: { type: String, enum: ["b2", "local"], required: true },
    encrypted: { type: Boolean, default: false },
    mime: { type: String, required: true },
    size: { type: Number, required: true },
    originalName: { type: String, maxlength: 200 },
    sha256: String,
  },
  { timestamps: true },
);
export const SecureDocument = model<LooseDoc>("SecureDocument", secureDocSchema);

/* ---------- press IDs ---------- */
export const PRESS_ID_STATUSES = ["active", "suspended", "revoked", "replaced"] as const;
const pressIdSchema = new Schema<any>(
  {
    reporter: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    application: { type: Schema.Types.ObjectId, ref: "ReporterApplication" },
    number: { type: String, required: true, index: true }, // DINA-2026-0001 (kept on replacement cards)
    token: { type: String, required: true, unique: true }, // random, unguessable; the QR code only carries this
    status: { type: String, enum: PRESS_ID_STATUSES, default: "active", index: true },
    designation: { type: String, maxlength: 100 },
    region: { type: String, maxlength: 150 },
    issuedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    issuedBy: { type: Schema.Types.ObjectId, ref: "User" },
    statusReason: { type: String, maxlength: 500 },
    statusChangedAt: Date,
    replacedBy: { type: Schema.Types.ObjectId, ref: "PressId" },
    renewalRequestedAt: Date,
    lostReportedAt: Date,
  },
  { timestamps: true },
);
export const PressId = model<LooseDoc>("PressId", pressIdSchema);

/* ---------- poster templates and generated posters ---------- */
export const POSTER_FORMATS = ["1:1", "4:5", "9:16"] as const;
const box = { x: Number, y: Number, w: Number, h: Number };
const cutout = new Schema<any>({ ...box, r: Number }, { _id: false }); // template parts that stay above the photograph
const textSlot = {
  ...box,
  rotate: Number, // -90 writes bottom-to-top
  valign: { type: String, enum: ["top", "middle"] },
  fontSize: Number,
  color: String,
  align: { type: String, enum: ["left", "centre", "right"] },
  weight: { type: String, enum: ["normal", "bold"] },
  maxLines: Number,
  enabled: { type: Boolean, default: false },
};
const posterTemplateSchema = new Schema<any>(
  {
    name: { type: String, required: true, maxlength: 120 },
    format: { type: String, enum: POSTER_FORMATS, required: true },
    image: { type: Schema.Types.ObjectId, ref: "MediaAsset", required: true }, // the uploaded template artwork
    width: Number,
    height: Number,
    isDefault: { type: Boolean, default: false },
    configured: { type: Boolean, default: false }, // false until an admin has mapped the template's real areas
    photoLayer: { type: String, enum: ["below", "above"], default: "below" }, // below = template has a transparent window
    layout: {
      photo: { ...box, fit: { type: String, enum: ["cover", "contain"], default: "cover" }, radius: Number, exclude: { type: [cutout], default: undefined } },
      headline: textSlot,
      date: textSlot,
      category: textSlot,
      url: textSlot,
      qr: { ...box, enabled: { type: Boolean, default: false } },
      logo: { ...box, enabled: { type: Boolean, default: false } },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
export const PosterTemplate = model<LooseDoc>("PosterTemplate", posterTemplateSchema);

const posterSchema = new Schema<any>(
  {
    article: { type: Schema.Types.ObjectId, ref: "Article", required: true, index: true },
    template: { type: Schema.Types.ObjectId, ref: "PosterTemplate", required: true },
    output: { type: Schema.Types.ObjectId, ref: "MediaAsset", required: true },
    format: String,
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);
posterSchema.index({ createdAt: -1 });
export const Poster = model<LooseDoc>("Poster", posterSchema);
