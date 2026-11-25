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
        "h-9 w-full rounded-xl bg-surface-lowest border border-outline-variant/75 px-3 text-[13px] text-on-surface placeholder:text-on-surface-variant/55 transition-all focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50",
        mono && "font-mono text-[12.5px]",
        className
      )}
      {...props}
    />
  )
);
Input.displayName = "Input";
