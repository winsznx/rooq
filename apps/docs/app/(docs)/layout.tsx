import type { ReactNode } from "react";
import { DocsChrome } from "@/components/docs-chrome";
import { Footer } from "@/components/footer";

export default function DocsLayout({ children }: { children: ReactNode }) {
  return <DocsChrome footer={<Footer />}>{children}</DocsChrome>;
}
