import React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "motion/react";
import { X } from "lucide-react";
import { DRAWER_VARIANTS, SPRING_DRAWER } from "../../theme/motion";
import { cn } from "./utils";

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "md" | "lg" | "xl";
}

const WIDTH_MAP = {
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl"
} as const;

export const Sheet: React.FC<SheetProps> = ({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  footer,
  width = "lg"
}) => {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-40 backdrop-blur-[4px]"
          style={{ backgroundColor: "var(--mf-glass-backdrop)" }}
        />
        <DialogPrimitive.Content asChild>
          <motion.aside
            initial={DRAWER_VARIANTS.initial}
            animate={DRAWER_VARIANTS.animate}
            exit={DRAWER_VARIANTS.exit}
            transition={SPRING_DRAWER}
            className={cn(
              "glass-drawer-shell fixed inset-y-3 right-3 z-50 flex w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[18px] text-on-surface focus:outline-none",
              WIDTH_MAP[width]
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--mf-divider)] px-5 py-4">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-[15px] font-semibold tracking-tight text-on-surface">
                  {title}
                </DialogPrimitive.Title>
                {subtitle && (
                  <DialogPrimitive.Description className="mt-0.5 text-xs text-on-surface-variant">
                    {subtitle}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="关闭抽屉"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </DialogPrimitive.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && (
              <div className="flex items-center justify-end gap-2 border-t border-[var(--mf-divider)] px-5 py-3">
                {footer}
              </div>
            )}
          </motion.aside>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
