/** External news source management: admin-configured sources, scheduled runs and run history. */
import { z } from "zod";
import { connectDB, oid } from "../db";
import { Article, ImportRun, NewsSource, User, type NewsSourceDoc } from "../models";
import { toPrincipal } from "../services/auth";
import { ServiceError, forbidden, invalid, notFound, type Principal } from "../services/common";
import { audit } from "../services/platform";
import { can } from "../shared/permissions";
import { plain } from "../text";
import { env } from "../env";
import { SECTIONS, licensedDefaults, runDinamalarSource, type RunCtx } from "./dinamalar";
import { PARTNERS, runRssSource } from "./partners";
import { ingestExternal, newRunState, reportAiFailures } from "./pipeline";

const PUBLISHERS: Record<string, string> = {
  hindutamil: "இந்து தமிழ் திசை",
  timesnow: "Times Now Tamil",
  indianexpress: "Indian Express Tamil",
  economictimes: "Economic Times Tamil",
};

/**
 * Creates the source records once, from the integrations that existed before source management.
 * Dinamalar starts enabled with its licence on record (the importer was written under that agreement). The RSS
 * publishers start DISABLED with an unconfirmed licence: an admin must record the agreement before enabling them.
 */
export async function seedDefaultSources() {
  await connectDB();
  if (!(await NewsSource.exists({ key: "dinamalar" }))) {
    await NewsSource.create({
      key: "dinamalar",
      name: "Dinamalar district & section news",
      publisher: "தினமலர் (Dinamalar)",
      kind: "dinamalar_html",
      endpoint: "https://www.dinamalar.com",
      host: "www.dinamalar.com",
      sections: licensedDefaults(),
      enabled: true,
      frequencyMinutes: 360,
      perRun: 1,
      licence: { status: "confirmed", note: "Imported with Dinamalar's permission for the listed sections (recorded in the original importer). Add the agreement reference." },
      attribution: "செய்தி ஆதாரம்: தினமலர்",
    }).catch(() => undefined);
  }
  const envEnabled = new Set(env().PARTNER_SOURCES.split(",").map((s) => s.trim()));
  for (const p of PARTNERS) {
    if (await NewsSource.exists({ key: p.key })) continue;
    await NewsSource.create({
      key: p.key,
      name: `${PUBLISHERS[p.key] ?? p.key} RSS`,
      publisher: PUBLISHERS[p.key] ?? p.key,
      kind: "rss",
      endpoint: p.feed,
      host: p.host,
      defaultCategory: p.defaultCategory,
      enabled: false,
      frequencyMinutes: 360,
      perRun: env().PARTNER_PER_RUN,
      licence: {
        status: "unconfirmed",
        note: envEnabled.has(p.key) ? "Was enabled before source management existed. Record the publisher's permission, then enable." : undefined,
      },
      attribution: `செய்தி ஆதாரம்: ${PUBLISHERS[p.key] ?? p.key}`,
    }).catch(() => undefined);
  }
}

/* ------------------------------------- admin CRUD ------------------------------------- */

const sourceInput = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/, "v.invalid"),
  name: z.string().trim().min(2).max(120),
  publisher: z.string().trim().min(2).max(120),
  kind: z.enum(["dinamalar_html", "rss"]),
  endpoint: z.string().trim().url().max(500),
  host: z.string().trim().max(200).optional(),
  sections: z.array(z.string().trim().max(80)).max(40).default([]),
  defaultCategory: z.string().trim().max(80).optional(),
  enabled: z.boolean().default(false),
  frequencyMinutes: z.coerce.number().int().min(30).max(10080).default(360),
  perRun: z.coerce.number().int().min(1).max(30).default(6),
  licence: z.object({ status: z.enum(["confirmed", "unconfirmed"]).default("unconfirmed"), reference: z.string().trim().max(300).optional(), note: z.string().trim().max(1000).optional() }).default({ status: "unconfirmed" }),
  attribution: z.string().trim().max(300).optional(),
});

const need = (actor: Principal) => {
  if (!can(actor, "sources.manage")) throw forbidden();
};

export const toSourceDTO = (s: NewsSourceDoc) => ({
  id: String(s._id),
  key: s.key,
  name: s.name,
  publisher: s.publisher,
  kind: s.kind,
  endpoint: s.endpoint,
  host: s.host ?? "",
  sections: s.sections ?? [],
  defaultCategory: s.defaultCategory ?? "",
  enabled: !!s.enabled,
  frequencyMinutes: s.frequencyMinutes,
  perRun: s.perRun,
  licence: { status: s.licence?.status ?? "unconfirmed", reference: s.licence?.reference ?? "", note: s.licence?.note ?? "" },
  attribution: s.attribution ?? "",
  lastRunAt: s.lastRunAt?.toISOString(),
  lastSuccessAt: s.lastSuccessAt?.toISOString(),
  lastError: s.lastError ?? undefined,
  lastResult: s.lastResult ?? undefined,
  running: running.has(String(s._id)),
});

export async function listSources(actor: Principal) {
  need(actor);
  await seedDefaultSources();
  const items = await NewsSource.find().sort({ name: 1 }).lean();
  const counts = await Article.aggregate([
    { $match: { source: "external", deletedAt: { $exists: false }, status: { $in: ["submitted", "in_review", "changes_requested"] } } },
    { $group: { _id: "$external.newsSource", n: { $sum: 1 } } },
  ]);
  const pending = Object.fromEntries(counts.map((c) => [String(c._id), c.n as number]));
  return {
    items: items.map((s) => ({ ...toSourceDTO(s as NewsSourceDoc), pending: pending[String(s._id)] ?? 0 })),
    dinamalarSections: SECTIONS.map((s) => ({ key: s.category, name: s.name.en })),
  };
}

export async function getSource(actor: Principal, id: string) {
  need(actor);
  const _id = oid(id);
  const s = _id && (await NewsSource.findById(_id).lean());
  if (!s) throw notFound();
  const runs = await ImportRun.find({ source: s._id }).sort({ startedAt: -1 }).limit(30).lean();
  return {
    source: toSourceDTO(s as NewsSourceDoc),
    runs: runs.map((r) => ({
      id: String(r._id),
      trigger: r.trigger,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString(),
      ok: r.ok,
      checked: r.checked,
      imported: r.imported,
      skipped: r.skipped,
      duplicates: r.duplicates,
      failed: r.failed,
      aiFailed: r.aiFailed,
      errors: ((r.messages as string[] | undefined) ?? []).slice(0, 20),
    })),
  };
}

export async function saveSource(actor: Principal, id: string | null, raw: unknown) {
  need(actor);
  await connectDB();
  const parsed = sourceInput.safeParse(raw);
  if (!parsed.success) throw invalid("Please correct the highlighted fields.", Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), "v.invalid"])));
  const d = parsed.data;
  // Authorised access only: a source cannot run until an admin records the publisher's permission.
  if (d.enabled && d.licence.status !== "confirmed") throw invalid("Record the publisher's licence or permission before enabling this source.", { "licence.status": "v.licence_required" });
  if (d.kind === "dinamalar_html") {
    const known = new Set(SECTIONS.map((s) => s.category));
    d.sections = d.sections.filter((s) => known.has(s));
  }
  const fields = {
    ...d,
    name: plain(d.name),
    publisher: plain(d.publisher),
    attribution: d.attribution ? plain(d.attribution) : undefined,
    licence: { status: d.licence.status, reference: d.licence.reference ? plain(d.licence.reference) : undefined, note: d.licence.note ? plain(d.licence.note) : undefined },
  };
  let doc;
  if (id) {
    const _id = oid(id);
    doc = _id && (await NewsSource.findByIdAndUpdate(_id, { $set: fields }, { returnDocument: "after" }));
    if (!doc) throw notFound();
  } else {
    try {
      doc = await NewsSource.create(fields);
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw invalid("A source with that key already exists.", { key: "v.taken" });
      throw e;
    }
  }
  await audit(actor, id ? "source.update" : "source.create", { type: "news_source", id: String(doc._id) }, { enabled: d.enabled, licence: d.licence.status });
  return toSourceDTO(doc.toObject() as NewsSourceDoc);
}

export async function deleteSource(actor: Principal, id: string) {
  need(actor);
  const _id = oid(id);
  if (!_id) throw notFound();
  if (await Article.exists({ "external.newsSource": _id, deletedAt: { $exists: false } })) {
    throw new ServiceError("conflict", "Articles from this source still exist. Disable the source instead.");
  }
  await NewsSource.deleteOne({ _id });
  await ImportRun.deleteMany({ source: _id });
  await audit(actor, "source.delete", { type: "news_source", id });
}

/* --------------------------------------- runner --------------------------------------- */

const running = new Set<string>();

async function systemActor() {
  const adminDoc = await User.findOne({ role: { $in: ["admin", "super_admin"] }, accountStatus: "active" }).sort({ createdAt: 1 });
  if (!adminDoc) throw new Error("No active admin account to attribute imported articles to.");
  return toPrincipal(adminDoc);
}

/** Runs one source now. Returns the run summary; never throws for fetch errors (they are recorded on the run). */
export async function runSource(source: NewsSourceDoc, trigger: "cron" | "manual", perRunOverride?: number) {
  await connectDB();
  const sid = String(source._id);
  if (running.has(sid)) return { started: false, reason: "already running" };
  if (source.licence?.status !== "confirmed") return { started: false, reason: "licence not confirmed" };
  running.add(sid);
  const run = await ImportRun.create({ source: source._id, trigger, startedAt: new Date() });
  const result = { checked: 0, imported: 0, skipped: 0, duplicates: 0, failed: 0, aiFailed: 0, errors: [] as string[] };
  let ok = true;
  try {
    const actor = await systemActor();
    const state = newRunState();
    const ctx: RunCtx = {
      result,
      isKnown: async (url) => !!(await Article.exists({ "importedFrom.url": url })),
      ingest: async (story) => {
        const r = await ingestExternal(source, story, actor, state);
        if (r.outcome === "duplicate_url") result.skipped++;
        else {
          result.imported++;
          if (r.outcome === "imported_duplicate") result.duplicates++;
          if (r.outcome === "imported_ai_failed") {
            result.aiFailed++;
            if (r.error) result.errors.push(`ai: ${r.error}`);
          }
        }
      },
    };
    const cfg = { ...source, perRun: perRunOverride ?? source.perRun };
    if (source.kind === "dinamalar_html") await runDinamalarSource(cfg, ctx);
    else await runRssSource(cfg, ctx);
    await reportAiFailures(source.name, result.aiFailed);
  } catch (e) {
    ok = false;
    result.errors.push((e as Error).message.slice(0, 300));
  } finally {
    running.delete(sid);
  }
  ok = ok && !(result.checked === 0 && result.errors.length > 0);
  const now = new Date();
  await ImportRun.updateOne({ _id: run._id }, { $set: { ...result, errors: undefined, messages: result.errors.slice(0, 50), finishedAt: now, ok } });
  await NewsSource.updateOne(
    { _id: source._id },
    { $set: { lastRunAt: now, lastResult: { ...result, errors: result.errors.length }, ...(ok ? { lastSuccessAt: now } : {}), lastError: result.errors[0]?.slice(0, 500) ?? null } },
  );
  return { started: true, ok, ...result };
}

export async function runSourceByKey(key: string, trigger: "cron" | "manual", perRun?: number) {
  await seedDefaultSources();
  const s = await NewsSource.findOne({ key }).lean();
  if (!s) throw notFound("Unknown source.");
  return runSource(s as NewsSourceDoc, trigger, perRun);
}

export async function runSourceNow(actor: Principal, id: string) {
  need(actor);
  const _id = oid(id);
  const s = _id && (await NewsSource.findById(_id).lean());
  if (!s) throw notFound();
  if (s.licence?.status !== "confirmed") throw invalid("Record the publisher's licence before running this source.");
  await audit(actor, "source.run", { type: "news_source", id });
  void runSource(s as NewsSourceDoc, "manual").catch((e) => console.error("[import] manual run failed", e));
  return { started: true };
}

/** Cron: runs every enabled source whose frequency interval has passed, one after another. */
export async function runDueSources(trigger: "cron" | "manual" = "cron", opts: { kind?: "rss" | "dinamalar_html"; ignoreSchedule?: boolean } = {}) {
  await seedDefaultSources();
  const sources = (await NewsSource.find({ enabled: true, "licence.status": "confirmed", ...(opts.kind ? { kind: opts.kind } : {}) }).lean()) as NewsSourceDoc[];
  const now = Date.now();
  const out: Record<string, unknown> = {};
  for (const s of sources) {
    const due = opts.ignoreSchedule || !s.lastRunAt || now - s.lastRunAt.getTime() >= s.frequencyMinutes * 60_000 - 5 * 60_000;
    if (!due) continue;
    out[s.key] = await runSource(s, trigger);
  }
  return out;
}

export const anyRunning = () => running.size > 0;

export async function sourceStatus(key: string) {
  const s = await NewsSource.findOne({ key }).lean();
  return { running: s ? running.has(String(s._id)) : false, lastRun: s ? { at: s.lastRunAt, result: s.lastResult, error: s.lastError } : null };
}
