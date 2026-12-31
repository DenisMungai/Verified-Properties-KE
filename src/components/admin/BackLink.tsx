import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** The "Back to …" link at the top of an admin detail page. The negative margin keeps the 44px target from pushing the heading down. */
export function BackLink({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={href}
      className="-my-3 inline-flex min-h-control items-center gap-1 self-start text-small font-medium text-emerald-700 hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {children}
    </Link>
  );
}
