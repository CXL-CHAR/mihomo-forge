import React from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2, Info, AlertTriangle, X } from "lucide-react";
import { useForge } from "../../store/useForgeStore";
import { SPRING_CARD } from "../../theme/motion";
import { cn } from "./utils";

const LEVEL_STYLES = {
  ok: {
    box: "bg-success-container text-on-success-container border-success/25",
    icon: CheckCircle2
  },
  info: {
    box: "bg-secondary-container text-on-secondary-container border-outline-variant/50",
    icon: Info
  },
  warn: {
    box: "bg-warning-container text-on-warning-container border-warning/30",
    icon: AlertTriangle
  },
  error: {
    box: "bg-error-container text-on-error-container border-error/30",
    icon: AlertCircle
  }
} as const;

export const Toaster: React.FC = () => {
  const { toasts, dismissToast } = useForge();

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[60] flex max-w-sm flex-col gap-2"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const style = LEVEL_STYLES[t.level];
          const Icon = style.icon;
          return (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.95 }}
              transition={SPRING_CARD}
              className={cn(
                "pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-4 py-3 shadow-lg backdrop-blur-md",
                style.box
              )}
            >
              <Icon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium leading-snug">{t.title}</div>
                {t.detail && (
                  <div className="mt-0.5 text-[11.5px] opacity-85 leading-relaxed break-words">
                    {t.detail}
                  </div>
                )}
              </div>
              {t.actionLabel && t.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    t.onAction?.();
                    dismissToast(t.id);
                  }}
                  className="shrink-0 rounded-full bg-black/10 px-2.5 py-1 text-xs font-semibold hover:bg-black/15 cursor-pointer dark:bg-white/15"
                >
                  {t.actionLabel}
                </button>
              )}
              <button
                type="button"
                aria-label="关闭通知"
                onClick={() => dismissToast(t.id)}
                className="shrink-0 rounded-full p-0.5 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
