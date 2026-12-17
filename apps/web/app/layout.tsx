import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";
import { AnalyticsBeacon } from "@/components/analytics/beacon";
import { ConsentBanner } from "@/components/feedback/consent-banner";
import { DomainMoveNotice } from "@/components/feedback/domain-move";
import { SameDomainLinks } from "@/components/feedback/same-domain-links";
import { Providers } from "@/lib/providers";
import { THEME_BOOTSTRAP } from "@/lib/theme";
import { CRYPTO_SHARE } from "@/lib/network-copy";

const sans = localFont({ src: "../public/brand/fonts/instrument-sans-latin-variable.woff2", weight: "400 700", style: "normal", variable: "--font-instrument-sans", display: "swap" });
const mono = localFont({
  src: [
    { path: "../public/brand/fonts/ibm-plex-mono-latin-400.woff2", weight: "400", style: "normal" },
    { path: "../public/brand/fonts/ibm-plex-mono-latin-500.woff2", weight: "500", style: "normal" },
    { path: "../public/brand/fonts/ibm-plex-mono-latin-600.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-plex-mono",
  display: "swap",
});

const SITE_TITLE = CRYPTO_SHARE?.title ?? "Rooq | Private markets for everything on-chain";
const SHARE_DESCRIPTION =
  CRYPTO_SHARE?.description ??
  "Trade stocks, crypto and more on-chain, on spot or with leverage, while your balances and positions stay out of public view. Testnet.";

export const metadata: Metadata = {
  title: { default: SITE_TITLE, template: "%s | Rooq" },
  keywords: ["private trading", "on-chain markets", "private perps", "stock tokens", "crypto", "tokenized stocks", "perpetuals", "private perps", "private spot", "zero-knowledge", "Robinhood Chain", "TSLA", "USDG"],
  description: SHARE_DESCRIPTION,
  applicationName: "Rooq",
  robots: { index: true, follow: true },
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3200"),
  // Share images come from each route's opengraph-image file, so a link previews the page it opens.
  openGraph: { title: SITE_TITLE, description: SHARE_DESCRIPTION, siteName: "Rooq", type: "website" },
  twitter: { card: "summary_large_image", title: SITE_TITLE, description: SHARE_DESCRIPTION },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0C0F10" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      </head>
      <body suppressHydrationWarning>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <Providers>
          {children}
          <DomainMoveNotice />
        </Providers>
        <AnalyticsBeacon />
        <ConsentBanner />
        <SameDomainLinks />
      </body>
    </html>
  );
}
