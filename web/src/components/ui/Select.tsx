import React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "./utils";

const EMPTY_SENTINEL = "__MF_EMPTY__";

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
  const mappedValue = value === "" ? EMPTY_SENTINEL : value;
  const handleChange = (v: string) => {
    onValueChange(v === EMPTY_SENTINEL ? "" : v);
  };

  return (
    <SelectPrimitive.Root value={mappedValue} onValueChange={handleChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          "inline-flex h-9 min-h-9 w-full items-center justify-between gap-2 overflow-hidden rounded-[10px] bg-[var(--mf-pill-bg)] border border-[var(--mf-divider)] px-3 text-[13px] text-on-surface cursor-pointer transition-[border-color,box-shadow,background-color] duration-150 hover:bg-[var(--mf-card-bg-hover)] focus:outline-none focus:border-[var(--mf-ink-primary)]/35 focus:ring-2 focus:ring-[var(--mf-focus-ring)] disabled:opacity-45",
          className
        )}
      >
        <span className="truncate min-w-0 flex-1 text-left">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon className="text-[var(--mf-ink-muted)] shrink-0">
          <ChevronDown className="h-3.5 w-3.5" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          className="glass-drawer-shell z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[14px] text-on-surface"
        >
          <SelectPrimitive.Viewport className="p-1">
            {options.map((opt) => {
              const v = opt.value === "" ? EMPTY_SENTINEL : opt.value;
              return (
                <SelectPrimitive.Item
                  key={v}
                  value={v}
                  disabled={opt.disabled}
                  className="relative flex w-full cursor-pointer select-none items-center rounded-[9px] py-1.5 pl-8 pr-3 text-[13px] outline-none transition-colors data-[highlighted]:bg-[var(--mf-nav-active-bg)] data-[highlighted]:text-on-surface data-[disabled]:opacity-40"
                >
                  <span className="absolute left-2.5 flex h-4 w-4 items-center justify-center">
                    <SelectPrimitive.ItemIndicator>
                      <Check className="h-3.5 w-3.5 text-on-surface" />
                    </SelectPrimitive.ItemIndicator>
                  </span>
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                </SelectPrimitive.Item>
              );
            })}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
};
