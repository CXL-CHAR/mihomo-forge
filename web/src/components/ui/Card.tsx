import React from "react";
import { cn } from "./utils";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: "lowest" | "low" | "container" | "high" | "primary";
}

const TONE_MAP: Record<NonNullable<CardProps["tone"]>, string> = {
  lowest: "bg-surface-lowest",
  low: "bg-surface-low",
  container: "bg-surface-container",
  high: "bg-surface-high",
  primary: "bg-primary-container/60"
};

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ className, tone = "low", ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "rounded-2xl border border-outline-variant/40 transition-colors",
        TONE_MAP[tone],
        className
      )}
      {...props}
    />
  )
);
Card.displayName = "Card";
