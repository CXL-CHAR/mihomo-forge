import type { Transition, Variants } from "motion/react";

export const M3_EMPHASIZED: readonly [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SPRING_NAV: Transition = {
  type: "spring",
  stiffness: 440,
  damping: 36,
  mass: 0.78
};

export const SPRING_PILL: Transition = {
  type: "spring",
  stiffness: 480,
  damping: 38,
  mass: 0.7
};

export const SPRING_CARD: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 32
};

export const SPRING_DRAWER: Transition = {
  type: "spring",
  stiffness: 400,
  damping: 38
};

export const PAGE_VARIANTS = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -4 }
} as const;

export const BENTO_CONTAINER: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.035,
      delayChildren: 0.01
    }
  }
};

export const BENTO_ITEM: Variants = {
  hidden: { opacity: 0, y: 8, scale: 0.995 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      duration: 0.22,
      ease: M3_EMPHASIZED
    }
  }
};

export const MODAL_VARIANTS = {
  initial: { opacity: 0, scale: 0.97, y: 8 },
  animate: { opacity: 1, scale: 1, y: 0 },
  exit: { opacity: 0, scale: 0.98, y: 6 }
} as const;

export const DRAWER_VARIANTS = {
  initial: { x: "100%", opacity: 0.8 },
  animate: { x: 0, opacity: 1 },
  exit: { x: "100%", opacity: 0.7 }
} as const;
