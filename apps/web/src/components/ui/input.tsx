import { forwardRef } from "react";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = "", ...props }, ref) => (
    <input
      ref={ref}
      className={`w-full bg-bg border border-line rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-muted focus:border-indigo-500 outline-none transition ${className}`}
      {...props}
    />
  ),
);
Input.displayName = "Input";

export const Label = ({ className = "", ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) => (
  <label className={`text-[12px] text-muted ${className}`} {...props} />
);
Label.displayName = "Label";
