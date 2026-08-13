import { forwardRef } from "react";

type Variant = "default" | "outline" | "ghost";
interface Props extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
}

export const Button = forwardRef<HTMLButtonElement, Props>(
  ({ variant = "default", className = "", ...props }, ref) => {
    const base =
      "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:opacity-50 disabled:pointer-events-none";
    const styles =
      variant === "outline"
        ? "border border-line text-zinc-200 hover:bg-card"
        : variant === "ghost"
          ? "text-zinc-300 hover:bg-card"
          : "bg-indigo-600 hover:bg-indigo-500 text-white";
    return <button ref={ref} className={`${base} ${styles} ${className}`} {...props} />;
  },
);
Button.displayName = "Button";
