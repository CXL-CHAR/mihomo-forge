import React from "react";

const MOTION_ONLY_PROPS = new Set([
  "initial",
  "animate",
  "exit",
  "variants",
  "transition",
  "layout",
  "layoutId",
  "layoutDependency",
  "whileHover",
  "whileTap",
  "whileFocus",
  "whileInView",
  "whileDrag",
  "viewport",
  "drag",
  "dragConstraints",
  "dragElastic",
  "dragMomentum",
  "onAnimationStart",
  "onAnimationComplete",
  "onUpdate",
  "transformTemplate"
]);

function stripMotionProps(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(props)) {
    if (!MOTION_ONLY_PROPS.has(k)) {
      out[k] = props[k];
    }
  }
  return out;
}

const tagCache = new Map<string, React.ForwardRefExoticComponent<Record<string, unknown>>>();

function getShimComponent(tag: string) {
  let Comp = tagCache.get(tag);
  if (!Comp) {
    Comp = React.forwardRef<HTMLElement, Record<string, unknown>>((props, ref) => {
      const clean = stripMotionProps(props);
      return React.createElement(tag, { ...clean, ref });
    });
    Comp.displayName = `LightMotion(${tag})`;
    tagCache.set(tag, Comp);
  }
  return Comp;
}

export const motion = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      return getShimComponent(prop);
    }
  }
) as Record<string, React.ComponentType<Record<string, unknown>>>;

export const AnimatePresence: React.FC<{
  children?: React.ReactNode;
  mode?: string;
  initial?: boolean;
}> = ({ children }) => <>{children}</>;

export const MotionConfig: React.FC<{
  children?: React.ReactNode;
  reducedMotion?: string;
}> = ({ children }) => <>{children}</>;

export function useReducedMotion(): boolean {
  return true;
}
