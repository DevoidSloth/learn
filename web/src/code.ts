// Syntax highlighting for code the tutor writes and code the learner types.
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";

const LANGS = { bash, c, cpp, csharp, css, go, java, javascript, json, kotlin, python, ruby, rust, sql, swift, typescript, xml };
for (const [name, def] of Object.entries(LANGS)) hljs.registerLanguage(name, def);
hljs.registerAliases(["js", "jsx", "mjs", "node"], { languageName: "javascript" });
hljs.registerAliases(["ts", "tsx"], { languageName: "typescript" });
hljs.registerAliases(["py", "python3"], { languageName: "python" });
hljs.registerAliases(["sh", "shell", "zsh"], { languageName: "bash" });
hljs.registerAliases(["html", "svg"], { languageName: "xml" });
hljs.registerAliases(["c++", "cc"], { languageName: "cpp" });
hljs.registerAliases(["cs", "c#"], { languageName: "csharp" });
hljs.registerAliases(["golang"], { languageName: "go" });
hljs.registerAliases(["rs"], { languageName: "rust" });
hljs.registerAliases(["rb"], { languageName: "ruby" });
hljs.registerAliases(["kt"], { languageName: "kotlin" });

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Highlighted HTML for a code block. Unknown or missing languages are guessed, or left plain. */
export function highlight(code: string, lang?: string): string {
  try {
    const name = lang?.toLowerCase().trim();
    if (name && hljs.getLanguage(name)) return hljs.highlight(code, { language: name, ignoreIllegals: true }).value;
    if (name === "text" || name === "plain" || name === "output") return escape(code);
    return hljs.highlightAuto(code).value;
  } catch {
    return escape(code);
  }
}

/** Highlight, then split into lines, closing and reopening any token that spans a line break. */
export function highlightLines(code: string, lang = "javascript"): string[] {
  const html = highlight(code, lang);
  const lines: string[] = [];
  const open: string[] = [];
  let cur = "";
  for (let i = 0; i < html.length; ) {
    if (html[i] === "<") {
      const end = html.indexOf(">", i) + 1;
      const tag = html.slice(i, end);
      if (tag.startsWith("</")) open.pop();
      else open.push(tag);
      cur += tag;
      i = end;
    } else if (html[i] === "\n") {
      lines.push(cur + "</span>".repeat(open.length));
      cur = open.join("");
      i++;
    } else cur += html[i++];
  }
  lines.push(cur);
  return lines;
}
