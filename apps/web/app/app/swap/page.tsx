import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrivateSwap } from "@/components/private/spot";
import { SPOT_ENABLED } from "@/lib/private/markets";

export const metadata: Metadata = { title: "Swap" };

export default function Page() {
  if (!SPOT_ENABLED) notFound();
  return <PrivateSwap />;
}
