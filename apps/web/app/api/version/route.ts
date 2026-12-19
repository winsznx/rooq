import { NextResponse } from "next/server";

/** The build this deployment serves, so an open tab can tell it's running an older one and offer a refresh. */
export const dynamic = "force-dynamic";

export function GET(): NextResponse {
  return NextResponse.json({ build: process.env.NEXT_PUBLIC_DEPLOY_ID ?? null }, { headers: { "cache-control": "no-store" } });
}
