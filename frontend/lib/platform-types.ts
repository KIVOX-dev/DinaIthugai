/** Shapes returned by the newsroom-expansion APIs (sources, moderation, reporters, press IDs, submissions, posters). */

export type Check = { ok: boolean; by?: string; at?: string; note?: string };

export type ModerationRow = {
  id: string;
  title: string;
  status: string;
  source: string;
  category?: string;
  submitter?: string;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
  publishedAt?: string;
  reference?: string;
  location?: string;
  publisher?: string;
  originalTitle?: string;
  aiStatus?: string;
  duplicates: number;
  photo: "none" | "attached" | "confirmed" | "no_image_ok";
  checks: { editorial: boolean; source: boolean; photoRights: boolean; publication: boolean };
};
export type ModerationList = { items: ModerationRow[]; total: number; page: number; pages: number };

export type ModerationStats = {
  totals: {
    incoming: number;
    externalAwaiting: number;
    reporterAwaiting: number;
    publicAwaiting: number;
    underVerification: number;
    awaitingInfo: number;
    approved: number;
    rejected: number;
    published: number;
    unpublished: number;
    aiFailed: number;
    duplicatesToReview: number;
  };
  bySource: Record<string, Record<string, number>>;
  publishers: { id: string; name: string }[];
  reporters: { id: string; name: string }[];
};

export type ModerationDetail = {
  id: string;
  source: string;
  status: string;
  reference?: string;
  external?: {
    publisher?: string;
    originalTitle?: string;
    originalUrl?: string;
    originalPublishedAt?: string;
    originalText: string;
    originalCategory?: string;
    originalLocation?: string;
    ai: { status: string; provider?: string; model?: string; attempts: number; error?: string; at?: string; cached: boolean };
    duplicates: { id: string; score: number; reason?: string; title: string; status?: string; source?: string }[];
    duplicateReviewed: boolean;
  };
  checks: { editorial: Check; source: Check; photoRights: Check; publication: Check };
  noImageApproved: boolean;
  photo?: {
    id: string;
    url: string;
    thumb: string;
    width?: number;
    height?: number;
    credit?: string;
    kind: string;
    origin?: string;
    rights: { source?: string; note?: string; confirmedAt?: string; confirmedBy?: string };
  };
  caption: { ta: string; en: string };
  attachments: { id: string; kind: string; name?: string; size: number; mime: string; url: string; thumb?: string }[];
  contributor?: { name?: string; phone?: string; email?: string; anonymous: boolean };
  submitter?: { id: string; name: string; email: string; phone?: string; role: string; accountStatus: string };
  reporterStanding?: { ok: boolean; message: string; application?: string; pressId?: string; number?: string };
  incident?: { date: string; time?: string };
  location?: string;
};

export type NewsSourceDTO = {
  id: string;
  key: string;
  name: string;
  publisher: string;
  kind: "dinamalar_html" | "rss";
  endpoint: string;
  host: string;
  sections: string[];
  defaultCategory: string;
  enabled: boolean;
  frequencyMinutes: number;
  perRun: number;
  licence: { status: "confirmed" | "unconfirmed"; reference: string; note: string };
  attribution: string;
  lastRunAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  lastResult?: { checked?: number; imported?: number; skipped?: number; duplicates?: number; failed?: number; aiFailed?: number; errors?: number };
  running: boolean;
  pending?: number;
};

export type ImportRunDTO = {
  id: string;
  trigger: string;
  startedAt: string;
  finishedAt?: string;
  ok?: boolean;
  checked: number;
  imported: number;
  skipped: number;
  duplicates: number;
  failed: number;
  aiFailed: number;
  errors: string[];
};

export type ApplicationStatus = "draft" | "submitted" | "pending_verification" | "under_review" | "info_required" | "approved" | "rejected" | "suspended";

export type ReporterApplication = {
  id: string;
  status: ApplicationStatus;
  fullName: string;
  photoUrl?: string;
  photoId?: string;
  dateOfBirth: string;
  fatherName: string;
  bloodGroup: string;
  phone: string;
  email: string;
  address: string;
  district: string;
  city: string;
  region: string;
  designation: string;
  idDocType: string;
  idNumberMasked: string;
  documents: { id: string; name: string; mime: string; size: number; purpose: string; uploadedAt: string }[];
  experience: string;
  credentials: string;
  declaration: boolean;
  submittedAt?: string;
  infoRequest?: string;
  decisionReason?: string;
  decidedAt?: string;
  verification?: { phoneVerified: boolean; emailVerified: boolean; identityVerified: boolean; duplicatesChecked: boolean; regionReviewed: boolean };
  notes?: { note: string; at: string; by: string }[];
};

export type PublicCardStatus = "VERIFIED_ACTIVE" | "EXPIRED" | "SUSPENDED" | "REVOKED" | "INVALID";

export type PressIdDTO = {
  id: string;
  number: string;
  status: string;
  effective: PublicCardStatus;
  designation?: string;
  region?: string;
  issuedAt: string;
  expiresAt: string;
  statusReason?: string;
  renewalRequested: boolean;
  lostReported: boolean;
  verifyUrl: string;
};

export type ApplicationListRow = {
  id: string;
  fullName: string;
  email?: string;
  phone?: string;
  district?: string;
  region?: string;
  designation?: string;
  status: ApplicationStatus;
  submittedAt?: string;
  pressId: { number: string; status: PublicCardStatus; expiresAt: string; renewalRequested: boolean; lost: boolean } | null;
};

export type ApplicationDetail = {
  application: ReporterApplication;
  user: { id: string; name: string; email: string; phone: string; role: string; accountStatus: string; emailVerified: boolean; createdAt: string } | null;
  pressIds: PressIdDTO[];
  duplicates: { kind: string; id: string; name?: string; status?: string; match: string }[];
  articles: number;
};

export type VerifyResult = {
  status: PublicCardStatus;
  statusText: { en: string; ta: string };
  organisation: { name: string; address?: string; phone?: string; website?: string; disclaimer: string; signatory: { name?: string; title?: string; image?: string } };
  reporter?: { name: string; photo?: string; number: string; designation?: string; region?: string; issuedAt: string; expiresAt: string };
  checkedAt: string;
};

export type ReporterDashboard = {
  name: string;
  application: { status: ApplicationStatus; infoRequest?: string; decisionReason?: string } | null;
  standing: { ok: boolean; message: string };
  pressId: { number: string; status: PublicCardStatus; expiresAt: string; issuedAt: string; renewalRequested: boolean } | null;
  stats: { total: number; pending: number; approved: number; published: number; rejected: number; drafts: number };
  recent: { id: string; title: string; status: string; updatedAt: string; note?: string; slug?: string }[];
};

export type MyPressId = {
  id: string;
  number: string;
  status: PublicCardStatus;
  designation?: string;
  region?: string;
  issuedAt: string;
  expiresAt: string;
  verifyUrl: string;
  renewalRequested: boolean;
  lostReported: boolean;
  name: string;
} | null;

export type ReportConfig = {
  enabled: boolean;
  allowAnonymous: boolean;
  requireContact: boolean;
  maxFiles: number;
  categories: { id: string; slug: string; name: { ta: string; en: string }; parent?: string }[];
};

export type Box = { x: number; y: number; w: number; h: number };
export type TextSlot = Box & { fontSize?: number; color?: string; align?: "left" | "centre" | "right"; weight?: "normal" | "bold"; maxLines?: number; enabled?: boolean };
export type PosterTemplateDTO = {
  id: string;
  name: string;
  format: "1:1" | "4:5" | "9:16";
  width: number;
  height: number;
  isDefault: boolean;
  configured: boolean;
  photoLayer: "below" | "above";
  layout: { photo?: Box & { fit?: "cover" | "contain" }; headline?: TextSlot; date?: TextSlot; category?: TextSlot; url?: TextSlot; qr?: Partial<Box> & { enabled?: boolean }; logo?: Partial<Box> & { enabled?: boolean } };
  imageUrl: string;
  thumb: string;
  updatedAt?: string;
};
export type PosterRow = { id: string; articleId?: string; title: string; articleUrl?: string; template: string; format: string; by: string; at: string; url: string; download: string };

export const CARD_STATUS_LABEL: Record<PublicCardStatus, { en: string; ta: string; tone: string }> = {
  VERIFIED_ACTIVE: { en: "VERIFIED – ACTIVE", ta: "சரிபார்க்கப்பட்டது – செயலில் உள்ளது", tone: "bg-ok text-white" },
  EXPIRED: { en: "EXPIRED", ta: "காலாவதியானது", tone: "bg-warn text-white" },
  SUSPENDED: { en: "SUSPENDED", ta: "இடைநீக்கம்", tone: "bg-accent text-white" },
  REVOKED: { en: "REVOKED", ta: "ரத்து செய்யப்பட்டது", tone: "bg-accent text-white" },
  INVALID: { en: "INVALID", ta: "செல்லாதது", tone: "bg-ink text-paper" },
};

export const APP_STATUS_LABEL: Record<ApplicationStatus, { en: string; ta: string }> = {
  draft: { en: "Draft", ta: "வரைவு" },
  submitted: { en: "Submitted", ta: "சமர்ப்பிக்கப்பட்டது" },
  pending_verification: { en: "Pending verification", ta: "சரிபார்ப்புக்குக் காத்திருக்கிறது" },
  under_review: { en: "Under review", ta: "பரிசீலனையில்" },
  info_required: { en: "Additional information required", ta: "கூடுதல் தகவல் தேவை" },
  approved: { en: "Approved", ta: "ஒப்புதல் அளிக்கப்பட்டது" },
  rejected: { en: "Rejected", ta: "நிராகரிக்கப்பட்டது" },
  suspended: { en: "Suspended", ta: "இடைநீக்கம்" },
};
