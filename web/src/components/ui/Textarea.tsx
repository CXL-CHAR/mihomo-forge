import React from "react";
import { cn } from "./utils";

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  mono?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, mono = false, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        "w-full rounded-[10px] bg-[var(--mf-pill-bg)] border border-[var(--mf-divider)] px-3 py-2 text-[13px] text-on-surface placeholder:text-[var(--mf-ink-muted)] transition-[border-color,box-shadow,background-color] duration-150 focus:outline-none focus:bg-[var(--mf-card-bg-hover)] focus:border-[var(--mf-ink-primary)]/35 focus:ring-2 focus:ring-[var(--mf-focus-ring)] disabled:opacity-45",
        mono && "font-mono text-[12.5px] leading-relaxed",
        className
      )}
      {...props}
    />
  )
);
Textarea.displayName = "Textarea";
