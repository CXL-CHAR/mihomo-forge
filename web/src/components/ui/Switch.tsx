import React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "./utils";

export const Switch = React.forwardRef<
  React.ComponentRef<typeof SwitchPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    ref={ref}
    className={cn(
      "peer inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full border-0 p-[3px] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--mf-focus-ring)] disabled:cursor-not-allowed disabled:opacity-45",
      "data-[state=checked]:bg-[var(--mf-switch-on)]",
      "data-[state=unchecked]:bg-[var(--mf-switch-off)]",
      className
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block h-[18px] w-[18px] rounded-full bg-[var(--mf-switch-knob)] shadow-[0_1px_3px_rgba(0,0,0,0.16)] transition-transform duration-200 ease-[cubic-bezier(0.34,1.45,0.64,1)]",
        "data-[state=checked]:translate-x-[16px]",
        "data-[state=unchecked]:translate-x-0"
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";
