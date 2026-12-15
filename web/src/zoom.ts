// Lesson text size in the desktop app: Cmd/Ctrl with + and - scale the lesson column only (the sidebar,
// map and composer stay put), 0 resets. In a browser the keys are left alone: the browser zooms by itself.
const MIN = 0.7;
const MAX = 2;
const STEP = 0.1;

let zoom = 1;

function apply(z: number, save: boolean) {
  zoom = Math.round(Math.min(MAX, Math.max(MIN, z)) * 100) / 100;
  document.documentElement.style.setProperty("--lesson-zoom", String(zoom)); // read by .thread in index.css
  if (save) fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ zoom }) }).catch(() => {});
}

if ("__LEARN_APP__" in window || "__TAURI_INTERNALS__" in window) {
  fetch("/api/settings")
    .then((r) => r.json())
    .then((s) => typeof s.zoom === "number" && apply(s.zoom, false))
    .catch(() => {});
  window.addEventListener(
    "keydown",
    (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const next = e.key === "=" || e.key === "+" ? zoom + STEP : e.key === "-" || e.key === "_" ? zoom - STEP : e.key === "0" ? 1 : null;
      if (next === null) return;
      e.preventDefault();
      apply(next, true);
    },
    true,
  );
}
