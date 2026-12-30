import { cn } from "@/lib/cn";

/** The "or" rule between a form's own submit and another way to continue. */
export function AuthDivider({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-3 text-micro text-slate-600", className)}>
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
      or
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
    </div>
  );
}
