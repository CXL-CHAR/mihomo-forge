import React from "react";
import { motion } from "motion/react";
import { SPRING_NAV } from "../../theme/motion";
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
  return (
    <div
      role="tablist"
      className={cn(
        "inline-flex items-center gap-1 rounded-full bg-surface-container p-1 border border-outline-variant/40",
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
              "relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium cursor-pointer select-none transition-colors",
              active ? "text-on-primary-container" : "text-on-surface-variant hover:text-on-surface"
            )}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={SPRING_NAV}
                className="absolute inset-0 rounded-full bg-primary-container shadow-xs"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.label}
              {item.badge != null && (
                <span
                  className={cn(
                    "inline-flex items-center justify-center rounded-full px-1.5 py-0.2 text-[11px]",
                    active
                      ? "bg-primary/15 text-on-primary-container"
                      : "bg-surface-highest text-on-surface-variant"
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
