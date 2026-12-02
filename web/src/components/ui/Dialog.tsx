import React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "motion/react";
import { X } from "lucide-react";
import { MODAL_VARIANTS, SPRING_CARD } from "../../theme/motion";
import { cn } from "./utils";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
}

export const Dialog: React.FC<DialogProps> = ({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  maxWidthClass = "max-w-xl"
}) => {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-40 backdrop-blur-[4px] animate-in fade-in duration-150"
          style={{ backgroundColor: "var(--mf-glass-backdrop)" }}
        />
        <DialogPrimitive.Content asChild>
          <motion.div
            initial={MODAL_VARIANTS.initial}
            animate={MODAL_VARIANTS.animate}
            exit={MODAL_VARIANTS.exit}
            transition={SPRING_CARD}
            className={cn(
              "glass-drawer-shell fixed left-1/2 top-1/2 z-50 flex max-h-[88vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[18px] text-on-surface focus:outline-none",
              maxWidthClass
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[var(--mf-divider)] px-5 py-4">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-[15px] font-semibold tracking-tight text-on-surface">
                  {title}
                </DialogPrimitive.Title>
                {description && (
                  <DialogPrimitive.Description className="mt-1 text-xs text-on-surface-variant">
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
              <DialogPrimitive.Close asChild>
                <button
                  type="button"
                  aria-label="关闭"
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
          </motion.div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
