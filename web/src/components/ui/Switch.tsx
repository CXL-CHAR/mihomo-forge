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
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=checked]:border-primary data-[state=unchecked]:bg-surface-highest data-[state=unchecked]:border-outline",
      className
    )}
    {...props}
  >
    <SwitchPrimitive.Thumb
      className={cn(
        "pointer-events-none block rounded-full shadow-sm transition-all duration-200",
        "data-[state=checked]:h-4 data-[state=checked]:w-4 data-[state=checked]:translate-x-[22px] data-[state=checked]:bg-on-primary",
        "data-[state=unchecked]:h-3.5 data-[state=unchecked]:w-3.5 data-[state=unchecked]:translate-x-[3px] data-[state=unchecked]:bg-outline"
      )}
    />
  </SwitchPrimitive.Root>
));
Switch.displayName = "Switch";
