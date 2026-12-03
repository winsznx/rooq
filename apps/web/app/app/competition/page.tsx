import type { Metadata } from "next";
import { Competition } from "@/components/private/competition";

export const metadata: Metadata = { title: "Competition" };

export default function Page() {
  return <Competition />;
}
