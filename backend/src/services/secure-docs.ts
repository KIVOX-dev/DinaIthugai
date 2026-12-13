/**
 * Identity documents for reporter verification. Stored under a separate `secure/` prefix, encrypted with AES-256-GCM
 * when SECURE_DOC_KEY is set (required in production), never served by the media route, and only readable by the
 * owner or an admin with reporters.manage. Every admin read is audit-logged.
 */
import crypto from "node:crypto";
import { connectDB, oid } from "../db";
import { env, isProd } from "../env";
import { Counter, SecureDocument } from "../models";
import { can } from "../shared/permissions";
import { getStorage, getStorageFor } from "../storage";
import { plain } from "../text";
import { ServiceError, forbidden, notFound, type Principal } from "./common";
import { audit } from "./platform";

const MAX_MB = 10;

const TYPES: { mime: string; test: (b: Buffer) => boolean }[] = [
  { mime: "application/pdf", test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

function key(): Buffer | null {
  const raw = env().SECURE_DOC_KEY?.trim();
  if (!raw) return null;
  const k = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (k.length !== 32) throw new ServiceError("unavailable", "SECURE_DOC_KEY must be 32 bytes (64 hex characters or base64).");
  return k;
}

/** Keyed hash for identity numbers (duplicate detection without storing the number). */
export function hashIdentifier(value: string) {
  const k = key() ?? Buffer.from(env().CRON_SECRET ?? "dinaidhigai-dev-only");
  return crypto.createHmac("sha256", k).update(value.replace(/\s+/g, "").toUpperCase()).digest("hex");
}

export async function storeSecureDocument(ownerId: string, file: { buffer: Buffer; name?: string }, purpose: "identity" | "credential" = "identity") {
  await connectDB();
  const t = TYPES.find((x) => x.test(file.buffer));
  if (!t) throw new ServiceError("invalid", "Upload a PDF, JPEG, PNG or WebP file.", { file: "v.upload_type" });
  if (file.buffer.length > MAX_MB * 1048576) throw new ServiceError("invalid", `Documents may be at most ${MAX_MB} MB.`, { file: "v.upload_too_large" });
  const k = key();
  if (!k && isProd()) throw new ServiceError("unavailable", "Secure document storage is not configured on the server (SECURE_DOC_KEY).");
  let body = file.buffer;
  if (k) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv("aes-256-gcm", k, iv);
    const enc = Buffer.concat([c.update(file.buffer), c.final()]);
    body = Buffer.concat([iv, c.getAuthTag(), enc]); // [12 iv][16 tag][ciphertext]
  }
  const storage = getStorage();
  const objectKey = `secure/${crypto.randomBytes(20).toString("hex")}`;
  await storage.put(objectKey, body, "application/octet-stream");
  const doc = await SecureDocument.create({
    owner: ownerId,
    purpose,
    key: objectKey,
    storage: storage.kind,
    encrypted: !!k,
    mime: t.mime,
    size: file.buffer.length,
    originalName: file.name ? plain(file.name).slice(0, 200) : undefined,
    sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
  });
  return { id: String(doc._id), name: doc.originalName as string | undefined, mime: t.mime, size: file.buffer.length, purpose };
}

export async function readSecureDocument(actor: Principal, id: string, ip?: string) {
  await connectDB();
  const _id = oid(id);
  const d = _id && (await SecureDocument.findById(_id).lean());
  if (!d) throw notFound();
  const isOwner = String(d.owner) === actor.id;
  if (!isOwner && !can(actor, "reporters.manage")) throw forbidden();
  const obj = await getStorageFor(d.storage as "b2" | "local").get(d.key);
  if (!obj) throw notFound("The document file is missing.");
  let body = obj.body;
  if (d.encrypted) {
    const k = key();
    if (!k) throw new ServiceError("unavailable", "SECURE_DOC_KEY is missing: the document cannot be decrypted.");
    const decipher = crypto.createDecipheriv("aes-256-gcm", k, body.subarray(0, 12));
    decipher.setAuthTag(body.subarray(12, 28));
    body = Buffer.concat([decipher.update(body.subarray(28)), decipher.final()]);
  }
  if (!isOwner) await audit(actor, "reporter.document_view", { type: "secure_document", id }, { owner: String(d.owner) }, ip);
  return { body, mime: d.mime as string, name: (d.originalName as string | undefined) ?? `document-${id}` };
}

export async function deleteSecureDocument(id: unknown) {
  const d = await SecureDocument.findById(id).lean();
  if (!d) return;
  await getStorageFor(d.storage as "b2" | "local").delete(d.key).catch(() => undefined);
  await SecureDocument.deleteOne({ _id: d._id });
}

/** Atomic counter (press ID numbers, submission references). */
export async function nextSeq(counterKey: string) {
  await connectDB();
  const c = await Counter.findOneAndUpdate({ key: counterKey }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" }).lean();
  return c!.seq;
}
