# Learn

A local app that makes it easy (and fun) to learn anything, and to revise fast before an exam.
Every AI feature runs through headless Claude Code (`claude -p`) using your existing Claude login.
There are no API keys and no cloud backend.

## Run it

Requires [Bun](https://bun.sh) and [Claude Code](https://claude.com/claude-code) (logged in).

**As a Mac app** (also needs Rust; Xcode command line tools):

```bash
bun run setup
bun run app        # → desktop/src-tauri/target/release/bundle/macos/Learn.app (+ .dmg)
```

The app bundles the server as a single compiled binary, starts it on a free localhost port, and opens a
native window. Your data lives in `~/Library/Application Support/dev.learn.desktop/`.

**In a browser:**

```bash
bun run start      # build the UI and serve on http://localhost:3141
bun run dev        # or: API on :3141 (watch mode) + Vite on http://localhost:5173
```

Browser mode keeps data in `./data` (override with `LEARN_DATA_DIR`).

## The interface

An Obsidian-style workspace, dark by default (light theme in the ribbon):

- **Home**: your whole knowledge graph drifts behind a single prompt: *What do you want to understand?*
- **Library sidebar**: subjects and their lessons as a tree. `⌘\` toggles it.
- **Graph view**: every concept you've met, coloured by how well you know it. Zoom, drag, filter by subject
  or to gaps only, click a concept to be taught it.
- **⌘K command palette**: jump to any subject, lesson or concept, or run any action.
- **Keyboard-first questions**: `1`–`9` choose, `0` is "I don't know", `↵` checks and continues.

## What it does

**Learn anything.** Type a topic and a tutor session starts. It follows one method:

1. **Probe:** it asks what you actually want, then quizzes you, raising and lowering the difficulty until it
   finds where your knowledge runs out.
2. **Plan:** it proposes a dependency map. Foundations you can accept without caveats sit at the bottom;
   your goal sits at the top. You approve it before teaching starts.
3. **Teach:** one concept at a time: why we need it, how you could have discovered it, how it connects to
   what you already know, and a quiz to check it landed.

The tutor checks facts it isn't sure of with web search. Maths renders as LaTeX and diagrams as Mermaid.

**A knowledge map that persists.** Every concept from every lesson is saved to a per-subject graph,
coloured by how well you know it. Click any concept to start a lesson focused on it.

**Spaced review.** Each concept, not each card, is scheduled with FSRS. Every review draws a *fresh*
question from a bank Claude writes and refills, so you practise the idea rather than memorising the
wording. Short answers are graded by meaning.

**Exam mode.** Upload notes, a syllabus or PDFs, and give the exam date and the hours you have.
1. Claude turns the material into a concept graph and a question bank.
2. A short **adaptive diagnostic** maps the graph. Getting a concept right implies you know what it
   rests on; missing one flags what builds on it. Questions are chosen to split the remaining
   uncertainty, so about 10 questions can map 30 concepts.
3. A **time-budgeted plan** ranks weak concepts by exam weight × how many other concepts depend on them,
   then orders them so prerequisites always come first.
4. **Revise:** for each concept, a three-minute card (core idea, why it has to be that way, a worked
   example, common traps), then questions. Misses come back again later in the session.
5. A printable **one-page cheat sheet** in dependency order, with your weak spots flagged.

**Study a course from its own material.** Drop a file on the home screen or on any subject page: a whole
textbook, lecture slides, notes, a saved web page. PDF, HTML, Word, PowerPoint, EPUB, Markdown or plain text,
at any size (a 4,400-page, 190 MB PDF is read in a few seconds).
1. The text is extracted and split into section files small enough for Claude to open one at a time, with
   page numbers kept, and indexed for full-text search.
2. Claude outlines the file into a **course**: the series of topics it covers, in its own order, each one
   lesson long. The subject's Course tab lists them; start the next one, tick them off as you go.
3. Every lesson in that subject is taught from the material. The tutor searches it, reads the relevant
   sections, uses its terminology and notation, and tells you the page to re-read. Review questions, crash
   cards and explanations are given the matching passages too.

You can add more files to a subject at any time (the Reference tab, or drop them into a lesson). Scanned PDFs
with no text layer still work, but the tutor has to look at the pages as images, which is slower.

**Motivation.** XP, levels, a daily goal and streaks.

## Visual learning

Visual-first mode is on by default; turn it off with the gear in the ribbon.

- **Figures everywhere.** The tutor, explainer cards and explanations can draw `plot` (functions from a formula),
  `svg` (exact diagrams), `mermaid` (flows and structures), `timeline`, `interactive` (small explorables with
  sliders) and `animation` (a process playing out, with timed captions). Interactives and animations run in a
  sandboxed frame with no network access.
- **Animations.** The tutor writes only `draw(t)`, a duration and captions; the app supplies play/pause,
  scrubbing with chapter marks at each caption, speed and replay. Animations start when scrolled into view
  (not with reduced motion). Because `draw(t)` depends only on `t`, the checker gets a contact sheet of frames
  and verifies every step.
- **Every diagram is checked.** Plots, SVGs and Mermaid diagrams are rendered to an image and Claude looks at
  what you actually see, then approves it, corrects it in place, or flags it. Figures that belong to a question
  are never "corrected" into giving the answer away.
- **Visual questions.** Quizzes can show a figure, use figures as answer options ("which graph matches?"), or ask
  you to put steps in order. Review questions follow suit.
- **Rebuild the map.** Put a cluster of concepts in dependency order; see the real map with your wrong
  connections highlighted.
- **Visual cheat sheet.** A poster of the subject's map with a gist and key formula on every concept, saved as
  a PNG to your Downloads folder.
- **Maths everywhere.** LaTeX renders in prose, questions, options, ordering items and explanations, written
  as `$…$`, `$$…$$`, `\(…\)` or `\[…\]`. Tutor widgets are read with a LaTeX-safe JSON parser, so `\frac`
  or `\theta` written with a single backslash still comes through intact.
- **Your own images.** Paste, drop or attach an image (or PDF) in a lesson, or start from one on the home screen,
  and the tutor reads it.

## Code and algorithms

- **Code that runs in front of you.** For anything that is code, the tutor writes a `trace`: real JavaScript and
  a small input. The app runs it in a sandbox and plays it back line by line, with the running line
  highlighted, a caption saying what that line just did ("swaps a[2] and a[3]", "condition is false",
  "fib returns 2"), and the program's actual data drawn and animated as it changes. Nothing is drawn by hand,
  so the picture can't disagree with the code.
- **Data structures, drawn automatically.** Arrays as cells, with index variables (`i`, `mid`, `lo`/`hi`) as
  moving pointers and swaps as cells trading places (or as bars for sorting). Arrays of arrays as a grid with
  the `dp[i][j]` cell outlined. Objects with `next` as a linked list whose arrows re-point in place; objects
  with `left`/`right` or `children` as a tree. Adjacency lists as a graph with `visited`, `queue` and `dist`
  overlaid. Maps and sets as tables. Array-backed heaps as both the array and the tree.
- **Recursion you can see.** The call stack, and for recursive functions the tree of calls growing as it
  runs, each call showing its arguments and what it returned.
- **Step, scrub, edit.** Play/pause, step with `←` `→`, scrub, change speed. Press Edit to change the code or
  the input and run it again.
- **Checked like every other figure.** Claude gets an account of the run (what it returned and printed, final
  values, any error) and confirms it does what the lesson says, or corrects the code.
- **Coding exercises.** The tutor can set a small function to write. You get an editor, its tests run in the
  sandbox (an infinite loop fails a test instead of hanging), and "Step through my code" plays your own
  attempt in the visualiser. The tutor then sees your code and which tests failed.
- **Code visualiser page.** The `{ }` button in the ribbon (or ⌘K → "code visualiser") opens a playground
  with a dozen classic examples where you can paste any JavaScript and watch it run.
- **Readable code blocks.** Syntax highlighting for the common languages, and a copy button.

Traces and exercises run JavaScript. When you are learning in another language, the tutor shows the code in
that language as well and traces the same algorithm in JavaScript.

## A connected library

- **Automatic shelving.** Every subject is filed under a field and area (Mathematics › Linear Algebra,
  Physics › Optics, …) as soon as you create it. Claude reuses your existing shelves so related subjects land
  together. The sidebar shows the shelves as a tree; use "Move" on a subject page to override.
- **Connections across subjects.** When a subject gains concepts, Claude links them to concepts from your
  other subjects: the *same idea* under another name, a *prerequisite* in either direction, or a closely
  *related* idea (with a one-line reason). Older subjects are organised in the background on startup;
  "Reorganise library" in ⌘K redoes everything.
- **Where you see them.** The graph view clusters concepts by area with labels and draws cross-subject links
  (dashed). Subject maps show prerequisites from other subjects as ghost concepts, and list every connection.
  The tutor is told what you already know from other subjects and builds on it instead of re-teaching it.

## How Claude is used

All AI calls go through `server/src/claude.ts`:

| Feature | Mode | Default model |
|---|---|---|
| Tutor sessions | Long-lived `claude -p --input-format stream-json`, resumable with `--resume` | `claude-opus-5-5` |
| Concept graphs, question banks, crash cards, cheat sheets | One-shot, `--json-schema` for structured output | `claude-sonnet-5-5` |
| Short-answer grading | One-shot, `--json-schema` | `claude-haiku-4-5` |
| Outlining a reference file into topics | One-shot, `--json-schema`, with Read/Grep over the section files | `claude-sonnet-5-5` |
| Filing subjects into shelves | One-shot, `--json-schema` | `claude-haiku-4-5` |
| Linking concepts across subjects | One-shot, `--json-schema` | `claude-sonnet-5-5` |
| Diagram checks, visual cheat sheets | One-shot, `--json-schema` (diagram checks read the rendered PNG) | `claude-sonnet-5-5` |

Override with `LEARN_TUTOR_MODEL`, `LEARN_GEN_MODEL`, `LEARN_FAST_MODEL`.

Each call starts Claude with your MCP servers, plugins, `CLAUDE.md` files and skills turned off
(`--strict-mcp-config --setting-sources "" --disable-slash-commands`). Without that, every call would
also carry ~100k tokens of your personal Claude Code setup.

Tutor output uses fenced blocks (`quiz`, `ask`, `order`, `code`, `plan`, `landed`, and figures such as `mermaid`, `plot`, `animation` and `trace`). The UI renders
them as widgets, and the server grades answers and writes plans into the knowledge graph.

## Layout

```
server/src/
  claude.ts    headless Claude wrapper (one-shot JSON + streaming sessions)
  prompts.ts   teaching method, tutor protocol, generator prompts and schemas
  lessons.ts   live tutor sessions, answer grading, plan → knowledge graph
  graph.ts     DAG utilities, adaptive diagnostic, cram planner
  srs.ts       FSRS scheduling, XP, streaks
  services.ts  graph building, question bank, crash cards, cheat sheets
  sources.ts   reference library: text extraction, sectioning, search index, course outline
  index.ts     HTTP API + SSE
web/src/       React UI (shell.tsx, pages/, widgets.tsx, Graph.tsx, Markdown.tsx)
web/src/trace/ code visualiser: instrument.ts (rewrites code to record itself), run.ts (sandbox),
               scene.ts (what to draw at each step), views.tsx, Trace.tsx (player)
desktop/       Tauri app shell (src-tauri/src/lib.rs starts the server sidecar)
```

## Credit

The teaching method is adapted from the ideas in
[amosblomqvist/learn](https://github.com/amosblomqvist/learn) (foundations first; "how could I have
discovered this?"; probe, then plan, then teach). That repo has no license, so this project shares no
code or prompt text with it. The prompts here are written from scratch.
