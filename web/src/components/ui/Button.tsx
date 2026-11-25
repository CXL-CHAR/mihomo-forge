import React from "react";
import { motion, type HTMLMotionProps } from "motion/react";
import { cn } from "./utils";

export type ButtonVariant = "filled" | "tonal" | "outlined" | "text" | "danger";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends Omit<HTMLMotionProps<"button">, "ref"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  filled:
    "bg-primary text-on-primary shadow-sm hover:brightness-105 active:brightness-95",
  tonal:
    "bg-secondary-container text-on-secondary-container hover:brightness-95 dark:hover:brightness-110",
  outlined:
    "bg-transparent border border-outline-variant text-on-surface hover:bg-surface-high/60",
  text:
    "bg-transparent text-on-surface-variant hover:bg-surface-high/70 hover:text-on-surface",
  danger:
    "bg-error-container text-on-error-container hover:brightness-95 dark:hover:brightness-110"
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs rounded-full gap-1.5",
  md: "h-9 px-4 text-[13px] rounded-full gap-2",
  lg: "h-10 px-5 text-sm rounded-full gap-2",
  icon: "h-9 w-9 p-0 rounded-full justify-center"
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
          "inline-flex items-center justify-center font-medium select-none cursor-pointer transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-45 disabled:pointer-events-none",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          active && variant === "outlined" && "bg-primary-container text-on-primary-container border-primary/40",
          active && variant === "tonal" && "bg-primary-container text-on-primary-container",
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
