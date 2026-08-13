type Variant = "default" | "secondary" | "outline";
export function Badge({
  variant = "default",
  className = "",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: Variant }) {
  const styles =
    variant === "secondary"
      ? "bg-indigo-500/15 text-indigo-300"
      : variant === "outline"
        ? "border border-line text-zinc-400"
        : "bg-zinc-700/50 text-zinc-200";
  return (
    <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] ${styles} ${className}`} {...props} />
  );
}
