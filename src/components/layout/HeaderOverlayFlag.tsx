"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** Scrolled less than this (px) counts as "at the top", where the header sits clear over the hero. */
const CLEAR_SCROLL_LIMIT = 16;

/** Pages whose photo runs up behind the header: only the home hero (auth pages use the solid header). */
export const CLEAR_HEADER_PATHS: ReadonlySet<string> = new Set(["/"]);

/** Pages shown without the site header and footer: the auth pages (the owner's call, 2026-12-30). */
export const CHROME_HIDDEN_PATHS: ReadonlySet<string> = new Set([
  "/sign-in",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
]);

/**
 * Renders a hidden marker inside the header for the state the page chrome should take.
 * `data-site-chrome-hidden`: SiteHeader hides itself with `has-[…]` and SiteFooter with
 * `[body:has(…)_&]`. `data-header-overlay`: the header is clear over a photo, at the top. Both are
 * prerendered, so the header stays a server component and those pages arrive in the right state,
 * with no flash. Elsewhere it renders nothing: solid header, footer shown.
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

  if (CHROME_HIDDEN_PATHS.has(pathname)) return <span data-site-chrome-hidden hidden />;
  if (!CLEAR_HEADER_PATHS.has(pathname) || !atTop) return null;
  return <span data-header-overlay hidden />;
}
