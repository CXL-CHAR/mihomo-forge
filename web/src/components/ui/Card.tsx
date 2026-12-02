import React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "./utils";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: "lowest" | "low" | "container" | "high" | "primary";
}

const TONE_MAP: Record<NonNullable<CardProps["tone"]>, string> = {
  lowest: "bg-[var(--mf-card-bg-hover)] border border-[var(--mf-divider)]",
  low: "glass-card",
  container: "glass-card",
  high: "bg-[var(--mf-card-bg-hover)] border border-[var(--mf-card-border)] shadow-[var(--mf-card-shadow)]",
  primary: "glass-card border-[var(--mf-divider)]"
};

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, tone = "low", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "rounded-[18px] transition-[background-color,box-shadow,border-color] duration-200",
        TONE_MAP[tone],
        className
      )}
      {...props}
    />
  )
);
Card.displayName = "Card";

export interface BentoCardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  innerClassName?: string;
  footer?: React.ReactNode;
}

/**
 * Single-Layer Light Liquid Glass Card (zero glass-in-glass nesting).
 * Keeps `innerClassName` and `footer` props for seamless compatibility
 * across all views while rendering one flat frosted plane.
 */
export const BentoCard = React.forwardRef<HTMLDivElement, BentoCardProps>(
  ({ className, innerClassName, interactive = false, footer, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "glass-card rounded-[18px] flex flex-col overflow-hidden",
        interactive && "glass-card-interactive cursor-pointer",
        className
      )}
      {...props}
    >
      <div className={cn("flex-1", innerClassName)}>{children}</div>
      {footer && (
        <div className="border-t border-[var(--mf-divider)] px-4 py-2.5">{footer}</div>
      )}
    </div>
  )
);
BentoCard.displayName = "BentoCard";

export type KpiPillTone = "success" | "primary" | "warning" | "danger" | "neutral";

export interface KpiGlassCardProps {
  title: React.ReactNode;
  value: React.ReactNode;
  pill?: React.ReactNode;
  pillTone?: KpiPillTone;
  tip?: React.ReactNode;
  tipTone?: "primary" | "danger" | "success";
  accentColor?: string;
  icon?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}

const KPI_PILL_STYLE: Record<KpiPillTone, { dot: string; badge: string }> = {
  success: {
    dot: "bg-success",
    badge: "bg-success-container text-on-success-container border border-success/20"
  },
  primary: {
    dot: "bg-[var(--mf-ink-primary)]",
    badge: "bg-[var(--mf-pill-subtle)] text-on-surface border border-[var(--mf-divider)]"
  },
  warning: {
    dot: "bg-warning",
    badge: "bg-warning-container text-on-warning-container border border-warning/20"
  },
  danger: {
    dot: "bg-error",
    badge: "bg-error-container text-on-error-container border border-error/20"
  },
  neutral: {
    dot: "bg-[var(--mf-ink-muted)]",
    badge: "bg-[var(--mf-pill-subtle)] text-on-surface-variant border border-transparent"
  }
};

/**
 * Single-Layer Monochrome Frosted KPI Card.
 * Quiet minimal header, crisp tabular figure, restrained semantic dot,
 * and optional hairline footer action row.
 */
export const KpiGlassCard: React.FC<KpiGlassCardProps> = ({
  title,
  value,
  pill,
  pillTone = "neutral",
  tip,
  tipTone = "primary",
  accentColor,
  icon,
  onClick,
  className
}) => {
  const pillStyle = KPI_PILL_STYLE[pillTone];
  const tipTextTone =
    tipTone === "danger"
      ? "text-on-error-container"
      : tipTone === "success"
        ? "text-on-success-container"
        : "text-on-surface-variant";

  const content = (
    <>
      <div className="px-4 py-3.5 flex flex-col gap-2 text-left">
        <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-on-surface-variant">
          <span className="flex items-center gap-2 min-w-0">
            <span
              className={cn("h-1.5 w-1.5 rounded-full shrink-0", !accentColor && pillStyle.dot)}
              style={accentColor ? { backgroundColor: accentColor } : undefined}
            />
            <span className="truncate">{title}</span>
          </span>
          {icon && <span className="text-[var(--mf-ink-muted)] shrink-0">{icon}</span>}
        </div>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[21px] font-semibold tracking-tight leading-none text-on-surface tabular-nums">
            {value}
          </span>
          {pill != null && (
            <span
              className={cn(
                "inline-flex items-center rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium leading-tight",
                pillStyle.badge
              )}
            >
              {pill}
            </span>
          )}
        </div>
      </div>

      {tip != null && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--mf-divider)] px-4 py-2">
          <p className={cn("flex-1 truncate text-left text-[11.5px]", tipTextTone)}>
            {tip}
          </p>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--mf-ink-muted)]" />
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "glass-card glass-card-interactive w-full rounded-[18px] flex flex-col text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]",
          className
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div className={cn("glass-card rounded-[18px] flex flex-col", className)}>
      {content}
    </div>
  );
};
