import type { ReactNode } from "react";
import { BlogChrome } from "@/components/blog/blog-chrome";
import { Footer } from "@/components/footer";

export default function BlogLayout({ children }: { children: ReactNode }) {
  return <BlogChrome footer={<Footer />}>{children}</BlogChrome>;
}
