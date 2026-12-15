// Tutor widgets are JSON written by a model, and LaTeX inside JSON strings is a trap: "\frac" parses as
// form-feed + "rac", "\theta" as tab + "heta", and "\alpha" is an invalid escape that fails the whole
// block. parseTutorJson() reads such JSON keeping LaTeX intact. Keep in sync with server/src/looseJson.ts.

// LaTeX commands that begin with a letter JSON would read as an escape (b f n r t u).
const AMBIGUOUS = new Set(
  (
    "frac forall flat beta bar bf binom big Big bigg bot boldsymbol backslash bullet because begin " +
    "nabla neq ne neg nu not newline notin nleq ngeq ni nexists " +
    "theta tau times text textbf textit textrm tan tanh to tilde top triangle therefore tfrac " +
    "rho rightarrow right rangle rm rceil rfloor Rightarrow " +
    "underline underbrace uparrow upsilon"
  ).split(" "),
);

/** Rewrite backslashes inside JSON string literals so LaTeX survives JSON.parse. */
export function protectLatex(text: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (!inStr) {
      out += ch;
      if (ch === '"') inStr = true;
      continue;
    }
    if (ch === '"') {
      out += ch;
      inStr = false;
      continue;
    }
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = text[i + 1] ?? "";
    // Already-escaped backslash or quote: keep the pair as written.
    if (next === "\\" || next === '"' || next === "/") {
      out += ch + next;
      i++;
      continue;
    }
    const word = /^[a-zA-Z]+/.exec(text.slice(i + 1))?.[0] ?? "";
    if (/^[bfnrt]$/.test(next) && !AMBIGUOUS.has(word)) {
      out += ch + next; // a real \n, \t etc.
      i++;
      continue;
    }
    if (next === "u" && /^u[0-9a-fA-F]{4}/.test(text.slice(i + 1, i + 6)) && !AMBIGUOUS.has(word)) {
      out += ch;
      continue;
    }
    out += "\\\\"; // LaTeX command or invalid escape: make it a literal backslash
  }
  return out;
}

export function parseTutorJson(text: string): any {
  try {
    return JSON.parse(protectLatex(text));
  } catch {}
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
