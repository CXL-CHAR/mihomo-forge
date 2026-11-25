import {
  argbFromHex,
  Hct,
  hexFromArgb,
  MaterialDynamicColors,
  SchemeTonalSpot
} from "@material/material-color-utilities";
import { postDesktopMessage } from "../bridge/desktop";

export type ThemeMode = "light" | "dark" | "system";

export interface ThemeSeedPreset {
  id: string;
  label: string;
  hex: string;
}

export const THEME_MODE_KEY = "mihomo-forge:theme:v1";
export const THEME_SEED_KEY = "mihomo-forge:theme-seed:v1";
export const THEME_BG_KEY = "mihomo-forge:theme-bg:v1";
export const REDUCED_MOTION_KEY = "mihomo-forge:reduced-motion:v1";

export const THEME_SEED_PRESETS: ThemeSeedPreset[] = [
  { id: "flclash", label: "FlClash 蓝紫", hex: "#4F6BF6" },
  { id: "sky", label: "澄澈天青", hex: "#0EA5E9" },
  { id: "sage", label: "莫奈鼠尾草", hex: "#2E7D5B" },
  { id: "iris", label: "幻夜紫藤", hex: "#7C5CBF" },
  { id: "amber", label: "暖阳琥珀", hex: "#C77A1C" },
  { id: "rose", label: "绯樱木槿", hex: "#C44D6D" },
  { id: "teal", label: "碧海松石", hex: "#0D9488" },
  { id: "slate", label: "极简石墨", hex: "#4E5D78" }
];

export const DEFAULT_THEME_SEED = THEME_SEED_PRESETS[0].hex;

const mdc = new MaterialDynamicColors();

export function resolveSystemDark(): boolean {
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function resolveEffectiveDark(mode: ThemeMode): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return resolveSystemDark();
}

export function normalizeSeedHex(raw: unknown): string {
  const s = String(raw || "").trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : DEFAULT_THEME_SEED;
}

export function computeM3CssVars(seedHex: string, isDark: boolean): Record<string, string> {
  const safeHex = normalizeSeedHex(seedHex);
  const hct = Hct.fromInt(argbFromHex(safeHex));
  const scheme = new SchemeTonalSpot(hct, isDark, 0.0);

  const pick = (dc: ReturnType<MaterialDynamicColors["primary"]>) => hexFromArgb(dc.getArgb(scheme));

  return {
    "--md-sys-color-surface": pick(mdc.surface()),
    "--md-sys-color-surface-dim": pick(mdc.surfaceDim()),
    "--md-sys-color-surface-container-lowest": pick(mdc.surfaceContainerLowest()),
    "--md-sys-color-surface-container-low": pick(mdc.surfaceContainerLow()),
    "--md-sys-color-surface-container": pick(mdc.surfaceContainer()),
    "--md-sys-color-surface-container-high": pick(mdc.surfaceContainerHigh()),
    "--md-sys-color-surface-container-highest": pick(mdc.surfaceContainerHighest()),
    "--md-sys-color-on-surface": pick(mdc.onSurface()),
    "--md-sys-color-on-surface-variant": pick(mdc.onSurfaceVariant()),

    "--md-sys-color-primary": pick(mdc.primary()),
    "--md-sys-color-on-primary": pick(mdc.onPrimary()),
    "--md-sys-color-primary-container": pick(mdc.primaryContainer()),
    "--md-sys-color-on-primary-container": pick(mdc.onPrimaryContainer()),

    "--md-sys-color-secondary": pick(mdc.secondary()),
    "--md-sys-color-on-secondary": pick(mdc.onSecondary()),
    "--md-sys-color-secondary-container": pick(mdc.secondaryContainer()),
    "--md-sys-color-on-secondary-container": pick(mdc.onSecondaryContainer()),

    "--md-sys-color-tertiary": pick(mdc.tertiary()),
    "--md-sys-color-on-tertiary": pick(mdc.onTertiary()),
    "--md-sys-color-tertiary-container": pick(mdc.tertiaryContainer()),
    "--md-sys-color-on-tertiary-container": pick(mdc.onTertiaryContainer()),

    "--md-sys-color-outline": pick(mdc.outline()),
    "--md-sys-color-outline-variant": pick(mdc.outlineVariant()),

    "--md-sys-color-error": pick(mdc.error()),
    "--md-sys-color-on-error": pick(mdc.onError()),
    "--md-sys-color-error-container": pick(mdc.errorContainer()),
    "--md-sys-color-on-error-container": pick(mdc.onErrorContainer()),

    "--mf-color-success": isDark ? "#6ee7b7" : "#157f4b",
    "--mf-color-success-container": isDark ? "#0d3b29" : "#d8f5e5",
    "--mf-color-on-success-container": isDark ? "#a7f3d0" : "#064e2b",

    "--mf-color-warning": isDark ? "#fcd34d" : "#9a5b13",
    "--mf-color-warning-container": isDark ? "#3f2c0b" : "#fef0c7",
    "--mf-color-on-warning-container": isDark ? "#fde68a" : "#6c3906"
  };
}

export function applyThemeDom(seedHex: string, mode: ThemeMode): { isDark: boolean; surfaceHex: string } {
  const isDark = resolveEffectiveDark(mode);
  const vars = computeM3CssVars(seedHex, isDark);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
  const surfaceHex = vars["--md-sys-color-surface"];
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  root.style.backgroundColor = surfaceHex;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", surfaceHex);

  try {
    localStorage.setItem(THEME_MODE_KEY, mode);
    localStorage.setItem(THEME_SEED_KEY, normalizeSeedHex(seedHex));
    localStorage.setItem(THEME_BG_KEY, surfaceHex);
  } catch {
    /* ignore */
  }

  postDesktopMessage({
    type: "theme-change",
    dark: isDark,
    mode,
    bg: surfaceHex
  });

  return { isDark, surfaceHex };
}

export function applyM3Theme(
  seedHex: string,
  mode: ThemeMode,
  origin?: { x: number; y: number },
  reducedMotion?: boolean
): { isDark: boolean; surfaceHex: string } {
  const docAny = document as unknown as {
    startViewTransition?: (cb: () => void) => { ready: Promise<void> };
  };
  if (
    origin &&
    !reducedMotion &&
    typeof docAny.startViewTransition === "function" &&
    typeof document.documentElement.animate === "function"
  ) {
    let applied = { isDark: resolveEffectiveDark(mode), surfaceHex: "" };
    try {
      const transition = docAny.startViewTransition(() => {
        applied = applyThemeDom(seedHex, mode);
      });
      transition.ready
        .then(() => {
          const maxR = Math.hypot(
            Math.max(origin.x, window.innerWidth - origin.x),
            Math.max(origin.y, window.innerHeight - origin.y)
          );
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${origin.x}px ${origin.y}px)`,
                `circle(${maxR}px at ${origin.x}px ${origin.y}px)`
              ]
            },
            {
              duration: 420,
              easing: "cubic-bezier(0.2, 0, 0, 1)",
              pseudoElement: "::view-transition-new(root)"
            } as KeyframeAnimationOptions
          );
        })
        .catch(() => {
          /* ignore */
        });
      return applied;
    } catch {
      return applyThemeDom(seedHex, mode);
    }
  }
  return applyThemeDom(seedHex, mode);
}
