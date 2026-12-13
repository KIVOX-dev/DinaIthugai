import { MediaAsset, type ArticleDoc } from "../models";
import { ServiceError } from "../services/common";

type Gateable = Pick<ArticleDoc, "source" | "checks" | "featuredImage" | "noImageApproved" | "external">;

const blocked = (message: string) => new ServiceError("conflict", message);

/** External articles may only move on once the AI rewrite succeeded (or an editor rewrote it by hand). */
function assertRewritten(a: Gateable) {
  if (a.source !== "external") return;
  const st = a.external?.ai?.status;
  if (st !== "done" && st !== "manual") {
    throw blocked("This external article has no accepted rewrite yet. Run the AI rewrite again or rewrite it by hand and mark it as manually rewritten.");
  }
  if ((a.external?.duplicates?.length ?? 0) > 0 && !a.external?.duplicateReviewed) {
    throw blocked("Possible duplicates were found. Review them and mark the duplicate check as done first.");
  }
}

/** Approval needs the editorial check and the reporter/source check, recorded separately. */
export function assertApprovable(a: Gateable) {
  assertRewritten(a);
  if (!a.checks?.editorial?.ok) throw blocked("Record the editorial verification before approving.");
  if (!a.checks?.source?.ok) throw blocked("Record the reporter / source verification before approving.");
}

/**
 * Publication needs every check: editorial, source, publication approval, and either a photograph whose rights an admin
 * confirmed or an explicit "publish without a photograph" decision.
 */
export async function assertPublishable(a: Gateable) {
  assertRewritten(a);
  if (!a.checks?.editorial?.ok) throw blocked("Editorial verification is missing.");
  if (!a.checks?.source?.ok) throw blocked("Reporter / source verification is missing.");
  if (!a.checks?.publication?.ok) throw blocked("The article must be approved for publication first. If it was approved before these checks existed, move it back to Under review and approve it again.");
  if (a.featuredImage) {
    const m = await MediaAsset.findById(a.featuredImage).select("rights kind").lean();
    if (!m?.rights?.confirmedAt) throw blocked("Confirm the usage rights of the attached photograph before publishing.");
    if (!a.checks?.photoRights?.ok) throw blocked("Photograph rights verification is missing.");
  } else if (!a.noImageApproved) {
    throw blocked("Attach a photograph, or explicitly allow publication without one.");
  }
}
