import type { Transition } from "motion/react";

export const M3_EMPHASIZED: readonly [number, number, number, number] = [0.2, 0, 0, 1];

export const SPRING_NAV: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 34,
  mass: 0.8
};

export const SPRING_CARD: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 30
};

export const SPRING_DRAWER: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 36
};

export const PAGE_VARIANTS = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 }
} as const;
