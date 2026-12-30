/** The "or" rule between a form's own submit and another way to continue. */
export function AuthDivider() {
  return (
    <div className="flex items-center gap-3 text-micro text-slate-600">
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
      or
      <span aria-hidden="true" className="h-px flex-1 bg-line" />
    </div>
  );
}
