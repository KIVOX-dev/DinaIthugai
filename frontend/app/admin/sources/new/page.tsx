import type { Metadata } from "next";
import { apiGet } from "@/lib/api";
import { requireStaffPage } from "@/lib/admin";
import { SourceForm } from "@/components/admin/SourceForm";

export const metadata: Metadata = { title: "Add news source" };

export default async function NewSource() {
  await requireStaffPage("/admin/sources/new", "sources.manage");
  const { dinamalarSections } = await apiGet<{ dinamalarSections: { key: string; name: string }[] }>("/admin/sources");
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="headline text-3xl">Add news source</h1>
      <SourceForm source={null} sections={dinamalarSections} />
    </div>
  );
}
