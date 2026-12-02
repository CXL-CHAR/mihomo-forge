import React, { useEffect, useRef } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap } from "@codemirror/commands";
import {
  foldGutter,
  foldKeymap,
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting
} from "@codemirror/language";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { yaml } from "@codemirror/lang-yaml";
import { javascript } from "@codemirror/lang-javascript";
import { tags } from "@lezer/highlight";
import { cn } from "./utils";

export interface CodeViewerProps {
  value: string;
  onChange?: (val: string) => void;
  language?: "yaml" | "javascript" | "shell" | "text";
  readOnly?: boolean;
  className?: string;
  minHeight?: string;
}

const SHELL_KEYWORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "in",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "function",
  "return",
  "exit",
  "local",
  "export",
  "set",
  "unset",
  "echo",
  "printf",
  "true",
  "false",
  "uci",
  "nft",
  "grep",
  "awk",
  "sed",
  "chmod",
  "mkdir",
  "cp",
  "rm",
  "cat"
]);

const shellLanguage = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null;
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    const ch = stream.peek();
    if (ch === '"' || ch === "'") {
      const quote = stream.next();
      let escaped = false;
      while (!stream.eol()) {
        const next = stream.next();
        if (escaped) {
          escaped = false;
          continue;
        }
        if (next === "\\" && quote === '"') {
          escaped = true;
          continue;
        }
        if (next === quote) break;
      }
      return "string";
    }
    if (ch === "$") {
      stream.next();
      if (stream.eat("{")) {
        stream.eatWhile(/[^}]/);
        stream.eat("}");
      } else {
        stream.eatWhile(/[A-Za-z0-9_@#?*$-]/);
      }
      return "propertyName";
    }
    if (stream.match(/^[0-9]+(?:\.[0-9]+)*/)) {
      return "number";
    }
    if (stream.match(/^[A-Za-z_][A-Za-z0-9_-]*/)) {
      const word = stream.current();
      if (SHELL_KEYWORDS.has(word)) return "keyword";
      if (stream.peek() === "=") return "propertyName";
      return null;
    }
    stream.next();
    return null;
  }
});

const forgeHighlight = HighlightStyle.define([
  { tag: tags.comment, color: "var(--md-sys-color-on-surface-variant)", fontStyle: "italic" },
  { tag: tags.propertyName, color: "var(--md-sys-color-primary)", fontWeight: "500" },
  { tag: tags.string, color: "var(--mf-color-success)" },
  { tag: tags.number, color: "var(--md-sys-color-tertiary)" },
  { tag: [tags.bool, tags.null, tags.atom], color: "var(--mf-color-warning)", fontWeight: "600" },
  { tag: tags.keyword, color: "var(--md-sys-color-tertiary)", fontWeight: "600" },
  { tag: tags.function(tags.variableName), color: "var(--md-sys-color-primary)" },
  { tag: tags.punctuation, color: "var(--md-sys-color-on-surface-variant)" }
]);

const baseTheme = EditorView.theme({
  "&": {
    color: "var(--md-sys-color-on-surface)",
    backgroundColor: "transparent"
  },
  ".cm-content": {
    caretColor: "var(--md-sys-color-primary)",
    padding: "10px 0"
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 6%, transparent)"
  },
  ".cm-activeLineGutter": {
    backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 10%, transparent)"
  },
  ".cm-selectionBackground, ::selection": {
    backgroundColor: "color-mix(in srgb, var(--md-sys-color-primary) 24%, transparent)"
  }
});

function langExtension(language: "yaml" | "javascript" | "shell" | "text") {
  if (language === "yaml") return yaml();
  if (language === "javascript") return javascript();
  if (language === "shell") return shellLanguage;
  return [];
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  value,
  onChange,
  language = "yaml",
  readOnly = true,
  className,
  minHeight = "260px"
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const readOnlyCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const parent = containerRef.current;
    if (!parent) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        foldGutter(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        syntaxHighlighting(forgeHighlight),
        baseTheme,
        keymap.of([...defaultKeymap, ...foldKeymap, ...searchKeymap]),
        langCompartment.current.of(langExtension(language)),
        readOnlyCompartment.current.of([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly)
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && onChangeRef.current) {
            onChangeRef.current(update.state.doc.toString());
          }
        })
      ]
    });

    const view = new EditorView({ state, parent });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value }
      });
    }
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        langCompartment.current.reconfigure(langExtension(language)),
        readOnlyCompartment.current.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly)
        ])
      ]
    });
  }, [language, readOnly]);

  return (
    <div
      ref={containerRef}
      style={{ minHeight }}
      className={cn(
        "w-full overflow-hidden rounded-[14px] border border-[var(--mf-divider)] bg-[var(--mf-glass-solid)]",
        className
      )}
    />
  );
};
