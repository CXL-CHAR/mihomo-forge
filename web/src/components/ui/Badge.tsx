import React from "react";
import { cn } from "./utils";

export type BadgeVariant =
  | "default"
  | "primary"
  | "secondary"
  | "tertiary"
  | "success"
  | "warning"
  | "error"
  | "outline";

const VARIANT_MAP: Record<BadgeVariant, string> = {
  default: "bg-[var(--mf-pill-subtle)] text-on-surface-variant border border-transparent",
  primary: "bg-[var(--mf-nav-active-bg)] text-on-surface border border-[var(--mf-divider)] font-semibold",
  secondary: "bg-[var(--mf-pill-subtle)] text-on-surface-variant border border-transparent",
  tertiary: "bg-[var(--mf-pill-subtle)] text-on-surface-variant border border-transparent",
  success: "bg-success-container text-on-success-container border border-success/20",
  warning: "bg-warning-container text-on-warning-container border border-warning/20",
  error: "bg-error-container text-on-error-container border border-error/20",
  outline: "bg-transparent text-on-surface-variant border border-[var(--mf-divider)]"
};

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

export const Badge: React.FC<BadgeProps> = ({ className, variant = "default", ...props }) => (
  <span
    className={cn(
      "inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap",
      VARIANT_MAP[variant],
      className
    )}
    {...props}
  />
);
