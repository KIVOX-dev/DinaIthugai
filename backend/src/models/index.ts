export * from "./user";
export * from "./taxonomy";
export * from "./media";
export * from "./article";
export * from "./system";
export * from "./platform";

import { connectDB } from "../db";
import { User, Session, AuthToken } from "./user";
import { Category, Tag } from "./taxonomy";
import { MediaAsset } from "./media";
import { Article, ArticleRevision, EditorialReview } from "./article";
import { Notification, SiteSettings, Advertisement, AuditLog, AiUsage, RateLimit, EmailOutbox } from "./system";
import { Counter, ImportRun, NewsSource, Poster, PosterTemplate, PressId, ReporterApplication, SecureDocument } from "./platform";

/** Creates every declared index. Run via `npm run db:init` (and by the seed script/tests). */
export async function ensureIndexes() {
  await connectDB();
  const all = [
    User, Session, AuthToken, Category, Tag, MediaAsset, Article, ArticleRevision, EditorialReview, Notification, SiteSettings, Advertisement, AuditLog, AiUsage, RateLimit, EmailOutbox,
    Counter, NewsSource, ImportRun, ReporterApplication, SecureDocument, PressId, PosterTemplate, Poster,
  ];
  for (const m of all) await m.createIndexes();
}
