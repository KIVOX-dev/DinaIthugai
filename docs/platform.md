# Newsroom platform: setup and operation

This covers external news verification, moderation, reporters and press IDs, public reports, and posters. The background audit is in [platform-audit.md](platform-audit.md).

## Deploying

1. Set the new backend secrets:

   | Name | Needed | Purpose |
   | --- | --- | --- |
   | `SECURE_DOC_KEY` | Required in production | 64 hex characters. Encrypts reporter identity documents. Without it, document uploads are refused. Back it up: a lost key makes stored documents unreadable. |
   | `VERIFY_BASE_URL` | Optional | Address printed in press ID QR codes. Defaults to the site URL. Set it to the final domain **before** issuing cards. |

2. Run `npm run db:init` in `backend/` against the production database to create the new indexes.
3. Deploy the backend, then the frontend. Both change.
4. `frontend/proxy.ts` no longer proxies `/api`, so large uploads are not cut off at 10 MB. The hosting platform may impose its own request size limit: test a video upload on the live site.

## What changes on the live site

- **Imported news no longer appears automatically.** It waits under Admin → External news until approved. Stories already published are not touched.
- **Only Dinamalar is enabled.** RSS publishers start disabled until their licence is recorded under Admin → News sources.
- **The `reporter` role no longer opens `/admin`.** Add existing reporter accounts under Admin → Reporters & press IDs, verify them, and approve. Until then they cannot file stories.
- **Submitted articles need checks before approval.** An article approved under the old flow must be moved back to "Under review" and approved again before it can be published.
- Unreviewed imported stories are still removed after 7 days. Approved and published ones are kept.

## Publishing rules

A story that is not written by staff needs all of these:

| Check | How it is recorded |
| --- | --- |
| Editorial verification | "Mark verified" on the article |
| Reporter / source verification | "Mark verified" on the article |
| Photograph rights | Confirm rights on the attached photo, or allow publishing without one |
| Publication approval | The Approve action |

External stories also need a successful AI rewrite (or a manual one) and any duplicate warning reviewed. Photographs sent in by reporters or the public stay private until an admin attaches one.

## Press IDs

- Set the organisation details, number format, validity and signatory image under Admin → Press card & public reports.
- The QR code holds only a random token. The verification page reads the live status each time.
- Revoked and replaced cards never become valid again.

## Posters

Upload the newspaper's template under Admin → Posters, enter each area's position in template pixels, and tick "use it for posters". Generation is refused until then. Posters are only made from published articles.

## Public pages

| Path | Purpose |
| --- | --- |
| `/ta/report` | Public news and incident reports |
| `/ta/report/status` | Status lookup with reference number and private code |
| `/ta/reporter` | Reporter application and desk |
| `/verify/<token>` | Press ID verification |

## Not included

- SMS or OTP verification of phone numbers: an admin records it by hand.
- Poster layout: it depends on your template.
- Anything after Module 12 of the brief, which was cut off.
