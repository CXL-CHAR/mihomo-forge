import { postHostMessage } from "../bridge/transport";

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

/**
 * Monochrome-only preset kept for store / localStorage backward compatibility.
 * Multi-color Monet palettes are intentionally removed in favor of a pure
 * black/white/gray + light liquid glass aesthetic.
 */
export const THEME_SEED_PRESETS: ThemeSeedPreset[] = [
  { id: "obsidian", label: "极简曜石", hex: "#141824" }
];

export const DEFAULT_THEME_SEED = THEME_SEED_PRESETS[0].hex;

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

/**
 * Pure Monochrome + Light Liquid Glass design tokens.
 * The `seedHex` parameter is accepted for backward compatibility with persisted
 * workspaces and store callers, while always resolving to the monochrome palette.
 */
export function computeM3CssVars(_seedHex: string, isDark: boolean): Record<string, string> {
  if (__ROUTER_EDITION__) {
    return { "--mf-canvas-bg": isDark ? "#0D1016" : "#F3F4F6" };
  }
  if (isDark) {
    const canvasBg = "#0D1016";
    return {
      /* Semantic M3 & Tailwind surface tokens */
      "--md-sys-color-surface": canvasBg,
      "--md-sys-color-surface-dim": "#090B10",
      "--md-sys-color-surface-container-lowest": "#11151D",
      "--md-sys-color-surface-container-low": "#161B24",
      "--md-sys-color-surface-container": "#1B212C",
      "--md-sys-color-surface-container-high": "#222936",
      "--md-sys-color-surface-container-highest": "#293242",
      "--md-sys-color-on-surface": "#F1F4F9",
      "--md-sys-color-on-surface-variant": "#AAB4C6",

      /* Primary monochrome ink / active pill */
      "--md-sys-color-primary": "#F1F4F9",
      "--md-sys-color-on-primary": "#0D1016",
      "--md-sys-color-primary-container": "rgba(255, 255, 255, 0.09)",
      "--md-sys-color-on-primary-container": "#F1F4F9",

      /* Secondary & tertiary — calm graphite */
      "--md-sys-color-secondary": "#AAB4C6",
      "--md-sys-color-on-secondary": "#0D1016",
      "--md-sys-color-secondary-container": "rgba(255, 255, 255, 0.068)",
      "--md-sys-color-on-secondary-container": "#F1F4F9",

      "--md-sys-color-tertiary": "#AAB4C6",
      "--md-sys-color-on-tertiary": "#0D1016",
      "--md-sys-color-tertiary-container": "rgba(255, 255, 255, 0.068)",
      "--md-sys-color-on-tertiary-container": "#F1F4F9",

      "--md-sys-color-outline": "rgba(255, 255, 255, 0.22)",
      "--md-sys-color-outline-variant": "rgba(255, 255, 255, 0.08)",

      /* Strictly restrained semantic accents */
      "--md-sys-color-error": "#EF4444",
      "--md-sys-color-on-error": "#FFFFFF",
      "--md-sys-color-error-container": "rgba(239, 68, 68, 0.14)",
      "--md-sys-color-on-error-container": "#FCA5A5",

      "--mf-color-success": "#10B981",
      "--mf-color-success-container": "rgba(16, 185, 129, 0.14)",
      "--mf-color-on-success-container": "#6EE7B7",

      "--mf-color-warning": "#D97706",
      "--mf-color-warning-container": "rgba(217, 119, 6, 0.15)",
      "--mf-color-on-warning-container": "#FCD34D",

      /* Core Monochrome + Light Liquid Glass tokens */
      "--mf-canvas-bg": canvasBg,
      "--mf-ink-primary": "#F1F4F9",
      "--mf-ink-secondary": "#AAB4C6",
      "--mf-ink-muted": "#8B95A7",
      "--mf-divider": "rgba(255, 255, 255, 0.075)",

      "--mf-card-bg": "rgba(24, 29, 38, 0.72)",
      "--mf-card-bg-hover": "rgba(30, 36, 47, 0.85)",
      "--mf-card-border": "rgba(255, 255, 255, 0.085)",
      "--mf-card-hairline": "rgba(0, 0, 0, 0.35)",
      "--mf-card-shadow":
        "0 4px 18px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      "--mf-card-shadow-hover":
        "0 8px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.13)",

      "--mf-nav-active-bg": "rgba(255, 255, 255, 0.09)",
      "--mf-nav-active-border": "rgba(255, 255, 255, 0.07)",
      "--mf-nav-hover-bg": "rgba(255, 255, 255, 0.045)",
      "--mf-pill-bg": "rgba(28, 34, 45, 0.78)",
      "--mf-pill-subtle": "rgba(255, 255, 255, 0.068)",
      "--mf-track-bg": "rgba(255, 255, 255, 0.11)",
      "--mf-switch-off": "rgba(255, 255, 255, 0.14)",
      "--mf-switch-on": "#F1F4F9",
      "--mf-switch-knob": "#0D1016",
      "--mf-focus-ring": "rgba(241, 244, 249, 0.25)",

      /* Legacy token aliases mapped cleanly to monochrome flat glass */
      "--mf-primary-rgb": "241, 244, 249",
      "--mf-btn-primary": "#F1F4F9",
      "--mf-btn-primary-hover": "#FFFFFF",
      "--mf-btn-on-primary": "#0D1016",
      "--mf-glass-outer": "rgba(24, 29, 38, 0.72)",
      "--mf-glass-inner": "rgba(255, 255, 255, 0.045)",
      "--mf-glass-solid": "rgba(24, 29, 38, 0.90)",
      "--mf-glass-hover": "rgba(30, 36, 47, 0.85)",
      "--mf-glass-divider": "rgba(255, 255, 255, 0.075)",
      "--mf-glass-line": "rgba(255, 255, 255, 0.085)",
      "--mf-glass-drawer-bg": "rgba(20, 25, 34, 0.92)",
      "--mf-glass-backdrop": "rgba(0, 0, 0, 0.52)",

      "--mf-glass-outer-shadow":
        "0 4px 18px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
      "--mf-glass-inner-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.04)",
      "--mf-glass-pill-shadow":
        "0 2px 10px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.06)",
      "--mf-primary-halo": "0 1px 6px rgba(0, 0, 0, 0.32)",

      ...(__ROUTER_EDITION__
        ? {}
        : {
            /* Neutral cool-graphite sheen backdrop (zero color tint) */
            "--mf-aura-top":
              "radial-gradient(62% 58% at 14% 8%, rgba(34, 42, 58, 0.55) 0%, transparent 72%)",
            "--mf-aura-bottom-left":
              "radial-gradient(56% 52% at 88% 18%, rgba(38, 46, 62, 0.25) 0%, transparent 70%)",
            "--mf-aura-bottom-right":
              "radial-gradient(64% 58% at 72% 92%, rgba(20, 26, 36, 0.45) 0%, transparent 72%)"
          })
    };
  }

  /* Light Mode — Whisper Cool-Mist Canvas & Obsidian Monochrome */
  const canvasBg = "#F3F5F8";
  return {
    "--md-sys-color-surface": canvasBg,
    "--md-sys-color-surface-dim": "#E2E6ED",
    "--md-sys-color-surface-container-lowest": "#FFFFFF",
    "--md-sys-color-surface-container-low": "#F7F9FC",
    "--md-sys-color-surface-container": "#EEF1F6",
    "--md-sys-color-surface-container-high": "#E6EAEF",
    "--md-sys-color-surface-container-highest": "#DDE2EA",
    "--md-sys-color-on-surface": "#141824",
    "--md-sys-color-on-surface-variant": "#5C6574",

    "--md-sys-color-primary": "#141824",
    "--md-sys-color-on-primary": "#FFFFFF",
    "--md-sys-color-primary-container": "rgba(15, 23, 42, 0.068)",
    "--md-sys-color-on-primary-container": "#141824",

    "--md-sys-color-secondary": "#5C6574",
    "--md-sys-color-on-secondary": "#FFFFFF",
    "--md-sys-color-secondary-container": "rgba(15, 23, 42, 0.05)",
    "--md-sys-color-on-secondary-container": "#141824",

    "--md-sys-color-tertiary": "#5C6574",
    "--md-sys-color-on-tertiary": "#FFFFFF",
    "--md-sys-color-tertiary-container": "rgba(15, 23, 42, 0.05)",
    "--md-sys-color-on-tertiary-container": "#141824",

    "--md-sys-color-outline": "rgba(15, 23, 42, 0.22)",
    "--md-sys-color-outline-variant": "rgba(15, 23, 42, 0.075)",

    "--md-sys-color-error": "#EF4444",
    "--md-sys-color-on-error": "#FFFFFF",
    "--md-sys-color-error-container": "rgba(239, 68, 68, 0.08)",
    "--md-sys-color-on-error-container": "#B91C1C",

    "--mf-color-success": "#10B981",
    "--mf-color-success-container": "rgba(16, 185, 129, 0.09)",
    "--mf-color-on-success-container": "#047857",

    "--mf-color-warning": "#D97706",
    "--mf-color-warning-container": "rgba(217, 119, 6, 0.09)",
    "--mf-color-on-warning-container": "#92400E",

    /* Core Monochrome + Light Liquid Glass tokens */
    "--mf-canvas-bg": canvasBg,
    "--mf-ink-primary": "#141824",
    "--mf-ink-secondary": "#5C6574",
    "--mf-ink-muted": "#8E97A6",
    "--mf-divider": "rgba(15, 23, 42, 0.065)",

    "--mf-card-bg": "rgba(255, 255, 255, 0.78)",
    "--mf-card-bg-hover": "rgba(255, 255, 255, 0.90)",
    "--mf-card-border": "rgba(255, 255, 255, 0.88)",
    "--mf-card-hairline": "rgba(15, 23, 42, 0.052)",
    "--mf-card-shadow":
      "0 0 0 1px rgba(15, 23, 42, 0.052), 0 2px 10px rgba(15, 23, 42, 0.03), 0 1px 2px rgba(15, 23, 42, 0.018), inset 0 1px 0 rgba(255, 255, 255, 0.96)",
    "--mf-card-shadow-hover":
      "0 0 0 1px rgba(15, 23, 42, 0.06), 0 6px 20px rgba(15, 23, 42, 0.055), 0 1px 3px rgba(15, 23, 42, 0.025), inset 0 1px 0 rgba(255, 255, 255, 1)",

    "--mf-nav-active-bg": "rgba(15, 23, 42, 0.068)",
    "--mf-nav-active-border": "rgba(255, 255, 255, 0.45)",
    "--mf-nav-hover-bg": "rgba(15, 23, 42, 0.036)",
    "--mf-pill-bg": "rgba(255, 255, 255, 0.72)",
    "--mf-pill-subtle": "rgba(15, 23, 42, 0.05)",
    "--mf-track-bg": "rgba(15, 23, 42, 0.09)",
    "--mf-switch-off": "#E2E5EB",
    "--mf-switch-on": "#141824",
    "--mf-switch-knob": "#FFFFFF",
    "--mf-focus-ring": "rgba(20, 24, 36, 0.20)",

    /* Legacy token aliases mapped cleanly to monochrome flat glass */
    "--mf-primary-rgb": "20, 24, 36",
    "--mf-btn-primary": "#141824",
    "--mf-btn-primary-hover": "#23293A",
    "--mf-btn-on-primary": "#FFFFFF",
    "--mf-glass-outer": "rgba(255, 255, 255, 0.78)",
    "--mf-glass-inner": "rgba(255, 255, 255, 0.62)",
    "--mf-glass-solid": "rgba(255, 255, 255, 0.92)",
    "--mf-glass-hover": "rgba(255, 255, 255, 0.90)",
    "--mf-glass-divider": "rgba(15, 23, 42, 0.065)",
    "--mf-glass-line": "rgba(15, 23, 42, 0.065)",
    "--mf-glass-drawer-bg": "rgba(255, 255, 255, 0.92)",
    "--mf-glass-backdrop": "rgba(15, 23, 42, 0.18)",

    "--mf-glass-outer-shadow":
      "0 0 0 1px rgba(15, 23, 42, 0.052), 0 2px 10px rgba(15, 23, 42, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.96)",
    "--mf-glass-inner-shadow":
      "0 1px 2px rgba(15, 23, 42, 0.025), inset 0 1px 0 rgba(255, 255, 255, 0.85)",
    "--mf-glass-pill-shadow":
      "0 0 0 1px rgba(15, 23, 42, 0.052), 0 1px 4px rgba(15, 23, 42, 0.03)",
    "--mf-primary-halo": "0 1px 4px rgba(15, 23, 42, 0.14)",

    ...(__ROUTER_EDITION__
      ? {}
      : {
          /* Neutral luminance mist backdrop (pure white + pale slate — zero color tint) */
          "--mf-aura-top":
            "radial-gradient(62% 58% at 14% 8%, rgba(255, 255, 255, 0.94) 0%, transparent 72%)",
          "--mf-aura-bottom-left":
            "radial-gradient(56% 52% at 88% 18%, rgba(226, 232, 240, 0.36) 0%, transparent 70%)",
          "--mf-aura-bottom-right":
            "radial-gradient(64% 58% at 72% 92%, rgba(226, 232, 240, 0.54) 0%, transparent 72%)"
        })
  };
}

export function applyThemeDom(seedHex: string, mode: ThemeMode): { isDark: boolean; surfaceHex: string } {
  const isDark = resolveEffectiveDark(mode);
  const vars = computeM3CssVars(seedHex, isDark);
  const root = document.documentElement;
  for (const [k, v] of Object.entries(vars)) {
    root.style.setProperty(k, v);
  }
  const surfaceHex = vars["--mf-canvas-bg"] || vars["--md-sys-color-surface"];
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  root.classList.toggle("dark", isDark);
  root.style.backgroundColor = surfaceHex;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", surfaceHex);

  try {
    localStorage.setItem(THEME_MODE_KEY, mode);
    localStorage.setItem(THEME_SEED_KEY, DEFAULT_THEME_SEED);
    localStorage.setItem(THEME_BG_KEY, surfaceHex);
  } catch {
    /* ignore */
  }

  if (!__ROUTER_EDITION__) {
    postHostMessage({
      type: "theme-change",
      dark: isDark,
      mode,
      bg: surfaceHex
    });
  }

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
    !__ROUTER_EDITION__ &&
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
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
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
