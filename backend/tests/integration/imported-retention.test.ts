import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Article, MediaAsset } from "../../src/models";
import { saveArticle, transitionArticle } from "../../src/articles/service";
import { purgeImportedArticles, IMPORTED_ARTICLE_DAYS } from "../../src/import/dinamalar";
import { uploadImage } from "../../src/services/media";
import { articleInput, makeCategory, makeUser, pngBuffer, resetDb, startTestDb, stopTestDb, words } from "./helpers";

beforeAll(async () => {
  await startTestDb();
});
afterAll(stopTestDb);

describe("purgeImportedArticles", () => {
  it("removes only fetched stories past retention, never staff-written articles", async () => {
    await resetDb();
    const cat = await makeCategory();
    const admin = await makeUser("admin");
    const old = new Date(Date.now() - (IMPORTED_ARTICLE_DAYS + 1) * 86_400_000);

    const mk = async (title: string, opts: { imported?: string; date: Date; importedPhoto?: boolean }) => {
      const photo = await uploadImage(admin, { buffer: await pngBuffer(), name: `${title}.png` });
      if (opts.importedPhoto) await MediaAsset.updateOne({ _id: photo.id }, { $set: { origin: "dinamalar" } });
      const r = await saveArticle(admin, null, articleInput(cat, { title: { ta: "", en: title }, body: { ta: "", en: `<p>${words(80)}</p>` }, featuredImage: photo.id }));
      await transitionArticle(admin, r.id, "published");
      await Article.updateOne({ _id: r.id }, { $set: { publishedAt: opts.date, ...(opts.imported ? { "importedFrom.url": opts.imported } : {}) } });
      return { id: r.id, photo: photo.id };
    };

    const oldImported = await mk("Old fetched", { imported: "https://example.test/a/1", date: old, importedPhoto: true });
    const freshImported = await mk("Fresh fetched", { imported: "https://example.test/a/2", date: new Date(), importedPhoto: true });
    const oldStaff = await mk("Old staff story", { date: old });

    expect(await purgeImportedArticles()).toEqual({ removed: 1 });

    // old fetched story: hidden stub that keeps its source URL (so it is never re-imported), content and photo gone
    const stub = await Article.findById(oldImported.id).lean();
    expect(stub?.deletedAt).toBeTruthy();
    expect(stub?.importedFrom?.url).toBe("https://example.test/a/1");
    expect(stub?.body?.en).toBeFalsy();
    expect(stub?.featuredImage).toBeFalsy();
    expect(await MediaAsset.exists({ _id: oldImported.photo })).toBeNull();

    // fresh fetched story and the staff article are untouched
    for (const keep of [freshImported, oldStaff]) {
      const a = await Article.findById(keep.id).lean();
      expect(a?.deletedAt).toBeFalsy();
      expect(a?.status).toBe("published");
      expect(await MediaAsset.exists({ _id: keep.photo })).toBeTruthy();
    }

    // running again is a no-op
    expect(await purgeImportedArticles()).toEqual({ removed: 0 });
  });
});
