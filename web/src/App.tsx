import { useCallback, useEffect, useState } from "react";
import { GraphView } from "./pages/GraphView";
import { Home } from "./pages/Home";
import { Lesson } from "./pages/Lesson";
import { NewExam } from "./pages/NewExam";
import { Playground } from "./pages/Playground";
import { Cram, Diagnostic, Review } from "./pages/Practice";
import { Subject } from "./pages/Subject";
import { Poster, Rebuild } from "./pages/Visual";
import { useRoute } from "./router";
import { Palette, Ribbon, Sidebar, useTheme } from "./shell";
import { AppState, useApp } from "./widgets";

function Routes({ route }: { route: string[] }) {
  const [page, a] = route;
  const id = Number(a);
  switch (page) {
    case "lesson":
      return <Lesson key={id} id={id} />;
    case "subject":
      return <Subject key={id} id={id} />;
    case "review":
      return <Review key={a ?? "all"} subjectId={a ? id : undefined} />;
    case "diagnostic":
      return <Diagnostic key={id} subjectId={id} />;
    case "cram":
      return <Cram key={id} subjectId={id} />;
    case "exam":
      return <NewExam />;
    case "graph":
      return <GraphView />;
    case "code":
      return <Playground />;
    case "rebuild":
      return <Rebuild key={id} subjectId={id} />;
    case "poster":
      return <Poster key={id} subjectId={id} />;
    default:
      return <Home />;
  }
}

function Shell() {
  const route = useRoute();
  const [theme, toggleTheme] = useTheme();
  const { setPaletteOpen, paletteOpen } = useApp();
  const [sideOpen, setSideOpen] = useState(() => {
    try {
      return localStorage.getItem("side") !== "0";
    } catch {
      return true;
    }
  });
  const toggleSide = useCallback(() => {
    setSideOpen((o) => {
      try {
        localStorage.setItem("side", o ? "0" : "1");
      } catch {}
      return !o;
    });
  }, []);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(!paletteOpen);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\") {
        e.preventDefault();
        toggleSide();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [paletteOpen, setPaletteOpen, toggleSide]);

  return (
    <div className="app">
      <Ribbon page={route[0] ?? ""} onToggleSide={toggleSide} theme={theme} toggleTheme={toggleTheme} />
      <Sidebar open={sideOpen} route={route} />
      <main className="main">
        <Routes route={route} />
      </main>
      <Palette toggleTheme={toggleTheme} toggleSide={toggleSide} />
    </div>
  );
}

export default function App() {
  return (
    <AppState>
      <Shell />
    </AppState>
  );
}
