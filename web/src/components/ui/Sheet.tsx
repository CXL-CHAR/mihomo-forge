import React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { motion } from "motion/react";
import { X } from "lucide-react";
import { SPRING_DRAWER } from "../../theme/motion";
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
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[2px]" />
        <DialogPrimitive.Content asChild>
          <motion.aside
            initial={{ x: "100%", opacity: 0.7 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0.6 }}
            transition={SPRING_DRAWER}
            className={cn(
              "fixed inset-y-3 right-3 z-50 flex w-[calc(100vw-1.5rem)] flex-col rounded-3xl border border-outline-variant/60 bg-surface-lowest text-on-surface shadow-2xl focus:outline-none",
              WIDTH_MAP[width]
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-outline-variant/40 px-6 py-4">
              <div className="min-w-0">
                <DialogPrimitive.Title className="text-base font-semibold text-on-surface">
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
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-high cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </DialogPrimitive.Close>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
            {footer && (
              <div className="flex items-center justify-end gap-2.5 border-t border-outline-variant/40 bg-surface-low/60 px-6 py-3.5 rounded-b-3xl">
                {footer}
              </div>
            )}
          </motion.aside>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
};
