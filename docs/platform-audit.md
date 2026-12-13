# DINAIDHIGAI: technical audit before the platform expansion

Date: 2026-12-13 · Baseline commit: `0c563cb` · Backend: `tsc` clean, 22/22 tests pass.

This audit covers Module 1 of the expansion brief. It records what exists today, what each new module can reuse, where the brief conflicts with current behaviour, and what the database needs.

## 1. Current stack

| Area | What exists |
| --- | --- |
| Frontend | Next.js 16.4 (App Router), React 19.3, Tailwind 4, TipTap editor. Bilingual routes under `app/[lang]` (ta/en), admin dashboard under `app/admin`. |
| Backend | Express 5 + TypeScript, Mongoose 9 (MongoDB Atlas), Zod validation, Helmet, cookie sessions. |
| Storage | Backblaze B2 (S3 API) with a local-disk fallback for development. Sharp re-encodes images and makes variants. |
| Hosting | Backend on Zoho Catalyst AppSail (`build-appsail.mjs`, `deploy-backend.yml`); frontend deployable to Vercel/Docker. |
| Jobs | GitHub Actions call cron endpoints with a bearer `CRON_SECRET`: `/api/cron/publish-scheduled` every 5 min, `/api/cron/import-news` six times a day. |
| Shared code | `backend/src/shared/*` (permissions, article states, i18n) is copied into `frontend/lib/shared` by `npm run sync:shared`. |

## 2. Existing modules and what they give us

| Existing piece | Location | Reuse for |
| --- | --- | --- |
| Roles `reader, contributor, reporter, editor, admin, super_admin` plus per-user permission grants | `shared/permissions.ts`, `models/user.ts` | Module 5. The three user categories map onto existing roles; we add permissions, not a new auth system. |
| Sessions, email verification, lockout, rate limits, password reset | `services/auth.ts`, `services/platform.ts` | Reporter and public accounts. |
| Article state machine with permission checks per transition | `shared/article-states.ts` | Module 11 moderation statuses. Community content already cannot skip review. |
| Revisions, editorial review log, internal notes, assignment | `models/article.ts` (`ArticleRevision`, `EditorialReview`) | Review history for every source. |
| Community submissions with declaration and author-visible review note | `services` + `app/[lang]/account/submit` | Starting point for public submissions (Module 10). |
| Media library with private/public visibility tied to publication | `models/media.ts`, `services/media.ts` | Manual photo attachment (Module 4.2). Needs rights fields. |
| AI provider layer: Anthropic / OpenAI / Groq / OpenAI-compatible, multiple keys tried in order with cool-downs | `ai/rewrite.ts` (`callProvider`) | Module 3. This is the "existing free-tier provider and fallback"; reuse as is. |
| `paraphraseNews`: rewords title + paragraphs, rejects output if any number changed or length drifts more than 40% | `ai/rewrite.ts` | Module 3 rewriting. Already token-lean (title + paragraphs only). |
| Audit log, notifications, email outbox | `models/system.ts` | Logging for every admin action in Modules 6–8. |
| Admin pages: articles, review queue, media, users, categories, settings, audit | `frontend/app/admin/*` | New admin sections are added beside these. |

## 3. Conflicts between the brief and current behaviour

These must be resolved before or during Phase 1. They change what readers see on the live site.

1. **Imports auto-publish.** `importDinamalar` defaults to `publish: true`; `importPartners` always publishes. The cron calls both. The brief requires every fetched article to wait for admin approval (Modules 2.2, 4.4).
2. **Imports attach the publisher's photo automatically.** Both importers download the source image and set it as the featured image, and skip any story without a photo. The brief forbids reusing publisher photos automatically and requires the admin to attach one by hand (Module 4.2).
3. **Dinamalar is fetched by reading its HTML pages**, not an RSS feed or API. The code comment says this is licensed for specific sections. The partner sources (Hindu Tamil, Times Now, Indian Express, Economic Times) are read from RSS and then the full article page is fetched. The brief allows only authorised access; the licence for each source should be recorded in the new source records, and any source without a documented agreement should start disabled.
4. **Source list is hard-coded.** Sections live in `SECTIONS` and `PARTNERS` arrays and are switched by env vars. The brief needs admin-managed sources with history and errors (Module 2.1).
5. **No AI result is stored.** If the rewrite succeeds the story is saved; if it fails the story is skipped and refetched next run. There is no "pending, AI failed" state, no record of provider/status, and no admin notification (Module 3.2).
6. **Duplicate detection is URL-only** (unique index on `importedFrom.url`). No headline/content similarity check (Module 2.3).
7. **Imported articles are deleted after 7 days and their photos after 10** (`purgeImportedArticles`, `purgeImportedMedia`). Once admins attach their own photos and approve articles by hand, that retention rule should apply only to unreviewed imports, not to admin-approved work.
8. **`reporter` role already opens `/admin`** with `articles.create`. The brief wants reporters to have their own dashboard and never reach admin tools. Reporter accounts today would need migrating to the new verified-reporter flow.

## 4. What does not exist yet

- Reporter applications, identity documents, verification workflow (Module 6).
- Press ID numbering, tokens, PDF/image card, signatory image (Module 7). No PDF or QR library is installed.
- Public `/verify/:token` page (Module 8).
- Reporter dashboard (Module 9).
- Public submission reference numbers (`PUB-YYYY-NNNNN`) and anonymous tracking (Module 10). Today's community flow requires an account.
- Separate verification checks (editorial, source, photo rights, publication) as distinct fields (Module 11.3).
- Poster generator (Module 12). Blocked on your template upload.

## 5. Database changes needed

All additive; existing documents keep working.

| Collection | Change |
| --- | --- |
| `newssources` (new) | name, publisher, kind (`rss`/`html_licensed`/`api`), endpoint, sections, enabled, frequency, licence note, attribution text, lastSuccessAt, lastError. Seeded from today's `SECTIONS` and `PARTNERS`. |
| `importruns` (new) | per-source run history: started/finished, checked/imported/skipped/failed, errors. |
| `articles` | `source` gains `external` and `reporter` beside `staff`/`community`. New `external` block: publisher, original headline, original URL, original published date, original text extract, AI status (`pending`/`done`/`failed`), provider, model, attempts, last error, duplicate candidates. New `checks` block: editorial, source, photoRights, publication, each with by/at/note. `noImageApproved` flag. |
| `mediaassets` | `rightsSource` (`publisher`/`admin`/`reporter`/`stock`/`other`), `rightsConfirmedBy/At`, `sourceNote`. |
| `reporterapplications` (new) | applicant fields from Module 6.1, status, verification notes, document references. |
| `identitydocuments` (new) | stored under a separate private storage prefix, never served by the public media route; admin-only download through a short-lived signed URL; audit-logged on every view. |
| `pressids` (new) | reporter, number (`DINA-2026-0001`, format configurable), random 32-byte token (stored hashed), status, issue/expiry, replacedBy. |
| `publicsubmissions` | Either a new collection or articles with `source: "community"` plus a `reference` field and contact block. Recommendation: reuse `articles` so moderation stays in one queue. |
| `counters` (new) | atomic sequences for press ID numbers and submission references. |
| `postertemplates`, `posters` (new) | Phase 5, after the template arrives. |
| `sitesettings` | signatory image, organisation details for the card, press ID format and validity, anonymous submissions toggle. |

## 6. Proposed delivery phases

Each phase ships on its own with tests, so the live site is never left half-migrated.

1. **External news into a review queue.** Source records, run history, imports save as pending instead of publishing, no automatic publisher photos, AI status stored with one retry and admin notification on failure, headline/content duplicate check, external verification screen with side-by-side original vs rewrite, manual photo attachment with rights confirmation, publish gate.
2. **Unified moderation.** One dashboard across external, reporter and public content; the four separate checks; filters.
3. **Reporter applications and press IDs.** Application form, secure document upload, admin verification, press ID issue/renew/revoke/replace, signatory upload, public `/verify/:token` page, PDF and image download.
4. **Reporter dashboard and public submission portal.** Reporter submission flow; public submissions with reference numbers and status lookup.
5. **Poster generator.** Framework first; layout after your template is uploaded.

## 7. Decisions needed from you

1. When Phase 1 ships, imported news stops appearing on the homepage until an admin approves it. Confirm that is acceptable, or say whether existing published imports should stay as they are (recommended: leave already-published articles untouched).
2. Which sources have a written licence? Any without one will be created disabled.
3. Existing accounts with the `reporter` role: move them to verified reporters automatically, or require them to apply?
4. The rest of the brief: the pasted prompt ends partway through Module 12. Any later modules (security, testing, deployment, etc.) need to be sent again.
