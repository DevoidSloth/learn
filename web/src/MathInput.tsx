// Maths typing for the app's answer boxes. One mode, chosen from the button on the box and shared by all of them:
//   plain    nothing is changed
//   symbols  != becomes ≠, <= becomes ≤ and so on, as you type (Backspace straight after undoes it)
//   latex    maths between $…$ is LaTeX, with a live preview
//   typst    maths between $…$ is Typst, with a live preview; it is converted to LaTeX when sent,
//            so the tutor, the grader and the rest of the app only ever see LaTeX
import katex from "katex";
import { typst2tex } from "tex2typst";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type KeyboardEvent,
  type TextareaHTMLAttributes,
} from "react";

export type InputMode = "plain" | "symbols" | "latex" | "typst";

const MODES: { id: InputMode; short: string; label: string; hint: string }[] = [
  { id: "plain", short: "Aa", label: "Plain text", hint: "Nothing is changed as you type" },
  { id: "symbols", short: "≠", label: "Symbols", hint: "!= → ≠   <= → ≤   >= → ≥   -> → →   => → ⇒" },
  { id: "latex", short: "TeX", label: "LaTeX", hint: "Maths between $…$, e.g. $\\sum_{k=0}^{n} k$" },
  { id: "typst", short: "Typst", label: "Typst", hint: "Maths between $…$, e.g. $sum_(k=0)^n k$" },
];

// ── The mode, kept in the server's settings (the app's port, and so its localStorage, changes every launch) ──
let mode: InputMode = "symbols";
let loaded = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

function load() {
  if (loaded) return;
  loaded = true;
  fetch("/api/settings")
    .then((r) => r.json())
    .then((s) => {
      if (MODES.some((m) => m.id === s.inputMode) && s.inputMode !== mode) {
        mode = s.inputMode;
        emit();
      }
    })
    .catch(() => {});
}

export function setInputMode(m: InputMode) {
  mode = m;
  emit();
  fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputMode: m }) }).catch(() => {});
}

export function useInputMode(): InputMode {
  useEffect(load, []);
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => mode,
  );
}

// ── Symbols mode ───────────────────────────────────────────────────────────
// Longest first. "≤>" is "<=>" after its first two characters have already become ≤.
const RULES: [string, string][] = [
  ["<->", "↔"],
  ["≤>", "⇔"],
  ["!=", "≠"],
  ["<=", "≤"],
  [">=", "≥"],
  ["->", "→"],
  ["=>", "⇒"],
  ["~=", "≈"],
  ["+-", "±"],
];

/** Handlers for a textarea or input that give it symbols mode. Call `onKeyDown` first; true means it handled the key. */
export function useMathTyping(setValue: (v: string) => void) {
  const m = useInputMode();
  const last = useRef<{ pos: number; from: string; to: string } | null>(null);
  const caret = useRef<{ el: HTMLTextAreaElement | HTMLInputElement; pos: number } | null>(null);
  useLayoutEffect(() => {
    if (!caret.current) return;
    const { el, pos } = caret.current;
    caret.current = null;
    el.setSelectionRange(pos, pos);
  });

  const onChange = (e: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    const el = e.target;
    let v = el.value;
    const pos = el.selectionStart ?? v.length;
    if (m === "symbols" && (e.nativeEvent as InputEvent).inputType === "insertText") {
      const before = v.slice(0, pos);
      const rule = RULES.find(([from]) => before.endsWith(from));
      if (rule) {
        const [from, to] = rule;
        const at = pos - from.length + to.length;
        v = before.slice(0, pos - from.length) + to + v.slice(pos);
        caret.current = { el, pos: at };
        last.current = { pos: at, from, to };
      }
    }
    setValue(v);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    const el = e.currentTarget;
    const l = last.current;
    last.current = null;
    // Backspace straight after a replacement puts back what was typed.
    if (e.key === "Backspace" && l && el.selectionStart === l.pos && el.selectionEnd === l.pos && el.value.slice(0, l.pos).endsWith(l.to)) {
      e.preventDefault();
      const start = l.pos - l.to.length;
      caret.current = { el, pos: start + l.from.length };
      setValue(el.value.slice(0, start) + l.from + el.value.slice(l.pos));
      return true;
    }
    return false;
  };

  return { mode: m, onChange, onKeyDown };
}

// ── LaTeX and Typst ────────────────────────────────────────────────────────
/** What is actually sent: Typst maths is converted to LaTeX; everything else goes as typed. */
export function toSend(text: string, m: InputMode) {
  if (m !== "typst") return text;
  return text.replace(/\$([^$]+)\$/g, (whole, inner: string) => {
    // In Typst, spaces inside the dollars ("$ x $") mean a displayed equation.
    const display = /^\s/.test(inner) && /\s$/.test(inner);
    try {
      const tex = typst2tex(inner.trim());
      return display ? `$$${tex}$$` : `$${tex}$`;
    } catch {
      return whole;
    }
  });
}

const MATH_RE = /\$\$([\s\S]+?)\$\$|\$((?!\s)[^$\n]*?[^\s$])\$/g;

/** Plain text with $…$ and $$…$$ rendered as maths. Line breaks and spacing are kept as typed. */
export function MathText({ text, className }: { text: string; className?: string }) {
  const parts = useMemo(() => {
    const out: { html?: string; text?: string }[] = [];
    let at = 0;
    for (const m of text.matchAll(MATH_RE)) {
      if (m.index! > at) out.push({ text: text.slice(at, m.index) });
      out.push({ html: katex.renderToString(m[1] ?? m[2], { throwOnError: false, displayMode: m[1] != null }) });
      at = m.index! + m[0].length;
    }
    if (at < text.length) out.push({ text: text.slice(at) });
    return out;
  }, [text]);
  return (
    <span className={className}>
      {parts.map((p, i) => (p.html ? <span key={i} dangerouslySetInnerHTML={{ __html: p.html }} /> : <span key={i}>{p.text}</span>))}
    </span>
  );
}

/** Live preview of the maths being typed, in LaTeX and Typst modes. */
export function MathPreview({ text }: { text: string }) {
  const m = useInputMode();
  if ((m !== "latex" && m !== "typst") || !text.includes("$")) return null;
  return (
    <div className="math-preview" aria-label="Preview">
      <MathText text={toSend(text, m)} />
    </div>
  );
}

// ── The mode button ────────────────────────────────────────────────────────
export function ModeButton({ up = false }: { up?: boolean }) {
  const m = useInputMode();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  const cur = MODES.find((x) => x.id === m)!;
  return (
    <span ref={box} className={`mode-wrap${up ? " up" : ""}`}>
      <button
        type="button"
        className={`mode-btn${open ? " on" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title={`Maths typing: ${cur.label}`}
        aria-label={`Maths typing: ${cur.label}. Change`}
        aria-expanded={open}
      >
        {cur.short}
      </button>
      {open && (
        <span className="mode-menu" role="menu">
          {MODES.map((x) => (
            <button
              key={x.id}
              type="button"
              role="menuitemradio"
              aria-checked={x.id === m}
              className={`mode-item${x.id === m ? " on" : ""}`}
              onClick={() => {
                setInputMode(x.id);
                setOpen(false);
              }}
            >
              <span className="mode-short">{x.short}</span>
              <span>
                <span className="mode-label">{x.label}</span>
                <span className="mode-hint">{x.hint}</span>
              </span>
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

/** A textarea with the mode button in its top right corner and a maths preview underneath. */
export function MathTextarea({
  value,
  onValue,
  onKeyDown,
  className = "",
  ...rest
}: { value: string; onValue: (v: string) => void } & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
  const typing = useMathTyping(onValue);
  return (
    <div className="mathbox">
      <textarea
        {...rest}
        className={className}
        value={value}
        onChange={typing.onChange}
        onKeyDown={(e) => {
          if (!typing.onKeyDown(e)) onKeyDown?.(e);
        }}
      />
      <ModeButton />
      <MathPreview text={value} />
    </div>
  );
}
