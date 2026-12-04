"use client";

import { reopenConsent } from "@rooq/ui/consent";

/** Reopens the consent banner so a visitor can change what they allowed. */
export function CookieSettingsButton({ className }: { className?: string }) {
  return (
    <button className={className} onClick={reopenConsent} type="button">
      Cookie settings
    </button>
  );
}
