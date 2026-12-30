import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { cn } from "../../components/ui/utils";

/* ==================== Switch (Native accessible button) ==================== */

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

export const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ className, checked, defaultChecked, onCheckedChange, disabled, onClick, ...props }, ref) => {
    const [internal, setInternal] = useState(Boolean(defaultChecked));
    const isControlled = typeof checked === "boolean";
    const active = isControlled ? checked : internal;

    const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      onClick?.(e);
      if (disabled || e.defaultPrevented) return;
      const next = !active;
      if (!isControlled) setInternal(next);
      onCheckedChange?.(next);
    };

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={active}
        data-state={active ? "checked" : "unchecked"}
        disabled={disabled}
        onClick={handleClick}
        className={cn(
          "peer inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border-0 p-[3px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] disabled:cursor-not-allowed disabled:opacity-45",
          active ? "bg-[var(--mf-switch-on)]" : "bg-[var(--mf-switch-off)]",
          className
        )}
        {...props}
      >
        <span
          className={cn(
            "pointer-events-none block h-[18px] w-[18px] rounded-full bg-[var(--mf-switch-knob)] shadow-sm transition-transform duration-150",
            active ? "translate-x-[16px]" : "translate-x-0"
          )}
        />
      </button>
    );
  }
);
Switch.displayName = "Switch";

/* ==================== Select (Native <select> — ultra fast & mobile friendly) ==================== */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  value: string;
  onValueChange: (val: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}

export const Select: React.FC<SelectProps> = ({
  value,
  onValueChange,
  options,
  placeholder = "请选择",
  className,
  disabled,
  "aria-label": ariaLabel
}) => {
  const hasCurrent = options.some((o) => o.value === value);
  return (
    <div className={cn("relative inline-flex w-full items-center", className)}>
      <select
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          "h-9 min-h-9 w-full appearance-none rounded-[10px] bg-[var(--mf-pill-bg)] border border-[var(--mf-divider)] pl-3 pr-8 text-[13px] text-on-surface cursor-pointer focus:outline-none focus:border-[var(--mf-ink-primary)]/35 focus:ring-2 focus:ring-[var(--mf-focus-ring)] disabled:opacity-45 truncate"
        )}
      >
        {!hasCurrent && (
          <option value={value} disabled>
            {value || placeholder}
          </option>
        )}
        {options.map((opt) => (
          <option
            key={opt.value}
            value={opt.value}
            disabled={opt.disabled}
            className="bg-[var(--mf-card-bg)] text-[var(--mf-ink-primary)]"
          >
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 h-3.5 w-3.5 text-[var(--mf-ink-muted)]" />
    </div>
  );
};

/* ==================== Shared Escape Stack hook ==================== */

const modalEscapeStack: Array<() => void> = [];
let globalEscAttached = false;

function handleGlobalEsc(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  const top = modalEscapeStack[modalEscapeStack.length - 1];
  if (top) {
    e.stopPropagation();
    top();
  }
}

function useModalLifecycle(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const entry = () => onCloseRef.current();
    modalEscapeStack.push(entry);
    if (!globalEscAttached) {
      window.addEventListener("keydown", handleGlobalEsc);
      globalEscAttached = true;
    }
    return () => {
      const idx = modalEscapeStack.lastIndexOf(entry);
      if (idx >= 0) modalEscapeStack.splice(idx, 1);
      if (modalEscapeStack.length === 0 && globalEscAttached) {
        window.removeEventListener("keydown", handleGlobalEsc);
        globalEscAttached = false;
      }
    };
  }, [open]);
}

/* ==================== Dialog ==================== */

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
  useModalLifecycle(open, () => onOpenChange(false));
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3">
      <div
        className="fixed inset-0 bg-black/45"
        onClick={() => onOpenChange(false)}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-[16px] border border-[var(--mf-card-border)] bg-[var(--mf-card-bg)] text-on-surface shadow-xl",
          maxWidthClass
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--mf-divider)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight text-on-surface">{title}</div>
            {description && (
              <div className="mt-0.5 text-xs text-on-surface-variant">{description}</div>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-[var(--mf-divider)] px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

/* ==================== Sheet (Right Drawer) ==================== */

export interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "md" | "lg" | "xl";
}

const SHEET_WIDTH = {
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
  useModalLifecycle(open, () => onOpenChange(false));
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/45"
        onClick={() => onOpenChange(false)}
      />
      <aside
        role="dialog"
        aria-modal="true"
        className={cn(
          "relative z-10 m-2 sm:m-3 flex w-[calc(100vw-1rem)] sm:w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-[16px] border border-[var(--mf-card-border)] bg-[var(--mf-card-bg)] text-on-surface shadow-xl",
          SHEET_WIDTH[width]
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--mf-divider)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight text-on-surface">{title}</div>
            {subtitle && (
              <div className="mt-0.5 text-xs text-on-surface-variant">{subtitle}</div>
            )}
          </div>
          <button
            type="button"
            aria-label="关闭抽屉"
            onClick={() => onOpenChange(false)}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-on-surface-variant hover:bg-[var(--mf-nav-hover-bg)] hover:text-on-surface cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-[var(--mf-divider)] px-5 py-3">
            {footer}
          </div>
        )}
      </aside>
    </div>,
    document.body
  );
};

/* ==================== Popover & DropdownMenu (Lightweight anchored containers) ==================== */

interface MenuCtxValue {
  open: boolean;
  setOpen: (v: boolean) => void;
}
const MenuCtx = createContext<MenuCtxValue>({ open: false, setOpen: () => {} });

const LightPopupRoot: React.FC<{
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  children: React.ReactNode;
}> = ({ open: controlledOpen, onOpenChange, children }) => {
  const [uncontrolled, setUncontrolled] = useState(false);
  const isControlled = typeof controlledOpen === "boolean";
  const open = isControlled ? controlledOpen : uncontrolled;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const isControlledRef = useRef(isControlled);
  isControlledRef.current = isControlled;

  const setOpen = (v: boolean) => {
    if (!isControlledRef.current) setUncontrolled(v);
    onOpenChangeRef.current?.(v);
  };
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <MenuCtx.Provider value={{ open, setOpen }}>
      <div ref={wrapRef} className="relative inline-block">
        {children}
      </div>
    </MenuCtx.Provider>
  );
};

const LightPopupTrigger: React.FC<{
  asChild?: boolean;
  children: React.ReactNode;
}> = ({ asChild, children }) => {
  const { open, setOpen } = useContext(MenuCtx);
  if (asChild && React.isValidElement(children)) {
    const child = children as React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }>;
    return React.cloneElement(child, {
      onClick: (e: React.MouseEvent) => {
        child.props.onClick?.(e);
        setOpen(!open);
      }
    });
  }
  return (
    <button type="button" onClick={() => setOpen(!open)}>
      {children}
    </button>
  );
};

export const Popover = LightPopupRoot;
export const PopoverTrigger = LightPopupTrigger;
export const PopoverContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    align?: "start" | "center" | "end";
    side?: "top" | "bottom" | "left" | "right";
    sideOffset?: number;
  }
>(({ className, align = "end", side: _side, sideOffset: _sideOffset, children, ...props }, ref) => {
  const { open } = useContext(MenuCtx);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className={cn(
        "absolute top-full mt-1.5 z-50 rounded-[14px] border border-[var(--mf-card-border)] bg-[var(--mf-card-bg)] p-3.5 text-on-surface shadow-lg",
        align === "start" ? "left-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "right-0",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
});
PopoverContent.displayName = "PopoverContent";

export const DropdownMenu = LightPopupRoot;
export const DropdownMenuTrigger = LightPopupTrigger;
export const DropdownMenuContent = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement> & {
    align?: "start" | "center" | "end";
    side?: "top" | "bottom" | "left" | "right";
    sideOffset?: number;
  }
>(({ className, align = "end", side: _side, sideOffset: _sideOffset, children, ...props }, ref) => {
  const { open } = useContext(MenuCtx);
  if (!open) return null;
  return (
    <div
      ref={ref}
      role="menu"
      className={cn(
        "absolute top-full mt-1.5 z-50 min-w-44 overflow-hidden rounded-[12px] border border-[var(--mf-card-border)] bg-[var(--mf-card-bg)] p-1 text-on-surface shadow-lg",
        align === "start" ? "left-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "right-0",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
});
DropdownMenuContent.displayName = "DropdownMenuContent";

export const DropdownMenuItem = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    danger?: boolean;
    onSelect?: (e: Event) => void;
  }
>(({ className, danger, onClick, onSelect, children, ...props }, ref) => {
  const { setOpen } = useContext(MenuCtx);
  return (
    <button
      ref={ref}
      type="button"
      role="menuitem"
      onClick={(e) => {
        onClick?.(e);
        onSelect?.(e.nativeEvent);
        setOpen(false);
      }}
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] outline-none transition-colors hover:bg-[var(--mf-nav-active-bg)] hover:text-on-surface disabled:opacity-45",
        danger && "text-error hover:bg-error-container hover:text-on-error-container",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
});
DropdownMenuItem.displayName = "DropdownMenuItem";

export const DropdownMenuSeparator: React.FC<{ className?: string }> = ({ className }) => (
  <div className={cn("my-1 h-px bg-[var(--mf-divider)]", className)} />
);
