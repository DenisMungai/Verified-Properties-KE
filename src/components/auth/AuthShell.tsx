import type { ReactNode } from "react";
import Image from "next/image";
import { Check } from "lucide-react";
import livingRoomImage from "@/assets/images/auth-living-room.jpg";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/lib/cn";

const POINTS = ["Clear listings", "Reviewed listers", "Better decisions"] as const;

/**
 * Design "04 — Sign In": story panel on the left (lg+) filled edge to edge by a decorative
 * living-room photo, with the brand copy on top; form on warm canvas on the right, under the
 * solid header. Below lg the form stands alone.
 */
export function AuthShell({
  title,
  subtitle,
  headerless = false,
  subtitleFromSm = false,
  children,
}: {
  title: string;
  subtitle: string;
  /** The page hides the site header and footer (CHROME_HIDDEN_PATHS), so the shell fills the whole screen. */
  headerless?: boolean;
  /** Hide the subtitle on phones (< sm) so a long form fits without scrolling. */
  subtitleFromSm?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]",
        headerless ? "min-h-dvh" : "min-h-[calc(100dvh-67px)]",
      )}
    >
      <aside className="relative isolate hidden overflow-hidden bg-emerald-700 px-10 py-14 text-white lg:flex xl:px-16">
        <Image
          src={livingRoomImage}
          alt=""
          fill
          placeholder="blur"
          sizes="(min-width: 1024px) 48vw, 0px"
          className="-z-20 object-cover object-center"
        />
        {/* Dark at the top and bottom behind the white text, lighter in the middle so the room shows. */}
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-ink/85 via-ink/35 to-ink/85" />
        <div className="flex w-full max-w-[34rem] flex-col justify-between gap-8">
          {/* No brand name here: the logo link above the form carries it. */}
          <div className="flex flex-col gap-4">
            <p className="max-w-sm text-display-sm text-white">Your next chapter starts with a place.</p>
            <p className="max-w-md text-body text-white/90">
              Save homes you love, manage enquiries and connect with reviewed property professionals.
            </p>
          </div>
          <div className="flex items-center gap-3 text-body text-white/90">
            <Check aria-hidden="true" className="size-4 shrink-0 text-white" />
            <ul className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {POINTS.map((point, index) => (
                <li key={point} className="flex items-center gap-3">
                  {index > 0 && <span aria-hidden="true">·</span>}
                  {point}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>
      {/* Small top padding and, from lg, centred: the whole form fits on short laptop and phone screens. */}
      <div className="flex justify-center bg-canvas px-4 py-4 sm:py-6 md:px-6 lg:items-center lg:px-12 lg:py-4">
        <div className="flex w-full max-w-[32rem] flex-col gap-4 sm:gap-6">
          {/* With no site header, the logo is the page's way home. */}
          {headerless && <Logo className="self-start" />}
          <div className="flex flex-col gap-2">
            <h1 className="text-display-sm">{title}</h1>
            <p className={cn("text-body text-slate-600", subtitleFromSm && "hidden sm:block")}>{subtitle}</p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
