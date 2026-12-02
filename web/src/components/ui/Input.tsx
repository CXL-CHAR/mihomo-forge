import React from "react";
import { cn } from "./utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  mono?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, mono = false, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-9 w-full rounded-[10px] bg-[var(--mf-pill-bg)] border border-[var(--mf-divider)] px-3 text-[13px] text-on-surface placeholder:text-[var(--mf-ink-muted)] transition-[border-color,box-shadow,background-color] duration-150 focus:outline-none focus:bg-[var(--mf-card-bg-hover)] focus:border-[var(--mf-ink-primary)]/35 focus:ring-2 focus:ring-[var(--mf-focus-ring)] disabled:opacity-45",
        mono && "font-mono text-[12.5px]",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
