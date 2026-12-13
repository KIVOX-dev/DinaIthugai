import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGetOrNull } from "@/lib/api";
import { requireStaffPage } from "@/lib/admin";
import type { ApplicationDetail } from "@/lib/platform-types";
import { ReporterAdmin } from "@/components/admin/ReporterAdmin";

export const metadata: Metadata = { title: "Reporter application" };

export default async function ReporterPage({ params }: PageProps<"/admin/reporters/[id]">) {
  const { id } = await params;
  await requireStaffPage(`/admin/reporters/${id}`, "reporters.manage");
  const data = await apiGetOrNull<ApplicationDetail>(`/admin/reporters/${id}`);
  if (!data) notFound();
  return (
    <div className="space-y-4">
      <div>
        <Link href="/admin/reporters" className="text-sm">
          ← All reporters
        </Link>
        <h1 className="headline text-3xl">{data.application.fullName || "Reporter application"}</h1>
      </div>
      <ReporterAdmin data={data} />
    </div>
  );
}
