import React, { useMemo } from "react";
import { cn } from "../../components/ui/utils";

export interface CodeViewerProps {
  value: string;
  onChange?: (val: string) => void;
  language?: "yaml" | "javascript" | "shell" | "text";
  readOnly?: boolean;
  className?: string;
  minHeight?: string;
}

const MAX_HIGHLIGHT_LINES = 1800;

function renderYamlLine(line: string): React.ReactNode {
  const trimmed = line.trimStart();
  if (!trimmed) return "\u00a0";
  if (trimmed.startsWith("#")) {
    return <span className="text-[var(--mf-ink-muted)] italic">{line}</span>;
  }
  const m = /^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+)(\s*:\s*)(.*)$/.exec(line);
  if (m) {
    const [, lead, key, colon, rest] = m;
    const valTrim = rest.trim();
    const isBool = /^(true|false|null|~)$/i.test(valTrim);
    const isNum = /^-?\d+(?:\.\d+)?$/.test(valTrim);
    const isQuoted =
      (valTrim.startsWith('"') && valTrim.endsWith('"')) ||
      (valTrim.startsWith("'") && valTrim.endsWith("'"));
    return (
      <>
        {lead}
        <span className="font-medium text-[var(--mf-ink-primary)]">{key}</span>
        <span className="text-[var(--mf-ink-muted)]">{colon}</span>
        <span
          className={
            isBool
              ? "font-semibold text-warning"
              : isNum
                ? "text-[var(--mf-ink-secondary)]"
                : isQuoted
                  ? "text-success"
                  : "text-[var(--mf-ink-secondary)]"
          }
        >
          {rest}
        </span>
      </>
    );
  }
  return <span className="text-[var(--mf-ink-secondary)]">{line}</span>;
}

/**
 * 路由器专版极轻代码查看器（替代 ~400 KB 的 CodeMirror 6）
 * - 只读模式：带行号 + 轻量单遍 YAML 着色（超大文件自动回退纯文本，保证手机端不卡顿）
 * - 编辑模式：原生等宽 textarea
 */
export const CodeViewer: React.FC<CodeViewerProps> = ({
  value,
  onChange,
  language = "yaml",
  readOnly = true,
  className,
  minHeight = "300px"
}) => {
  const lines = useMemo(() => (value ? value.split("\n") : [""]), [value]);
  const enableHighlight = language === "yaml" && lines.length <= MAX_HIGHLIGHT_LINES;

  if (!readOnly && onChange) {
    return (
      <div
        className={cn(
          "overflow-hidden rounded-[12px] border border-[var(--mf-card-border)] bg-[var(--mf-glass-solid)]",
          className
        )}
      >
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
          style={{ minHeight }}
          className="block w-full resize-y bg-transparent p-3 font-mono text-[12px] leading-[1.55] text-[var(--mf-ink-primary)] outline-none"
        />
      </div>
    );
  }

  return (
    <div
      style={{ minHeight }}
      className={cn(
        "overflow-auto rounded-[12px] border border-[var(--mf-card-border)] bg-[var(--mf-glass-solid)] font-mono text-[12px] leading-[1.55]",
        className
      )}
    >
      {enableHighlight ? (
        <div className="min-w-max py-2.5">
          {lines.map((line, idx) => (
            <div
              key={idx}
              className="flex hover:bg-[var(--mf-nav-hover-bg)]/60 px-2"
            >
              <span className="w-10 shrink-0 select-none pr-3 text-right text-[11px] text-[var(--mf-ink-muted)]/70">
                {idx + 1}
              </span>
              <span className="whitespace-pre">{renderYamlLine(line)}</span>
            </div>
          ))}
        </div>
      ) : (
        <pre className="p-3 whitespace-pre text-[var(--mf-ink-secondary)]">{value}</pre>
      )}
    </div>
  );
};
