import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ApiError, apiGet } from "@/lib/api";
import { requireStaffPage } from "@/lib/admin";
import { TRANSITIONS, checkTransition, type ArticleStatus } from "@/lib/shared/article-states";
import type { EditArticle, SiteData } from "@/lib/types";
import { StaffWorkspace } from "@/components/admin/StaffWorkspace";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ModerationPanel } from "@/components/admin/ModerationPanel";
import { PosterPanel } from "@/components/admin/PosterPanel";
import { can } from "@/lib/shared/permissions";
import { isModerated, SOURCE_LABELS } from "@/lib/shared/article-states";
import type { ModerationDetail, PosterRow, PosterTemplateDTO } from "@/lib/platform-types";

export const metadata: Metadata = { title: "Edit article" };

export default async function AdminArticle({ params }: PageProps<"/admin/articles/[id]">) {
  const { id } = await params;
  const user = await requireStaffPage(`/admin/articles/${id}`);
  let article: EditArticle;
  try {
    article = (await apiGet<{ article: EditArticle }>(`/articles/${id}`)).article;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) notFound();
    throw e;
  }
  const moderated = isModerated(article.source) && article.can.review;
  const posters = article.status === "published" && can(user, "posters.manage");
  const [site, editors, detail, templates, history] = await Promise.all([
    apiGet<SiteData>("/public/site", { lang: "en" }),
    article.can.review ? apiGet<{ items: { id: string; name: string; role: string }[] }>("/admin/editors").then((r) => r.items) : Promise.resolve([]),
    moderated ? apiGet<ModerationDetail>(`/admin/moderation/${id}`) : Promise.resolve(null),
    posters ? apiGet<{ items: PosterTemplateDTO[] }>("/admin/posters/templates").then((r) => r.items) : Promise.resolve([]),
    posters ? apiGet<{ items: PosterRow[] }>("/admin/posters/history", { article: id }).then((r) => r.items) : Promise.resolve([]),
  ]);
  // Same rule the server enforces: only offer the actions this user may actually perform.
  const allowed = TRANSITIONS[article.status as ArticleStatus].filter((to) => checkTransition({ from: article.status as ArticleStatus, to, source: article.source, actor: user, isOwner: article.can.owner }).ok);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="headline text-2xl sm:text-3xl">{article.title.en || article.title.ta || (detail?.external?.originalTitle ? `[original] ${detail.external.originalTitle}` : "(untitled)")}</h1>
        <StatusBadge status={article.status} lang="en" />
        {article.source !== "staff" && <span className="rounded bg-paper px-2 py-0.5 text-xs font-bold text-ink2">{SOURCE_LABELS[article.source]?.en}</span>}
      </div>
      {detail && (
        <details open className="rounded border border-rule bg-paper2 p-3">
          <summary className="headline cursor-pointer text-xl">Verification & photograph</summary>
          <div className="mt-3">
            <ModerationPanel article={article} detail={detail} canMedia={article.can.media} />
          </div>
        </details>
      )}
      {posters && <PosterPanel articleId={id} templates={templates} history={history} />}
      <StaffWorkspace key={`${article.featuredImage}:${detail?.external?.ai.at ?? ""}`} article={article} tree={site.tree} allowed={allowed} editors={editors} maxImages={site.settings.maxImages} />
    </div>
  );
}
