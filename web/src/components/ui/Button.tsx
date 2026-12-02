import React from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { cn } from "./utils";

export type ButtonVariant = "filled" | "primary" | "tonal" | "outlined" | "text" | "danger";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends Omit<HTMLMotionProps<"button">, "ref"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  filled:
    "btn-liquid-primary active:opacity-85",
  primary:
    "btn-liquid-primary active:opacity-85",
  tonal:
    "bg-[var(--mf-pill-subtle)] text-on-surface border border-[var(--mf-divider)] hover:bg-[var(--mf-nav-active-bg)]",
  outlined:
    "bg-[var(--mf-pill-bg)] border border-[var(--mf-divider)] text-on-surface shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:bg-[var(--mf-card-bg-hover)]",
  text:
    "bg-transparent text-on-surface-variant border border-transparent hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface",
  danger:
    "bg-error-container text-on-error-container border border-error/20 hover:bg-error/15"
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs rounded-full gap-1.5",
  md: "h-9 px-4 text-[13px] rounded-full gap-2",
  lg: "h-10 px-5 text-sm rounded-[12px] gap-2",
  icon: "h-8 w-8 p-0 rounded-[9px] justify-center"
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "tonal", size = "md", active = false, type = "button", disabled, ...props }, ref) => {
    return (
      <motion.button
        ref={ref}
        type={type}
        disabled={disabled}
        whileTap={disabled ? undefined : { scale: 0.97 }}
        transition={{ duration: 0.12 }}
        className={cn(
          "inline-flex items-center justify-center font-medium select-none cursor-pointer transition-[background-color,box-shadow,opacity,border-color,color] duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] disabled:opacity-45 disabled:cursor-not-allowed disabled:pointer-events-none",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active &&
            (variant === "outlined" || variant === "tonal") &&
            "bg-[var(--mf-btn-primary)] text-[var(--mf-btn-on-primary)] border-transparent hover:bg-[var(--mf-btn-primary-hover)] hover:opacity-92",
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
