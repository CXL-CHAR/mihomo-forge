import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { SPRING_PILL } from "../../theme/motion";
import { cn } from "./utils";

export interface SegmentedTabItem<T extends string> {
  value: T;
  label: React.ReactNode;
  badge?: React.ReactNode;
}

export interface SegmentedTabsProps<T extends string> {
  layoutId: string;
  value: T;
  onChange: (val: T) => void;
  items: SegmentedTabItem<T>[];
  className?: string;
}

export function SegmentedTabs<T extends string>({
  layoutId,
  value,
  onChange,
  items,
  className
}: SegmentedTabsProps<T>) {
  const prefersReduced = useReducedMotion();

  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center gap-0.5 rounded-[11px] bg-[var(--mf-pill-subtle)] p-[3px]",
        className
      )}
    >
      {items.map((item) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.value)}
            className={cn(
              "relative inline-flex h-7 items-center gap-1.5 rounded-[8px] px-3 text-[12.5px] font-medium cursor-pointer select-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]",
              active
                ? "text-on-surface font-semibold"
                : "text-on-surface-variant hover:text-on-surface"
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={prefersReduced ? { duration: 0.01 } : SPRING_PILL}
                className="glass-white-chip absolute inset-0 rounded-[8px]"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.label}
              {item.badge != null && (
                <span
                  className={cn(
                    "font-mono text-[11px] tabular-nums",
                    active ? "text-on-surface-variant" : "text-[var(--mf-ink-muted)]"
                  )}
                >
                  {item.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
