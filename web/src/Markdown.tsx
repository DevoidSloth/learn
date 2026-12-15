import DOMPurify from "dompurify";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { useMemo } from "react";
import { highlight } from "./code";
import { Figure, FIGURE_KINDS, type FigureKind } from "./figures";

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const COPY_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

const marked = new Marked(markedKatex({ throwOnError: false, nonStandard: true }), {
  renderer: {
    // Fenced code: syntax colours, the language name, and a copy button.
    code({ text, lang }) {
      const name = (lang ?? "").trim().split(/\s+/)[0];
      return `<div class="codeblock">${name ? `<span class="code-lang">${esc(name)}</span>` : ""}<button type="button" class="code-copy" aria-label="Copy code" title="Copy">${COPY_ICON}</button><pre><code>${highlight(text, name)}</code></pre></div>`;
    },
  },
});

/** Accept \( … \) and \[ … \] maths too (models write both), as $…$ and $$…$$. */
function normaliseMath(src: string) {
  return src
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, m) => `$$${m}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, m) => `$${m.trim()}$`);
}

export function mdToHtml(src: string) {
  return DOMPurify.sanitize(marked.parse(normaliseMath(src), { async: false }) as string);
}

export function Markdown({ text, className = "md" }: { text: string; className?: string }) {
  const html = useMemo(() => mdToHtml(text), [text]);
  return (
    <div
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(e) => {
        const btn = (e.target as HTMLElement).closest?.(".code-copy");
        const code = btn?.parentElement?.querySelector("pre")?.textContent;
        if (!btn || code == null) return;
        navigator.clipboard?.writeText(code).then(() => {
          btn.classList.add("done");
          setTimeout(() => btn.classList.remove("done"), 1200);
        });
      }}
    />
  );
}

const FIG_RE = new RegExp("```(" + FIGURE_KINDS.join("|") + ")[^\\n]*\\n([\\s\\S]*?)```", "g");

/** Markdown that may contain figure fences (plot, svg, mermaid, timeline, interactive). */
export function RichText({ text }: { text: string }) {
  const parts: { kind?: FigureKind; text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(FIG_RE)) {
    if (m.index! > last) parts.push({ text: text.slice(last, m.index) });
    parts.push({ kind: m[1] as FigureKind, text: m[2] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return (
    <>
      {parts.map((p, i) =>
        p.kind ? <Figure key={i} spec={{ kind: p.kind, source: p.text }} /> : p.text.trim() ? <Markdown key={i} text={p.text} /> : null,
      )}
    </>
  );
}
