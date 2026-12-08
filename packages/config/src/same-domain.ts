import { onVisitorDomain } from "./sites";

/** Links marked data-keep-domain (the rooq.space notice's "Go to rooq.trade") are meant to cross domains and are left alone. */
const SITE_LINK = "a[href*='rooq.trade']:not([data-keep-domain]),a[href*='rooq.space']:not([data-keep-domain])";

function rewrite(root: ParentNode): void {
  const hostname = window.location.hostname;
  for (const a of root.querySelectorAll<HTMLAnchorElement>(SITE_LINK)) {
    const href = a.getAttribute("href");
    if (!href) continue;
    const next = onVisitorDomain(href, hostname);
    if (next !== href) a.setAttribute("href", next);
  }
}

/**
 * Keeps every link to a sibling site on the domain the visitor is already on, for links rendered now or later. Links are
 * built from build-time URLs, so a rooq.trade page would otherwise send people to docs.rooq.space. Returns a cleanup.
 */
export function followVisitorDomain(): () => void {
  rewrite(document);
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === "attributes" && m.target instanceof HTMLAnchorElement) rewrite(m.target.parentNode ?? document);
      for (const node of m.addedNodes) if (node instanceof Element) rewrite(node.parentNode ?? node);
    }
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["href"] });
  return () => observer.disconnect();
}
