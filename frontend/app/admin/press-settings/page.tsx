import type { Metadata } from "next";
import { apiGet } from "@/lib/api";
import { requireStaffPage } from "@/lib/admin";
import { PressSettingsForm, type PlatformSettings } from "@/components/admin/PressSettingsForm";

export const metadata: Metadata = { title: "Press card & public reports" };

export default async function PressSettings() {
  const user = await requireStaffPage("/admin/press-settings", "settings.manage");
  const data = await apiGet<PlatformSettings>("/admin/platform-settings");
  return (
    <div className="max-w-4xl space-y-4">
      <h1 className="headline text-3xl">Press card & public reports</h1>
      <PressSettingsForm initial={data} canSign={user.role === "admin" || user.role === "super_admin"} />
    </div>
  );
}
