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
          "inline-flex h-9 w-full items-center justify-between gap-2 rounded-xl bg-surface-lowest border border-outline-variant/75 px-3 text-[13px] text-on-surface cursor-pointer transition-all hover:bg-surface-low focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:opacity-50",
          className
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon className="text-on-surface-variant shrink-0">
          <ChevronDown className="h-4 w-4" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-lowest text-on-surface shadow-xl"
        >
          <SelectPrimitive.Viewport className="p-1.5">
            {options.map((opt) => {
              const v = opt.value === "" ? EMPTY_SENTINEL : opt.value;
              return (
                <SelectPrimitive.Item
                  key={v}
                  value={v}
                  disabled={opt.disabled}
                  className="relative flex w-full cursor-pointer select-none items-center rounded-xl py-2 pl-8 pr-3 text-[13px] outline-none data-[highlighted]:bg-primary-container/70 data-[highlighted]:text-on-primary-container data-[disabled]:opacity-40"
                >
                  <span className="absolute left-2.5 flex h-4 w-4 items-center justify-center">
                    <SelectPrimitive.ItemIndicator>
                      <Check className="h-3.5 w-3.5 text-primary" />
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
