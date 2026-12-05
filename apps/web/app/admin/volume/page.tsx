import { VolumeView } from "@/components/admin/volume-view";
import { adminPageMetadata, requireAdmin } from "@/lib/admin/session";

export const generateMetadata = adminPageMetadata("Volume");

export default async function AdminVolumePage(): Promise<React.JSX.Element> {
  await requireAdmin();
  return <VolumeView />;
}
