<div align="center">

<img src="desktop/icon/icon.png" width="112" alt="Learn app icon" />

# Learn

**A personal AI tutor that maps what you know, teaches what you don't, and makes it stick.**

Type any topic, or drop in a 4,000-page textbook. Learn finds the edge of your knowledge, plans a path
from the foundations up, and teaches you one concept at a time with live diagrams, runnable code and
spaced review.

[![Release](https://img.shields.io/github/v/release/DevoidSloth/learn?style=flat-square&color=8b7cf6&label=release)](https://github.com/DevoidSloth/learn/releases/latest)
[![Platform](https://img.shields.io/badge/platform-macOS%20%C2%B7%20Apple%20Silicon-161618?style=flat-square&logo=apple&logoColor=white)](https://github.com/DevoidSloth/learn/releases/latest)
[![Powered by Claude Code](https://img.shields.io/badge/powered%20by-Claude%20Code-d97757?style=flat-square)](https://claude.com/claude-code)
[![Built with Tauri](https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&logo=tauri&logoColor=white)](https://tauri.app)
[![Bun](https://img.shields.io/badge/Bun-runtime-fbf0df?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![React](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=black)](https://react.dev)

[**Download for macOS**](https://github.com/DevoidSloth/learn/releases/latest) ·
[Features](#features) ·
[Getting started](#getting-started) ·
[How it works](#how-it-works) ·
[Development](#development)

<br />

<img src="docs/screenshots/home.jpg" alt="Learn home screen: a knowledge graph drifting behind the prompt 'What do you want to understand?'" width="100%" />

</div>

<br />

## Why Learn

Most AI chat explains things at you. Learn teaches the way a good tutor does.

- **It starts where you are.** Before teaching anything, it probes what you already know and raises or
  lowers the difficulty until it finds where your knowledge runs out.
- **It builds from the foundations.** Every topic becomes a dependency map you approve, and concepts are
  taught in an order where each one rests on things you already understand.
- **It shows instead of tells.** Plots, diagrams, animations and step-through code are drawn for you and
  checked by Claude before you see them.
- **It remembers for you.** Every concept goes into a knowledge graph and is scheduled for spaced review,
  so what you learn this week is still there at exam time.

It is fully local. Your library lives on your machine, and every AI feature runs through your existing
Claude Code login. There are no API keys, accounts or cloud backend.

<br />

## Features

<table>
<tr>
<td width="50%" valign="top">

### Tutor sessions

A three-step method for any topic:

1. **Probe:** asks what you want, then quizzes you adaptively.
2. **Plan:** proposes a dependency map for you to approve.
3. **Teach:** one concept at a time: why it's needed, how you could have discovered it, how it
   connects, and a check that it landed.

Maths renders as LaTeX, facts are checked with web search, and every question is keyboard-first.

</td>
<td width="50%" valign="top">

<img src="docs/screenshots/lesson.jpg" alt="A lesson on LU factorization with LaTeX, a quiz, and the concept map and plan in the side panel" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/screenshots/subject-map.jpg" alt="Subject page showing the LU factorization concept map from foundations to goal" />

</td>
<td width="50%" valign="top">

### A knowledge map that persists

Every concept from every lesson is saved to a per-subject graph, coloured by how well you know it:
**known**, **learning**, **needs work**, **not started**. Click any concept to start a lesson on it.

From a subject you can review what's due, rebuild the map from memory, or export a **visual cheat
sheet**: a poster of the map with the gist and key formula of every concept.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### A connected library

Subjects are shelved automatically into fields and areas (*Mathematics › Linear Algebra*,
*Computer Science › Algorithms*). Claude links concepts **across** subjects: the same idea under
another name, a prerequisite, or a closely related idea.

The graph view clusters your whole library, draws cross-subject links, and filters down to just your
gaps. The tutor builds on what you know from other subjects instead of re-teaching it.

</td>
<td width="50%" valign="top">

<img src="docs/screenshots/graph.jpg" alt="Graph view clustering concepts by field and area with cross-subject links" />

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="docs/screenshots/code-visualiser.jpg" alt="Code visualiser stepping through bubble sort with bars, index pointers and a caption" />

</td>
<td width="50%" valign="top">

### Code you can watch run

For anything that is code, the tutor writes real JavaScript and a small input. Learn runs it in a
sandbox and plays it back **line by line**, captioning what each line did and animating the program's
actual data.

Nothing is drawn by hand, so the picture can't disagree with the code. Arrays, grids, linked lists,
trees, graphs, hash maps, heaps and call stacks are detected and drawn automatically.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### Recursion you can see

Recursive calls grow into a call tree as the program runs, each node showing its arguments and what it
returned. Step with <kbd>←</kbd> <kbd>→</kbd>, scrub, change speed, or press **Edit** to paste your
own code.

The tutor can also set **coding exercises**: you get an editor, tests run in the sandbox, and
*Step through my code* plays your own attempt in the visualiser.

</td>
<td width="50%" valign="top">

<img src="docs/screenshots/recursion.jpg" alt="Recursion tree for naive Fibonacci, with returned values on each call" />

</td>
</tr>
</table>

### Study a course from its own material

Drop a whole textbook, lecture slides, notes or a saved web page onto the home screen or any subject.
PDF, HTML, Word, PowerPoint, EPUB, Markdown and plain text all work, at any size: a 4,400-page, 190 MB
PDF is read in seconds.

- The text is extracted, split into page-numbered sections and indexed for full-text search.
- Claude outlines it into a **course**: the topics it covers, in its own order, one lesson each.
- Every lesson in that subject is taught **from the material**, using its terminology and notation and
  telling you which page to re-read.

### Exam mode

Upload your notes or syllabus and give the exam date and the hours you have.

| Step | What happens |
|---|---|
| **Map** | Claude turns the material into a concept graph and a question bank. |
| **Diagnose** | An adaptive diagnostic chooses questions that split the remaining uncertainty. About 10 questions map 30 concepts. |
| **Plan** | Weak concepts are ranked by exam weight × how many others depend on them, ordered so prerequisites come first, and fitted to your time budget. |
| **Revise** | A three-minute card per concept (core idea, why it has to be that way, worked example, common traps), then questions. Misses come back later in the session. |
| **Cheat sheet** | A printable one-page summary in dependency order, with your weak spots flagged. |

### Spaced review

Each **concept**, not each card, is scheduled with [FSRS](https://github.com/open-spaced-repetition/ts-fsrs).
Every review draws a fresh question from a bank Claude writes and refills, so you practise the idea
rather than memorising the wording. Short answers are graded by meaning. XP, levels, a daily goal and
streaks keep you coming back.

### Visual-first by default

<details>
<summary><b>Figures, animations and visual questions</b></summary>
<br />

- **Figure types:** `plot` (functions from a formula), `svg` (exact diagrams), `mermaid` (flows and
  structures), `timeline`, `interactive` (small explorables with sliders) and `animation` (a process
  playing out, with timed captions). Interactives and animations run in a sandboxed frame with no
  network access.
- **Animations:** the tutor writes only `draw(t)`, a duration and captions; the app supplies play/pause,
  scrubbing with chapter marks, speed and replay.
- **Every diagram is checked.** Figures are rendered to an image and Claude looks at what you will
  actually see, then approves it, corrects it in place, or flags it. Figures that belong to a question
  are never "corrected" into giving the answer away.
- **Visual questions:** pick the matching graph, use figures as answer options, or put steps in order.
- **Rebuild the map:** put a cluster of concepts in dependency order, then see the real map with your
  wrong connections highlighted.
- **Your own images:** paste, drop or attach an image or PDF in a lesson and the tutor reads it.
- **LaTeX everywhere:** in prose, questions, options and explanations, written as `$…$`, `$$…$$`,
  `\(…\)` or `\[…\]`.

Turn visual-first mode off with the gear in the ribbon.

</details>

<details>
<summary><b>How the code visualiser draws data structures</b></summary>
<br />

| Structure in your code | How it's drawn |
|---|---|
| Arrays | Cells, with index variables (`i`, `mid`, `lo`/`hi`) as moving pointers; swaps trade places. `// @bars` draws them as bars. |
| Arrays of arrays | A grid with the current `dp[i][j]` cell outlined. |
| Objects with `next` | A linked list whose arrows re-point in place. |
| Objects with `left`/`right` or `children` | A tree. |
| Adjacency lists | A graph with `visited`, `queue` and `dist` overlaid. |
| `Map` and `Set` | Tables. |
| Array-backed heaps | Both the array and the tree (`// @heap`). |
| Recursive functions | The call stack, plus a tree of calls with arguments and return values. |

Comment directives `// @title @bars @heap @graph @range @hide @skip` tune what's shown. Traces run
JavaScript; when you're learning another language, the tutor also shows the code in that language.
The playground is at the `{ }` button in the ribbon, with a dozen classic algorithms to start from.

</details>

<details>
<summary><b>Keyboard shortcuts</b></summary>
<br />

| Keys | Action |
|---|---|
| <kbd>⌘</kbd> <kbd>K</kbd> | Command palette: jump to any subject, lesson or concept, or run any action |
| <kbd>⌘</kbd> <kbd>\\</kbd> | Toggle the library sidebar |
| <kbd>1</kbd>–<kbd>9</kbd> | Choose an answer |
| <kbd>0</kbd> | "I don't know" |
| <kbd>↵</kbd> | Check and continue |
| <kbd>←</kbd> <kbd>→</kbd> | Step through a code trace |

</details>

<br />

## Getting started

### Requirements

- **[Claude Code](https://claude.com/claude-code)**, installed and logged in. Learn uses your existing
  login; there is nothing else to configure.
- **macOS 12 or later** on Apple Silicon for the desktop app. Browser mode runs anywhere
  [Bun](https://bun.sh) does.

### Install the Mac app

1. Download `Learn_<version>_aarch64.dmg` from the
   [latest release](https://github.com/DevoidSloth/learn/releases/latest).
2. Open it and drag **Learn** into Applications.
3. The app isn't notarized yet, so the first time, **right-click Learn → Open** and confirm.

Your library is stored in `~/Library/Application Support/dev.learn.desktop/`.

### Run from source

```bash
git clone https://github.com/DevoidSloth/learn.git
cd learn
bun run setup     # install dependencies for server, web and desktop

bun run start     # build the UI and serve it at http://localhost:3141
```

Browser mode keeps data in `./data` (override with `LEARN_DATA_DIR`).

<br />

## How it works

```mermaid
flowchart LR
    subgraph App["Learn (Tauri window or browser)"]
        UI["React UI<br/>lessons · graph · review · code visualiser"]
    end
    subgraph Server["Local Bun server"]
        API["HTTP API + SSE"]
        DB[("SQLite<br/>concepts · FSRS · sources · FTS5")]
        Lib["Reference library<br/>section files + search index"]
    end
    Claude["Claude Code<br/>claude -p (headless)"]

    UI <-->|"fetch / stream"| API
    API <--> DB
    API <--> Lib
    API <-->|"stream-json sessions<br/>--json-schema calls"| Claude
    Claude -.->|"Read / Grep"| Lib
```

- **The tutor** is a long-lived `claude -p --input-format stream-json` process, resumable with
  `--resume`. It writes fenced blocks (`quiz`, `ask`, `order`, `plan`, `landed`, `code`, plus figures
  such as `plot`, `mermaid`, `animation` and `trace`) that the UI renders as widgets. The server grades
  answers and writes approved plans into the knowledge graph.
- **Everything else** (concept graphs, question banks, grading, shelving, cross-subject links, diagram
  checks) is a one-shot call with `--json-schema` for structured output.
- **Isolation.** Every call starts Claude with your MCP servers, plugins, `CLAUDE.md` files and skills
  turned off (`--strict-mcp-config --setting-sources "" --disable-slash-commands`). Without this, each
  call would carry around 100k tokens of your personal Claude Code setup.

<details>
<summary><b>Models used for each feature</b></summary>
<br />

| Feature | Mode | Default model |
|---|---|---|
| Tutor sessions | Streaming session, resumable | `claude-opus-5-5` |
| Concept graphs, question banks, crash cards, cheat sheets | One-shot, structured | `claude-sonnet-5-5` |
| Outlining a reference file into a course | One-shot, with Read/Grep over the sections | `claude-sonnet-5-5` |
| Linking concepts across subjects | One-shot, structured | `claude-sonnet-5-5` |
| Diagram checks, visual cheat sheets | One-shot, reads the rendered PNG | `claude-sonnet-5-5` |
| Short-answer grading | One-shot, structured | `claude-haiku-4-5` |
| Filing subjects onto shelves | One-shot, structured | `claude-haiku-4-5` |

</details>

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `LEARN_TUTOR_MODEL` | `claude-opus-5-5` | Model for tutor sessions |
| `LEARN_GEN_MODEL` | `claude-sonnet-5-5` | Model for generation and checks |
| `LEARN_FAST_MODEL` | `claude-haiku-4-5` | Model for grading and shelving |
| `LEARN_DATA_DIR` | `./data` | Where browser mode stores its library |
| `PORT` | `3141` | Server port in browser mode |
| `CLAUDE_BIN` | auto-detected | Path to the `claude` executable |

<br />

## Development

Requires [Bun](https://bun.sh); the desktop app also needs [Rust](https://rustup.rs) and the Xcode
command line tools.

```bash
bun run dev       # API on :3141 in watch mode + Vite on http://localhost:5173
bun run app:dev   # the desktop app in development mode
bun run app       # build Learn.app and the .dmg into desktop/src-tauri/target/release/bundle/
```

The desktop app bundles the server as a single compiled binary (`bun build --compile`), starts it on a
free localhost port, and opens a native window onto it.

### Project layout

```
server/src/
  claude.ts      headless Claude wrapper: one-shot JSON calls and streaming sessions
  prompts.ts     teaching method, tutor protocol, generator prompts and schemas
  lessons.ts     live tutor sessions, answer grading, plan → knowledge graph
  graph.ts       DAG utilities, adaptive diagnostic, exam planner
  srs.ts         FSRS scheduling, XP, streaks
  services.ts    graph building, question banks, crash cards, cheat sheets
  sources.ts     reference library: extraction, sectioning, search index, course outline
  links.ts       shelving subjects and linking concepts across subjects
  index.ts       HTTP API + SSE
web/src/
  shell.tsx      ribbon, library sidebar, command palette
  pages/         home, lesson, subject, graph view, review, exam, playground
  widgets.tsx    quiz, ordering and plan widgets rendered from tutor blocks
  figures.tsx    plot, svg, mermaid, timeline, interactive and animation figures
  trace/         code visualiser: instrument → run in sandbox → scene → views → player
desktop/         Tauri 2 shell; src-tauri/src/lib.rs launches the server sidecar
```

<br />

## Acknowledgements

The teaching method is adapted from the ideas in
[amosblomqvist/learn](https://github.com/amosblomqvist/learn): foundations first, "how could I have
discovered this?", and probe, then plan, then teach. That repository has no license, so this project
shares no code or prompt text with it; the prompts here are written from scratch.

Built with [Claude Code](https://claude.com/claude-code), [Tauri](https://tauri.app),
[Bun](https://bun.sh), [React](https://react.dev), [KaTeX](https://katex.org),
[Mermaid](https://mermaid.js.org), [d3-force](https://d3js.org/d3-force),
[ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) and [acorn](https://github.com/acornjs/acorn).

<div align="center">
<br />
<sub>Made for anyone who wants to actually understand things.</sub>
</div>
