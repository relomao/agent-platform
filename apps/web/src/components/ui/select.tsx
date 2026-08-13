export function Select({
  value,
  onValueChange,
  className = "",
  children,
}: {
  value?: string;
  onValueChange?: (v: string) => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onValueChange?.(e.target.value)}
      className={`w-full bg-bg border border-line rounded-lg px-3 py-2 text-sm text-zinc-100 focus:border-indigo-500 outline-none ${className}`}
    >
      {children}
    </select>
  );
}
export function SelectItem({ value, children }: { value: string; children: React.ReactNode }) {
  return <option value={value}>{children}</option>;
}
