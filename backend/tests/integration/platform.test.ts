import crypto from "node:crypto";
import mongoose from "mongoose";
import { getSettings } from "../../src/services/settings";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The AI provider is replaced by a controllable fake: the tests never call a real model.
const ai = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock("../../src/ai/rewrite", async (orig) => {
  const real = await orig<typeof import("../../src/ai/rewrite")>();
  return {
    ...real,
    paraphraseNews: async (title: string, paragraphs: string[]) => {
      ai.calls++;
      if (ai.fail) throw new Error("provider down");
      return { title: `மாற்றிய ${title}`, paragraphs: paragraphs.map((p) => `மாற்றம்: ${p}`), provider: "fake", model: "fake-1" };
    },
  };
});

import { Article, MediaAsset, NewsSource, PressId, ReporterApplication, SecureDocument, User } from "../../src/models";
import { ingestExternal, markManualRewrite, newRunState, retryRewrite } from "../../src/import/pipeline";
import { saveSource, seedDefaultSources } from "../../src/import/sources";
import { attachPhoto, getModerationDetail, markDuplicatesReviewed, moderationStats, setCheck, setNoImage } from "../../src/moderation/service";
import { saveArticle, transitionArticle } from "../../src/articles/service";
import { getLatest } from "../../src/articles/queries";
import { uploadImage, getMediaForDelivery } from "../../src/services/media";
import {
  applicationAction,
  getApplicationDetail,
  pressIdAction,
  reportLost,
  reporterStanding,
  saveMyApplication,
  setVerification,
  submitMyApplication,
  uploadMyDocument,
  uploadMyPhoto,
  verifyPressId,
  cardRenderData,
} from "../../src/reporters/service";
import { renderCardPdf, renderCardPng } from "../../src/reporters/card";
import { readSecureDocument } from "../../src/services/secure-docs";
import { addPublicInformation, createPublicSubmission, createReporterSubmission, lookupPublicSubmission } from "../../src/submissions/service";
import { generatePoster, saveTemplateLayout, uploadTemplate } from "../../src/posters/service";
import { isStaff } from "../../src/shared/permissions";
import { toPrincipal } from "../../src/services/auth";
import { makeCategory, makeUser, pngBuffer, resetDb, startTestDb, stopTestDb, type MemoryStorage } from "./helpers";

let storage: MemoryStorage;
beforeAll(async () => {
  storage = await startTestDb();
  process.env.SECURE_DOC_KEY = crypto.randomBytes(32).toString("hex");
});
afterAll(stopTestDb);

const story = (n: number, catId: unknown, title = `கோவையில் புதிய பாலம் திறப்பு ${n}`) => ({
  url: `https://news.example.test/story/${n}`,
  title,
  paragraphs: [`கோவை: நகரில் ${n} புதிய பாலம் இன்று திறக்கப்பட்டது.`, "அமைச்சர் விழாவில் கலந்து கொண்டார்."],
  publishedAt: new Date(),
  categoryId: catId as never,
});

describe("external news: fetched stories go to verification, never straight to the site", () => {
  it("queues, rewrites, flags duplicates and enforces the separate checks before publication", async () => {
    await resetDb();
    ai.fail = false;
    ai.calls = 0;
    const admin = await makeUser("admin");
    const catId = await makeCategory();
    const src = { _id: (await NewsSource.create({ key: "test", name: "Test", publisher: "Test Daily", kind: "rss", endpoint: "https://news.example.test/rss", licence: { status: "confirmed" } }))._id, name: "Test", publisher: "Test Daily" };

    const r = await ingestExternal(src, story(1, catId), admin, newRunState());
    expect(r.outcome).toBe("imported");
    const a = await Article.findById(r.id).lean();
    expect(a?.status).toBe("submitted"); // in the queue, not published
    expect(a?.source).toBe("external");
    expect(a?.featuredImage).toBeFalsy(); // the publisher's photo is never pulled in
    expect(a?.title?.ta).toMatch(/^மாற்றிய/);
    expect(a?.external?.originalUrl).toBe("https://news.example.test/story/1");
    expect(a?.external?.ai?.status).toBe("done");
    expect((await getLatest("ta")).total).toBe(0);

    // same URL again: skipped; same text from another URL: cached rewrite, no AI call; flagged as a duplicate
    expect((await ingestExternal(src, story(1, catId), admin, newRunState())).outcome).toBe("duplicate_url");
    const before = ai.calls;
    const dup = await ingestExternal(src, { ...story(1, catId), url: "https://news.example.test/story/1-copy" }, admin, newRunState());
    expect(ai.calls).toBe(before);
    const dupDoc = await Article.findById(dup.id).lean();
    expect(dupDoc?.external?.ai?.status).toBe("done");
    expect(dupDoc?.external?.duplicates?.length).toBeGreaterThan(0);

    // gate: checks are separate and each one is required
    const id = r.id!;
    await transitionArticle(admin, id, "in_review");
    await expect(transitionArticle(admin, id, "approved")).rejects.toMatchObject({ code: "conflict" });
    await setCheck(admin, id, { check: "editorial", ok: true });
    await setCheck(admin, id, { check: "source", ok: true });
    await transitionArticle(admin, id, "approved");
    await expect(transitionArticle(admin, id, "published")).rejects.toThrow(/photograph/i);
    const photo = await uploadImage(admin, { buffer: await pngBuffer(), name: "mine.png" });
    await attachPhoto(admin, id, { mediaId: photo.id, rightsSource: "admin", confirmRights: false });
    await expect(transitionArticle(admin, id, "published")).rejects.toThrow(/rights/i);
    await expect(attachPhoto(admin, id, { mediaId: photo.id, rightsSource: "publisher", confirmRights: true })).rejects.toMatchObject({ code: "invalid" }); // publisher photo needs a licence note
    await attachPhoto(admin, id, { mediaId: photo.id, rightsSource: "admin", confirmRights: true, captionTa: "படம்" });
    await transitionArticle(admin, id, "published");
    expect((await getLatest("ta")).total).toBe(1);

    // duplicates must be reviewed before the second one can be approved
    await setCheck(admin, dup.id!, { check: "editorial", ok: true });
    await setCheck(admin, dup.id!, { check: "source", ok: true });
    await expect(transitionArticle(admin, dup.id!, "approved")).rejects.toThrow(/duplicate/i);
    await markDuplicatesReviewed(admin, dup.id!);
    await transitionArticle(admin, dup.id!, "approved");
    await expect(transitionArticle(admin, dup.id!, "published")).rejects.toThrow(/photograph/i);
    await setNoImage(admin, dup.id!, true, "text-only brief");
    await transitionArticle(admin, dup.id!, "published"); // explicit no-image permission

    const detail = await getModerationDetail(admin, id);
    expect(detail.checks.photoRights.ok).toBe(true);
    expect(detail.photo?.rights.source).toBe("admin");
    const stats = await moderationStats(admin);
    expect(stats.totals.published).toBe(2);
  });

  it("keeps failed rewrites pending, never substitutes the original text, and supports retry / manual rewrite", async () => {
    await resetDb();
    const admin = await makeUser("admin");
    const catId = await makeCategory();
    const src = { _id: (await NewsSource.create({ key: "t2", name: "T2", publisher: "T2", kind: "rss", endpoint: "https://x.test/rss" }))._id, name: "T2", publisher: "T2" };
    ai.fail = true;
    const state = newRunState();
    const rs = [];
    for (let i = 10; i < 15; i++) rs.push(await ingestExternal(src, story(i, catId, `வேறு செய்தி தலைப்பு எண் ${i} முற்றிலும் புதியது ${"x".repeat(i)}`), admin, state));
    expect(rs.slice(0, 3).map((r) => r.outcome)).toEqual(["imported_ai_failed", "imported_ai_failed", "imported_ai_failed"]);
    expect(rs.slice(3).map((r) => r.outcome)).toEqual(["imported_ai_pending", "imported_ai_pending"]); // stopped calling the provider
    const failed = await Article.findById(rs[0].id).lean();
    expect(failed?.title?.ta).toBeFalsy(); // the original is NOT used as a substitute
    expect(failed?.body?.ta).toBeFalsy();
    await setCheck(admin, rs[0].id!, { check: "editorial", ok: true });
    await setCheck(admin, rs[0].id!, { check: "source", ok: true });
    await expect(transitionArticle(admin, rs[0].id!, "approved")).rejects.toThrow(/rewrite/i);

    await expect(retryRewrite(admin, rs[0].id!)).rejects.toMatchObject({ code: "unavailable" });
    ai.fail = false;
    await retryRewrite(admin, rs[0].id!);
    expect((await Article.findById(rs[0].id).lean())?.external?.ai?.status).toBe("done");
    await expect(retryRewrite(admin, rs[0].id!)).rejects.toMatchObject({ code: "conflict" }); // never redone silently

    // manual rewrite: identical copy is refused; own words are accepted
    const orig = (await Article.findById(rs[1].id).lean())!.external!;
    await saveArticle(admin, rs[1].id!, { title: { ta: orig.originalTitle!, en: "" }, subtitle: { ta: "", en: "" }, excerpt: { ta: "", en: "" }, body: { ta: `<p>${orig.originalText}</p>`, en: "" }, category: catId });
    await expect(markManualRewrite(admin, rs[1].id!)).rejects.toMatchObject({ code: "invalid" });
    await saveArticle(admin, rs[1].id!, { title: { ta: "எங்கள் தலைப்பு", en: "" }, subtitle: { ta: "", en: "" }, excerpt: { ta: "", en: "" }, body: { ta: "<p>முற்றிலும் சொந்த நடையில் எழுதப்பட்ட செய்திக் குறிப்பு இது.</p>", en: "" }, category: catId });
    await markManualRewrite(admin, rs[1].id!);
    expect((await Article.findById(rs[1].id).lean())?.external?.ai?.status).toBe("manual");
  });

  it("seeds sources safely and refuses to enable an unlicensed one", async () => {
    await resetDb();
    const admin = await makeUser("admin");
    await seedDefaultSources();
    const dm = await NewsSource.findOne({ key: "dinamalar" }).lean();
    expect(dm?.enabled).toBe(true);
    expect(await NewsSource.countDocuments({ kind: "rss", enabled: true })).toBe(0);
    await expect(saveSource(admin, null, { key: "new-feed", name: "New", publisher: "New", kind: "rss", endpoint: "https://n.test/rss", enabled: true })).rejects.toMatchObject({ code: "invalid" });
    const ok = await saveSource(admin, null, { key: "new-feed", name: "New", publisher: "New", kind: "rss", endpoint: "https://n.test/rss", enabled: true, licence: { status: "confirmed", reference: "Agreement 12" } });
    expect(ok.enabled).toBe(true);
    const editor = await makeUser("editor");
    await expect(saveSource(editor, null, { key: "x", name: "x", publisher: "x", kind: "rss", endpoint: "https://x.test" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("reporters: application, cross-verification, press ID and QR verification", () => {
  it("runs the full lifecycle with live status on the public page", async () => {
    await resetDb();
    const admin = await makeUser("admin");
    const catId = await makeCategory();
    const applicant = await makeUser("contributor");
    const other = await makeUser("contributor");

    await saveMyApplication(applicant, { fullName: "Kavya Raman", phone: "+91 98765 43210", email: "kavya@example.test", district: "Coimbatore", city: "Pollachi", region: "Pollachi taluk", designation: "Staff Reporter", idDocType: "aadhaar", idNumber: "1234 5678 9012", declaration: true });
    await expect(submitMyApplication(applicant)).rejects.toMatchObject({ code: "invalid" }); // photo + document missing
    await uploadMyPhoto(applicant, await pngBuffer(300, 400), "me.png");
    const doc = await uploadMyDocument(applicant, await pngBuffer(), "aadhaar.png");
    await submitMyApplication(applicant);

    // identity document: encrypted at rest, unreadable by other users, readable by the owner/admin
    const stored = await SecureDocument.findById(doc.id).lean();
    expect(stored?.encrypted).toBe(true);
    expect(storage.objects.get(stored!.key)!.subarray(0, 8).equals((await pngBuffer()).subarray(0, 8))).toBe(false);
    await expect(readSecureDocument(other, doc.id)).rejects.toMatchObject({ code: "forbidden" });
    expect((await readSecureDocument(admin, doc.id)).mime).toBe("image/png");
    const app = await ReporterApplication.findOne({ user: applicant.id }).lean();
    expect(app?.idNumberMasked).toBe("••••••••9012");

    // documents alone never approve: verification must be recorded first
    const appId = String(app!._id);
    await applicationAction(admin, appId, { action: "start_review" });
    await expect(applicationAction(admin, appId, { action: "approve" })).rejects.toMatchObject({ code: "invalid" });
    await setVerification(admin, appId, { identityVerified: true, duplicatesChecked: true, phoneVerified: true });
    await applicationAction(admin, appId, { action: "approve" });
    const u = await User.findById(applicant.id);
    expect(u?.role).toBe("reporter");
    const reporter = toPrincipal(u!);
    expect(isStaff(reporter)).toBe(false); // reporters work from their own dashboard, not /admin

    const card = await PressId.findOne({ reporter: applicant.id }).lean();
    expect(card?.number).toBe("DI0001");
    expect(card?.token).toHaveLength(43);
    expect((await verifyPressId(card!.token)).status).toBe("VERIFIED_ACTIVE");
    const photo = await getMediaForDelivery(String(app!.photo), "md", null);
    expect(photo && photo !== "forbidden" && photo.public).toBe(true); // verification page can show the photo
    expect((await verifyPressId("not-a-real-token")).status).toBe("INVALID");
    // test users share one phone number, so the cross-check must flag them
    const dups = (await getApplicationDetail(admin, appId)).duplicates;
    expect(dups.length).toBeGreaterThan(0);
    expect(dups.every((d) => d.match.includes("phone"))).toBe(true);

    // rendered card
    const png = await renderCardPng(await cardRenderData(reporter) as never);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const pdf = await renderCardPdf(await cardRenderData(reporter) as never);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");

    // reporter files a story: always attributed to the signed-in reporter, always moderated
    const filed = await createReporterSubmission(reporter, { headline: "பொள்ளாச்சியில் சாலை சீரமைப்பு பணி தொடக்கம்", description: "பொள்ளாச்சி நகராட்சி சாலைகளில் சீரமைப்பு பணிகள் இன்று காலை தொடங்கின. அதிகாரிகள் ஆய்வு செய்தனர்.", category: catId, location: "Pollachi", declaration: true, createdBy: admin.id, submitter: admin.id }, [{ buffer: await pngBuffer(), originalname: "road.png", mimetype: "image/png" }]);
    const fa = await Article.findById(filed.id).lean();
    expect(fa?.source).toBe("reporter");
    expect(fa?.status).toBe("submitted");
    expect(String(fa?.submitter)).toBe(applicant.id);
    expect(fa?.media?.length).toBe(0); // uploads are private evidence until an admin attaches one
    expect(fa?.attachments?.length).toBe(1);
    expect((await MediaAsset.findById(fa!.attachments![0]).lean())?.rights?.source).toBe("reporter");

    // suspension shows immediately on the QR page and blocks filing; reactivation restores it
    await applicationAction(admin, appId, { action: "suspend", reason: "Under investigation" });
    expect((await verifyPressId(card!.token)).status).toBe("SUSPENDED");
    expect((await reporterStanding(applicant.id)).ok).toBe(false);
    await expect(createReporterSubmission(reporter, {}, [])).rejects.toMatchObject({ code: "forbidden" });
    await applicationAction(admin, appId, { action: "reactivate" });
    expect((await verifyPressId(card!.token)).status).toBe("VERIFIED_ACTIVE");

    // expiry is computed live
    await PressId.updateOne({ _id: card!._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await verifyPressId(card!.token)).status).toBe("EXPIRED");
    await pressIdAction(admin, { action: "renew", id: String(card!._id) });
    expect((await verifyPressId(card!.token)).status).toBe("VERIFIED_ACTIVE");

    // lost card -> replacement: old QR is revoked for good, same number on a new token
    await reportLost(reporter, "phone stolen");
    expect((await verifyPressId(card!.token)).status).toBe("SUSPENDED");
    const fresh = await pressIdAction(admin, { action: "replace", id: String(card!._id), reason: "Reported lost" });
    expect(fresh.number).toBe(card!.number);
    expect((await verifyPressId(card!.token)).status).toBe("REVOKED");
    const freshCard = await PressId.findById(fresh.id).lean();
    expect((await verifyPressId(freshCard!.token)).status).toBe("VERIFIED_ACTIVE");
    await expect(pressIdAction(admin, { action: "unsuspend", id: String(card!._id) })).rejects.toMatchObject({ code: "conflict" });

    // revoke is permanent
    await pressIdAction(admin, { action: "revoke", id: fresh.id, reason: "Misuse of credential" });
    expect((await verifyPressId(freshCard!.token)).status).toBe("REVOKED");
    await expect(pressIdAction(admin, { action: "renew", id: fresh.id })).rejects.toMatchObject({ code: "conflict" });
    await expect(pressIdAction(admin, { action: "unsuspend", id: fresh.id })).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("public submissions", () => {
  it("accepts anonymous reports with a reference + private code, and never exposes internal notes", async () => {
    await resetDb();
    await makeUser("admin");
    const editor = await makeUser("editor");
    const catId = await makeCategory();
    const input = { headline: "சாலையில் பெரிய பள்ளம்: விபத்து அபாயம்", description: "காந்திபுரம் பேருந்து நிலையம் அருகே சாலையில் பெரிய பள்ளம் உள்ளது. இரவில் வாகன ஓட்டிகள் சிரமப்படுகின்றனர்.", category: catId, location: "Gandhipuram", anonymous: "true", declaration: "true" };
    const r = await createPublicSubmission(input, [{ buffer: await pngBuffer(), originalname: "pothole.png", mimetype: "image/png" }, { buffer: Buffer.from("%PDF-1.4\n%test\n"), originalname: "letter.pdf", mimetype: "application/pdf" }], "10.0.0.1");
    expect(r.reference).toMatch(/^PUB-\d{4}-00001$/);
    const a = await Article.findOne({ reference: r.reference }).lean();
    expect(a?.source).toBe("community");
    expect(a?.status).toBe("submitted");
    expect(a?.contributor?.anonymous).toBe(true);
    expect(a?.attachments?.length).toBe(2); // photo + PDF, both private evidence
    for (const id of a!.attachments!) expect(await getMediaForDelivery(String(id), "orig", null)).toBe("forbidden");

    // publishing makes ONLY the photograph the admin attached public; other evidence stays private
    const admin = await User.findOne({ role: "admin" });
    const adminP = toPrincipal(admin!);
    const id = String(a!._id);
    const photoId = String(a!.attachments![0]);
    await transitionArticle(editor, id, "in_review");
    await setCheck(editor, id, { check: "editorial", ok: true });
    await setCheck(editor, id, { check: "source", ok: true });
    await attachPhoto(adminP, id, { mediaId: photoId, rightsSource: "public", rightsNote: "Contributor consent on the form", confirmRights: true });
    await transitionArticle(editor, id, "approved");
    await transitionArticle(adminP, id, "published");
    const shown = await getMediaForDelivery(photoId, "lg", null);
    expect(shown && shown !== "forbidden" && shown.public).toBe(true);
    expect(await getMediaForDelivery(String(a!.attachments![1]), "orig", null)).toBe("forbidden");
    await transitionArticle(adminP, id, "unpublished");
    await Article.updateOne({ _id: id }, { $set: { status: "submitted" } }); // continue the lookup checks from a fresh queue state

    await expect(lookupPublicSubmission(r.reference, "WRONGCOD", "10.0.0.2")).rejects.toMatchObject({ code: "not_found" });
    expect((await lookupPublicSubmission(r.reference, r.trackingCode, "10.0.0.2")).status.key).toBe("pending_review");

    await Article.updateOne({ _id: a!._id }, { $set: { status: "submitted" }, $push: { "submission.internalNotes": { note: "SECRET internal note", at: new Date() } } });
    await transitionArticle(editor, String(a!._id), "in_review");
    await transitionArticle(editor, String(a!._id), "changes_requested", { reason: "Please share the exact street name." });
    const s = await lookupPublicSubmission(r.reference, r.trackingCode, "10.0.0.2");
    expect(s.status.key).toBe("info_required");
    expect(s.message).toBe("Please share the exact street name.");
    expect(JSON.stringify(s)).not.toContain("SECRET");
    await addPublicInformation(r.reference, r.trackingCode, "It is on Cross Cut Road near the signal.", "10.0.0.2");
    expect((await Article.findById(a!._id).lean())?.status).toBe("submitted");

    // named submissions need contact details
    await expect(createPublicSubmission({ ...input, anonymous: "false", name: "Ravi" }, [], "10.0.0.3")).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("settings", () => {
  it("fills newer defaults into a settings document created before they existed", async () => {
    await resetDb();
    await mongoose.connection.db!.collection("sitesettings").insertOne({ key: "site" });
    const s = await getSettings();
    expect(s.pressCard?.orgName).toBe("DINAIDHIGAI");
    expect(s.pressCard?.validityMonths).toBe(12);
    expect(s.pressCard?.disclaimer).toContain("Not a government accreditation");
    expect(s.publicSubmissions?.enabled).toBe(true);
  });
});

describe("poster generator", () => {
  it("refuses until the template is configured, and only for published articles", async () => {
    await resetDb();
    const admin = await makeUser("admin");
    const catId = await makeCategory();
    const photo = await uploadImage(admin, { buffer: await pngBuffer(800, 600), name: "p.png" });
    const saved = await saveArticle(admin, null, { title: { ta: "சோதனை தலைப்பு", en: "" }, subtitle: { ta: "", en: "" }, excerpt: { ta: "", en: "" }, body: { ta: "<p>சோதனை உரை</p>", en: "" }, category: catId, featuredImage: photo.id });
    const tpl = await uploadTemplate(admin, { buffer: await pngBuffer(1080, 1080), name: "square.png" }, { name: "Square", format: "1:1" });
    await expect(generatePoster(admin, saved.id)).rejects.toMatchObject({ code: "conflict" }); // not published
    await transitionArticle(admin, saved.id, "published");
    await expect(generatePoster(admin, saved.id, tpl.id)).rejects.toThrow(/configuration pending|confirmed/i);
    await saveTemplateLayout(admin, tpl.id, {
      photoLayer: "above",
      configured: true,
      layout: { photo: { x: 0, y: 0, w: 1080, h: 700 }, headline: { x: 40, y: 740, w: 1000, h: 220, color: "#111111" }, date: { x: 40, y: 980, w: 500, h: 60, enabled: true, color: "#111111" } },
    });
    const p = await generatePoster(admin, saved.id, tpl.id);
    expect(p.url).toMatch(/^\/api\/media\//);
    const editor = await makeUser("editor");
    await expect(generatePoster(editor, saved.id, tpl.id)).rejects.toMatchObject({ code: "forbidden" });
  });
});
