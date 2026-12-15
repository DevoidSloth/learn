import {
  BookOpen,
  ChevronRight,
  Braces,
  Command,
  GraduationCap,
  Home as HomeIcon,
  Moon,
  Network,
  PanelLeft,
  Plus,
  RotateCcw,
  Search,
  Settings as SettingsIcon,
  Sun,
  Target,
  Eye,
  Puzzle,
  Image as ImageIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { go } from "./router";
import { useApp } from "./widgets";

export const IN_APP =
  typeof window !== "undefined" && ("__LEARN_APP__" in window || "__TAURI_INTERNALS__" in window || "__TAURI__" in window);
if (IN_APP) {
  document.documentElement.classList.add("in-app");
  fetch(`/api/client?app=1&ipc=${"__TAURI_INTERNALS__" in window ? 1 : 0}`).catch(() => {});
}
const drag = IN_APP ? { "data-tauri-drag-region": true } : {};

// ── Theme ──────────────────────────────────────────────────────────────────
export function useTheme() {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try {
      return (localStorage.getItem("theme") as "dark" | "light") || "dark";
    } catch {
      return "dark";
    }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("theme", theme);
    } catch {}
  }, [theme]);
  return [theme, () => setTheme((t) => (t === "dark" ? "light" : "dark"))] as const;
}

// ── Top bar with breadcrumbs ──────────────────────────────────────────────
export function TopBar({ crumbs, right }: { crumbs: { label: string; href?: string }[]; right?: ReactNode }) {
  const { setPaletteOpen } = useApp();
  return (
    <header className="topbar" {...drag}>
      <nav className="crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && <ChevronRight size={13} className="faint" />}
            {c.href ? <a href={c.href}>{c.label}</a> : <span className="cur">{c.label}</span>}
          </Fragment>
        ))}
      </nav>
      <span className="spacer" {...drag} />
      {right}
      <button className="search-pill" onClick={() => setPaletteOpen(true)} aria-label="Search and commands">
        <Search size={13} />
        Search
        <kbd>⌘K</kbd>
      </button>
    </header>
  );
}

// ── Ribbon ────────────────────────────────────────────────────────────────
export function Ribbon({ page, onToggleSide, theme, toggleTheme }: { page: string; onToggleSide: () => void; theme: string; toggleTheme: () => void }) {
  const { stats, setPaletteOpen } = useApp();
  const items: [string, string, ReactNode, string, number?][] = [
    ["", "#/", <HomeIcon size={18} />, "Home"],
    ["graph", "#/graph", <Network size={18} />, "Graph view"],
    ["review", "#/review", <RotateCcw size={18} />, "Review", stats?.due],
    ["code", "#/code", <Braces size={18} />, "Code visualiser"],
    ["exam", "#/exam", <GraduationCap size={18} />, "Plan revision for an exam"],
  ];
  return (
    <nav className="ribbon" aria-label="Main" {...drag}>
      <button className="ribbon-btn" onClick={onToggleSide} title="Toggle sidebar (⌘\)" aria-label="Toggle sidebar">
        <PanelLeft size={18} />
      </button>
      <div style={{ height: 8 }} />
      {items.map(([key, href, icon, label, badge]) => (
        <a key={key} href={href} className={`ribbon-btn${page === key ? " on" : ""}`} title={label} aria-label={label}>
          {icon}
          {!!badge && <span className="badge">{badge > 99 ? "99+" : badge}</span>}
        </a>
      ))}
      <button className="ribbon-btn" onClick={() => setPaletteOpen(true)} title="Search and commands (⌘K)" aria-label="Search and commands">
        <Command size={17} />
      </button>
      <div className="spacer" {...drag} />
      <SettingsButton />
      <button className="ribbon-btn" onClick={toggleTheme} title="Switch theme" aria-label="Switch theme">
        {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
      </button>
    </nav>
  );
}

// ── Sidebar: the library ──────────────────────────────────────────────────
export interface TreeSubject {
  id: number;
  title: string;
  kind: string;
  status: string;
  concepts: number;
  learned: number;
  domain: string[];
  lessons: { id: number; title: string }[];
}

interface Shelf {
  name: string;
  path: string;
  shelves: Shelf[];
  subjects: TreeSubject[];
}

/** Group subjects by their domain path into nested shelves (Mathematics > Linear Algebra > …). */
export function buildShelves(subjects: TreeSubject[]): Shelf {
  const root: Shelf = { name: "", path: "", shelves: [], subjects: [] };
  for (const s of subjects) {
    let node = root;
    for (const part of s.domain ?? []) {
      let next = node.shelves.find((x) => x.name === part);
      if (!next) {
        next = { name: part, path: node.path ? `${node.path} > ${part}` : part, shelves: [], subjects: [] };
        node.shelves.push(next);
      }
      node = next;
    }
    node.subjects.push(s);
  }
  const sort = (n: Shelf) => {
    n.shelves.sort((a, b) => a.name.localeCompare(b.name));
    n.subjects.sort((a, b) => a.title.localeCompare(b.title));
    n.shelves.forEach(sort);
  };
  sort(root);
  return root;
}

const countSubjects = (n: Shelf): number => n.subjects.length + n.shelves.reduce((t, x) => t + countSubjects(x), 0);

export function useTree() {
  const { treeVersion, setStats } = useApp();
  const [tree, setTree] = useState<TreeSubject[] | null>(null);
  const [organising, setOrganising] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api("/tree")
      .then((d) => {
        setTree(d.subjects);
        setStats(d.stats);
        setOrganising(!!d.organising);
      })
      .catch(() => setTree([]));
  }, [treeVersion, setStats, tick]);
  // While the library is being filed and linked in the background, refresh so the tree updates live.
  useEffect(() => {
    if (!organising) return;
    const t = setTimeout(() => setTick((x) => x + 1), 4000);
    return () => clearTimeout(t);
  }, [organising, tick]);
  return tree;
}

export function Sidebar({ open, route }: { open: boolean; route: string[] }) {
  const { stats } = useApp();
  const tree = useTree();
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [closedShelves, setClosedShelves] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem("shelves-closed") || "{}");
    } catch {
      return {};
    }
  });
  const toggleShelf = (path: string) =>
    setClosedShelves((c) => {
      const next = { ...c, [path]: !c[path] };
      try {
        localStorage.setItem("shelves-closed", JSON.stringify(next));
      } catch {}
      return next;
    });
  const [page, a] = route;
  const activeSubject = page === "subject" ? Number(a) : null;
  const activeLesson = page === "lesson" ? Number(a) : null;

  // Auto-expand the subject that contains the open lesson.
  useEffect(() => {
    if (!tree) return;
    const sid = activeSubject ?? tree.find((s) => s.lessons.some((l) => l.id === activeLesson))?.id;
    if (sid) setExpanded((e) => (e[sid] ? e : { ...e, [sid]: true }));
  }, [tree, activeSubject, activeLesson]);

  const shelves = useMemo(() => buildShelves(tree ?? []), [tree]);
  const goal = stats?.dailyGoal ?? 100;

  const renderSubject = (s: TreeSubject) => {
    const isOpen = !!expanded[s.id];
    return (
      <div key={s.id}>
        <div className="row" style={{ gap: 0, flexWrap: "nowrap" }}>
          <button
            className="tree-item"
            style={{ width: 24, padding: "5px 4px", flex: "none" }}
            onClick={() => setExpanded((e) => ({ ...e, [s.id]: !isOpen }))}
            aria-label={isOpen ? `Collapse ${s.title}` : `Expand ${s.title}`}
            aria-expanded={isOpen}
          >
            <ChevronRight size={13} className={`chev${isOpen ? " open" : ""}`} />
          </button>
          <a href={`#/subject/${s.id}`} className={`tree-item${activeSubject === s.id ? " on" : ""}`} style={{ paddingLeft: 2 }}>
            {s.kind === "exam" && <GraduationCap size={13} className="faint" style={{ flex: "none" }} aria-label="Exam prep" />}
            <span className="t">{s.title}</span>
            {s.concepts > 0 && <span className="n">{s.learned}/{s.concepts}</span>}
          </a>
        </div>
        {isOpen && (
          <div className="tree-children">
            {s.lessons.length === 0 && <div className="tree-empty">No lessons yet</div>}
            {s.lessons.slice(0, 12).map((l) => (
              <a key={l.id} href={`#/lesson/${l.id}`} className={`tree-item${activeLesson === l.id ? " on" : ""}`}>
                <BookOpen size={13} className="faint" style={{ flex: "none" }} />
                <span className="t">{l.title}</span>
              </a>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside className={`side${open ? "" : " closed"}`} aria-label="Library">
      <div className="side-head" {...drag}>
        <span className="side-title" {...drag}>Library</span>
        <span className="spacer" {...drag} />
        <a className="icon-btn" href="#/" title="New subject" aria-label="New subject">
          <Plus size={16} />
        </a>
      </div>
      <div className="side-body">
        {tree && tree.length === 0 && (
          <p className="tree-empty" style={{ lineHeight: 1.5 }}>
            Nothing here yet. Start a subject from the home screen and it will appear in your library.
          </p>
        )}
        {shelves.shelves.map(function renderShelf(sh: Shelf): ReactNode {
          const closed = !!closedShelves[sh.path];
          return (
            <div key={sh.path}>
              <button className="tree-item shelf" onClick={() => toggleShelf(sh.path)} aria-expanded={!closed}>
                <ChevronRight size={13} className={`chev${closed ? "" : " open"}`} />
                <span className="t">{sh.name}</span>
                <span className="n">{countSubjects(sh)}</span>
              </button>
              {!closed && (
                <div className="tree-children shelf-children">
                  {sh.shelves.map(renderShelf)}
                  {sh.subjects.map(renderSubject)}
                </div>
              )}
            </div>
          );
        })}
        {shelves.subjects.length > 0 && (
          <>
            {shelves.shelves.length > 0 && <div className="tree-section">Not filed yet</div>}
            {shelves.subjects.map(renderSubject)}
          </>
        )}
      </div>
      <div className="side-foot">
        <div className="goal">
          <div className="goal-top">
            <span>
              <b>{stats?.xpToday ?? 0}</b> / {goal} XP today
            </span>
            <span>{stats?.streak ? `${stats.streak}-day streak` : ""}</span>
          </div>
          <div className="goal-bar" role="progressbar" aria-valuenow={stats?.xpToday ?? 0} aria-valuemax={goal} aria-label="Daily goal">
            <div style={{ width: `${Math.min(100, ((stats?.xpToday ?? 0) / goal) * 100)}%` }} />
          </div>
        </div>
        <div className="tiny faint">
          Level {stats?.level ?? 1}, {stats?.known ?? 0} concepts known
        </div>
      </div>
    </aside>
  );
}

// ── Command palette ───────────────────────────────────────────────────────
interface Item {
  group: string;
  label: string;
  meta?: string;
  icon: ReactNode;
  run: () => void;
}

function score(q: string, text: string) {
  if (!q) return 1;
  const t = text.toLowerCase();
  const s = q.toLowerCase();
  if (t.includes(s)) return 100 - t.indexOf(s);
  let i = 0;
  for (const ch of t) if (ch === s[i]) i++;
  return i === s.length ? 10 : 0;
}

export function Palette({ toggleTheme, toggleSide }: { toggleTheme: () => void; toggleSide: () => void }) {
  const { paletteOpen, setPaletteOpen, treeVersion } = useApp();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [data, setData] = useState<{ subjects: any[]; concepts: any[] }>({ subjects: [], concepts: [] });
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!paletteOpen) return;
    setQ("");
    setSel(0);
    Promise.all([api("/tree"), api("/graph")])
      .then(([t, g]) => setData({ subjects: t.subjects, concepts: g.concepts }))
      .catch(() => {});
  }, [paletteOpen, treeVersion]);

  const close = () => setPaletteOpen(false);
  const items = useMemo(() => {
    const all: Item[] = [
      { group: "Actions", label: "Learn something new", icon: <Plus size={15} />, run: () => go("/") },
      { group: "Actions", label: "Start review", icon: <RotateCcw size={15} />, run: () => go("/review") },
      { group: "Actions", label: "Plan revision for an exam", icon: <GraduationCap size={15} />, run: () => go("/exam") },
      { group: "Actions", label: "Open graph view", icon: <Network size={15} />, run: () => go("/graph") },
      { group: "Actions", label: "Open code visualiser (step through any code)", icon: <Braces size={15} />, run: () => go("/code") },
      { group: "Actions", label: "Toggle sidebar", meta: "⌘\\", icon: <PanelLeft size={15} />, run: toggleSide },
      { group: "Actions", label: "Reorganise library (re-file subjects and re-link concepts)", icon: <Network size={15} />, run: () => api("/library/organise", { method: "POST" }) },
      { group: "Actions", label: "Toggle visual-first lessons", icon: <Eye size={15} />, run: () => api("/settings").then((st) => api("/settings", { json: { visual: !st.visual } })) },
      { group: "Actions", label: "Switch light or dark theme", icon: <Sun size={15} />, run: toggleTheme },
    ];
    for (const s of data.subjects) {
      all.push({ group: "Subjects", label: s.title, meta: (s.domain ?? []).join(" › ") || (s.kind === "exam" ? "Exam" : `${s.learned}/${s.concepts}`), icon: <Target size={15} />, run: () => go(`/subject/${s.id}`) });
      if (s.concepts >= 3) {
        all.push({ group: "Visual", label: `Rebuild the map: ${s.title}`, icon: <Puzzle size={15} />, run: () => go(`/rebuild/${s.id}`) });
        all.push({ group: "Visual", label: `Visual cheat sheet: ${s.title}`, icon: <ImageIcon size={15} />, run: () => go(`/poster/${s.id}`) });
      }
      for (const l of s.lessons)
        if (l.title !== s.title)
          all.push({ group: "Lessons", label: l.title, meta: s.title, icon: <BookOpen size={15} />, run: () => go(`/lesson/${l.id}`) });
    }
    for (const c of data.concepts)
      all.push({ group: "Concepts", label: c.label, meta: c.subject, icon: <Network size={15} />, run: () => go(`/subject/${c.subject_id}?c=${c.id}`) });
    const rank = ["Actions", "Subjects", "Lessons", "Visual", "Concepts"];
    all.sort((a, b) => rank.indexOf(a.group) - rank.indexOf(b.group));
    return all
      .map((it) => ({ it, s: Math.max(score(q, it.label), q ? score(q, it.meta ?? "") * 0.3 : 0) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => rank.indexOf(a.it.group) - rank.indexOf(b.it.group) || (q ? b.s - a.s : 0))
      .slice(0, q ? 40 : 18)
      .map((x) => x.it);
  }, [q, data, toggleSide, toggleTheme]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    list.current?.querySelector(".palette-item.on")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!paletteOpen) return null;
  const run = (it?: Item) => {
    if (!it) return;
    close();
    it.run();
  };
  let lastGroup = "";
  return (
    <div className="palette-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-label="Search and commands">
        <div className="palette-input">
          <Search size={17} />
          <input
            autoFocus
            placeholder="Search subjects, lessons, concepts, or run a command"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter") run(items[sel]);
              else if (e.key === "Escape") close();
            }}
          />
        </div>
        <div className="palette-list" ref={list}>
          {items.length === 0 && <div className="palette-empty">Nothing matches "{q}".</div>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <Fragment key={`${it.group}-${it.label}-${i}`}>
                {head && <div className="palette-group">{head}</div>}
                <button className={`palette-item${i === sel ? " on" : ""}`} onMouseMove={() => setSel(i)} onClick={() => run(it)}>
                  {it.icon}
                  {it.label}
                  {it.meta && <span className="meta">{it.meta}</span>}
                </button>
              </Fragment>
            );
          })}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
          <span><kbd>↵</kbd> open</span>
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}

// ── Settings ──────────────────────────────────────────────────────────────
export interface AppSettings {
  visual: boolean;
  dailyGoal: number;
}

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  useEffect(() => {
    api("/settings").then(setSettings).catch(() => {});
  }, []);
  const update = async (patch: Partial<AppSettings>) => {
    setSettings((s) => (s ? { ...s, ...patch } : s));
    setSettings(await api("/settings", { json: patch }));
  };
  return [settings, update] as const;
}

function SettingsButton() {
  const [open, setOpen] = useState(false);
  const [settings, update] = useSettings();
  const { refreshTree } = useApp();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={box} style={{ position: "relative" }}>
      <button className={`ribbon-btn${open ? " on" : ""}`} onClick={() => setOpen((o) => !o)} title="Settings" aria-label="Settings" aria-expanded={open}>
        <SettingsIcon size={17} />
      </button>
      {open && settings && (
        <div className="popover" role="dialog" aria-label="Settings">
          <label className="setting">
            <span className="setting-text">
              <span className="setting-title"><Eye size={14} /> Visual-first lessons</span>
              <span className="setting-sub">Lead every idea with a diagram, plot or interactive, and ask more visual questions.</span>
            </span>
            <input type="checkbox" className="switch" checked={settings.visual} onChange={(e) => update({ visual: e.target.checked })} />
          </label>
          <label className="setting">
            <span className="setting-text">
              <span className="setting-title">Daily goal</span>
              <span className="setting-sub">XP to aim for each day.</span>
            </span>
            <select
              className="input"
              style={{ width: 92 }}
              value={settings.dailyGoal}
              onChange={(e) => update({ dailyGoal: Number(e.target.value) }).then(refreshTree)}
            >
              {[50, 100, 150, 250, 400].map((v) => (
                <option key={v} value={v}>{v} XP</option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
