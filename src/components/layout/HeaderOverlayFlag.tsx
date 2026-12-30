"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** Scrolled less than this (px) counts as "at the top", where the header sits clear over the hero. */
const CLEAR_SCROLL_LIMIT = 16;

/** Pages whose photo runs up behind the header: only the home hero (auth pages use the solid header). */
export const CLEAR_HEADER_PATHS: ReadonlySet<string> = new Set(["/"]);

/** Pages shown without the site header at all (the owner's call, 2026-12-30). */
export const HIDDEN_HEADER_PATHS: ReadonlySet<string> = new Set(["/sign-in", "/sign-up", "/forgot-password", "/reset-password"]);

/**
 * Renders a hidden marker inside the header for the state it should take. SiteHeader styles itself
 * with `has-[[data-header-hidden]]` (not shown) and `has-[[data-header-overlay]]` (clear over a
 * photo, at the top) variants, so the header stays a server component and those pages prerender in
 * the right state, with no flash. Elsewhere it renders nothing: solid.
 */
export function HeaderOverlayFlag() {
  const pathname = usePathname();
  const [atTop, setAtTop] = useState(true);

  useEffect(() => {
    function update() {
      setAtTop(window.scrollY < CLEAR_SCROLL_LIMIT);
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  if (HIDDEN_HEADER_PATHS.has(pathname)) return <span data-header-hidden hidden />;
  if (!CLEAR_HEADER_PATHS.has(pathname) || !atTop) return null;
  return <span data-header-overlay hidden />;
}
