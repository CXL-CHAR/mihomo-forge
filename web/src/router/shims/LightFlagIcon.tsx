import React from "react";
import { decodeLegacyUnicodeEscapes } from "@engine";
import { cn } from "./utils";

export type FlagIconSize = "sm" | "md" | "lg";

export interface FlagIconProps {
  code?: string | null;
  size?: FlagIconSize;
  className?: string;
  title?: string;
}

export interface NodeDisplayMeta {
  decodedFullName: string;
  displayName: string;
  flagCode: string | null;
  prefixTag: string | null;
}

const SIZE_CLASSES: Record<FlagIconSize, string> = {
  sm: "h-[16px] min-w-[22px] text-[9.5px] px-1",
  md: "h-[18px] min-w-[24px] text-[10px] px-1",
  lg: "h-[20px] min-w-[28px] text-[10.5px] px-1.5"
};

const QUICK_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["HK", /(?:香港|Hong\s*Kong|(?:^|[^A-Za-z])HK(?:[^A-Za-z]|$))/i],
  ["TW", /(?:台湾|台灣|台北|Taiwan|(?:^|[^A-Za-z])TW(?:[^A-Za-z]|$))/i],
  ["JP", /(?:日本|东京|大阪|Japan|Tokyo|(?:^|[^A-Za-z])JP(?:[^A-Za-z]|$))/i],
  ["SG", /(?:新加坡|狮城|Singapore|(?:^|[^A-Za-z])SG(?:[^A-Za-z]|$))/i],
  ["US", /(?:美国|美國|洛杉矶|硅谷|United\s*States|USA?|(?:^|[^A-Za-z])US(?:[^A-Za-z]|$))/i],
  ["KR", /(?:韩国|韓國|首尔|Korea|Seoul|(?:^|[^A-Za-z])KR(?:[^A-Za-z]|$))/i],
  ["GB", /(?:英国|英國|伦敦|United\s*Kingdom|London|(?:^|[^A-Za-z])(?:UK|GB)(?:[^A-Za-z]|$))/i],
  ["DE", /(?:德国|德國|法兰克福|Germany|(?:^|[^A-Za-z])DE(?:[^A-Za-z]|$))/i],
  ["FR", /(?:法国|法國|巴黎|France|(?:^|[^A-Za-z])FR(?:[^A-Za-z]|$))/i],
  ["NL", /(?:荷兰|荷蘭|阿姆斯特丹|Netherlands|(?:^|[^A-Za-z])NL(?:[^A-Za-z]|$))/i],
  ["CA", /(?:加拿大|多伦多|Canada|(?:^|[^A-Za-z])CA(?:[^A-Za-z]|$))/i],
  ["AU", /(?:澳大利亚|澳洲|悉尼|Australia|(?:^|[^A-Za-z])AU(?:[^A-Za-z]|$))/i],
  ["IN", /(?:印度|孟买|India|(?:^|[^A-Za-z])IN(?:[^A-Za-z]|$))/i],
  ["TR", /(?:土耳其|伊斯坦布尔|Turkey|(?:^|[^A-Za-z])TR(?:[^A-Za-z]|$))/i],
  ["RU", /(?:俄罗斯|莫斯科|Russia|(?:^|[^A-Za-z])RU(?:[^A-Za-z]|$))/i]
];

const REGIONAL_INDICATOR_PAIR_RE = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;
const STRAY_REGIONAL_ESCAPE_RE = /\\?U0001F1[A-Fa-f0-9]{2}/g;
const LEADING_BRACKET_TAG_RE = /^\s*(?:\[([^\]]{1,24})\]|【([^】]{1,24})】)\s*/;

function normCode(raw?: string | null): string | null {
  const s = String(raw || "").trim().toUpperCase();
  if (!s) return null;
  if (s === "UK") return "GB";
  return /^[A-Z]{2}$/.test(s) ? s : null;
}

export function detectFlagCodeFromEmoji(text: string): string | null {
  REGIONAL_INDICATOR_PAIR_RE.lastIndex = 0;
  const m = REGIONAL_INDICATOR_PAIR_RE.exec(text);
  if (!m) return null;
  const cp1 = m[1].codePointAt(0);
  const cp2 = m[2].codePointAt(0);
  if (cp1 === undefined || cp2 === undefined) return null;
  return normCode(
    String.fromCharCode(cp1 - 0x1f1e6 + 65) + String.fromCharCode(cp2 - 0x1f1e6 + 65)
  );
}

export function stripFlagEmoji(text: string): string {
  return text
    .replace(REGIONAL_INDICATOR_PAIR_RE, "")
    .replace(STRAY_REGIONAL_ESCAPE_RE, "")
    .replace(/\uFE0F/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function extractNodeDisplayMeta(rawName: string): NodeDisplayMeta {
  const decodedFullName = decodeLegacyUnicodeEscapes(String(rawName || "")).trim();
  let flagCode = detectFlagCodeFromEmoji(decodedFullName);
  if (!flagCode) {
    for (const [iso, re] of QUICK_PATTERNS) {
      if (re.test(decodedFullName)) {
        flagCode = iso;
        break;
      }
    }
  }
  let working = decodedFullName;
  let prefixTag: string | null = null;
  const tagMatch = LEADING_BRACKET_TAG_RE.exec(working);
  if (tagMatch) {
    const tag = (tagMatch[1] || tagMatch[2] || "").trim();
    const afterTag = working.slice(tagMatch[0].length);
    const cleanedAfterTag = stripFlagEmoji(afterTag).replace(/^[-|·:]+\s*/, "").trim();
    if (tag && cleanedAfterTag && /[A-Za-z\u4e00-\u9fff]/.test(cleanedAfterTag)) {
      prefixTag = tag;
      working = afterTag;
    }
  }
  const displayName =
    stripFlagEmoji(working).replace(/^[-|·:]+\s*/, "").trim() || decodedFullName;
  return { decodedFullName, displayName, flagCode, prefixTag };
}

export const FlagIcon: React.FC<FlagIconProps> = ({ code, size = "md", className, title }) => {
  const iso = normCode(code) || "GL";
  return (
    <span
      title={title || iso}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[5px] border border-[var(--mf-divider)] bg-[var(--mf-nav-hover-bg)] font-mono font-semibold tracking-tight text-[var(--mf-ink-primary)] select-none leading-none",
        SIZE_CLASSES[size],
        className
      )}
    >
      {iso}
    </span>
  );
};
