import { ArrowUp, BookOpen, FileText, GraduationCap, Paperclip, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, uploadSource } from "../api";
import { ForceGraph, type MapConcept } from "../Graph";
import { go } from "../router";
import { TopBar, useTree } from "../shell";
import { useApp } from "../widgets";

const IDEAS = ["How vaccines train the immune system", "Bayes' theorem", "How a CPU runs code", "Supply and demand", "Eigenvectors"];

// Shown behind the prompt before you've learned anything.
function sampleGraph() {
  const topics: [string, string[], [number, number][]][] = [
    [
      "light",
      ["Sunlight is a mix of colours", "Light is a wave", "Wavelength sets colour", "Air molecules scatter light", "Short waves scatter more", "The sky looks blue", "Sunsets look red", "Eyes favour blue over violet", "Why not violet"],
      [[0, 3], [1, 2], [2, 4], [3, 4], [4, 5], [4, 6], [5, 8], [7, 8], [0, 2]],
    ],
    [
      "prob",
      ["Probability as frequency", "Conditional probability", "Joint probability", "Bayes' theorem", "Base rates", "Medical test paradox", "Updating beliefs"],
      [[0, 1], [0, 2], [1, 3], [2, 3], [3, 4], [4, 5], [3, 6], [3, 5]],
    ],
    [
      "cpu",
      ["Binary numbers", "Logic gates", "Adders", "Registers", "Memory addresses", "Instructions", "Fetch-decode-execute", "Clock cycles"],
      [[0, 1], [1, 2], [1, 3], [3, 6], [4, 5], [5, 6], [7, 6], [2, 5]],
    ],
  ];
  const concepts: MapConcept[] = [];
  const edges: { from_id: number; to_id: number }[] = [];
  const states = ["known", "known", "taught", "weak", "new", "new"] as const;
  let id = 1;
  for (const [, labels, links] of topics) {
    const base = id;
    labels.forEach((label, i) =>
      concepts.push({ id: id++, label, root: i === 0 ? 1 : 0, inferred: null, state: states[(i * 7 + base) % states.length] }),
    );
    for (const [a, b] of links) edges.push({ from_id: base + a, to_id: base + b });
  }
  return { concepts, edges };
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function Home() {
  const { stats, refreshTree } = useApp();
  const tree = useTree();
  const [graph, setGraph] = useState<{ concepts: MapConcept[]; edges: any[] } | null>(null);
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const isImage = (f: File) => f.type.startsWith("image/");
  // One image starts a lesson about it. Anything else becomes a course taught from the files.
  const image = files.length === 1 && isImage(files[0]) ? files[0] : null;
  const docs = image ? [] : files;
  const preview = useMemo(() => (image ? URL.createObjectURL(image) : ""), [image]);
  const [progress, setProgress] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api("/graph").then(setGraph).catch(() => setGraph({ concepts: [], edges: [] }));
  }, []);
  const sample = useMemo(sampleGraph, []);
  const isSample = graph !== null && graph.concepts.length < 6;
  const shown = graph ? (isSample ? sample : graph) : null;

  const start = async (title: string) => {
    if ((!title.trim() && !files.length) || busy) return;
    setBusy(true);
    setErr("");
    try {
      let r: any;
      if (docs.length) {
        const name = title.trim() || docs[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "My course";
        r = await api("/subjects", { json: { title: name, reference: true } });
        for (const [i, f] of docs.entries()) {
          setProgress(docs.length > 1 ? `Adding ${i + 1} of ${docs.length}…` : "Adding your file…");
          await uploadSource(r.subjectId, f);
        }
        refreshTree();
        go(`/subject/${r.subjectId}`);
        return;
      }
      if (image) {
        // An image (a textbook figure, a photo of notes): the tutor opens with it.
        const form = new FormData();
        form.set("title", title.trim());
        form.set("goal", title.trim() ? "" : "Understand what this image shows");
        form.append("files", image, image.name || "image.png");
        const res = await fetch("/api/subjects", { method: "POST", body: form });
        r = await res.json();
        if (!res.ok) throw new Error(r.error);
      } else r = await api("/subjects", { json: { title: title.trim() } });
      refreshTree();
      go(`/lesson/${r.lessonId}`);
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
      setProgress("");
    }
  };

  const lastLesson = tree?.flatMap((s) => s.lessons.map((l) => ({ ...l, subject: s.title })))[0];

  return (
    <>
      <TopBar crumbs={[{ label: "Home" }]} />
      <div
        className="home"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) setFiles([...e.dataTransfer.files]);
        }}
      >
        {shown && (
          <ForceGraph
            concepts={shown.concepts}
            edges={shown.edges}
            links={isSample ? [] : (graph as any).links}
            groupPath={isSample ? undefined : (c: any) => [...(c.domain ?? []), c.subject]}
            ambient
          />
        )}
        {shown && (
          <div className="canvas-note">
            {isSample ? "An example map. Yours grows here as you learn." : `${graph!.concepts.length} concepts across your library`}
          </div>
        )}
        <div className="home-center">
          <div className="home-greet">{greeting()}</div>
          <h1 className="home-title">What do you want to understand?</h1>
          <form
            className="prompt"
            onSubmit={(e) => {
              e.preventDefault();
              start(topic);
            }}
          >
            {image && (
              <span className="attach-chip">
                <img src={preview} alt="" />
                <button type="button" className="icon-btn" aria-label="Remove image" onClick={() => setFiles([])}>
                  <X size={12} />
                </button>
              </span>
            )}
            {docs.length > 0 && (
              <span className="file-chip" title={docs.map((f) => f.name).join(", ")}>
                <FileText size={14} />
                <span>{docs.length > 1 ? `${docs.length} files` : docs[0].name}</span>
                <button type="button" className="icon-btn" aria-label="Remove files" onClick={() => setFiles([])}>
                  <X size={12} />
                </button>
              </span>
            )}
            <input
              onPaste={(e) => {
                const f = [...e.clipboardData.files].find((x) => x.type.startsWith("image/"));
                if (f) {
                  e.preventDefault();
                  setFiles([f]);
                }
              }}
              autoFocus
              aria-label="Topic to learn"
              placeholder={docs.length ? "Name this course (optional)" : image ? "What do you want to know about it? (optional)" : "A concept, a skill, a whole field…"}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            />
            <button type="button" className="icon-btn" onClick={() => fileInput.current?.click()} title="Study from a file: a textbook, slides, notes or an image" aria-label="Study from a file">
              <Paperclip size={17} />
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files?.length) setFiles([...e.target.files]);
                e.target.value = "";
              }}
            />
            <button className="btn" disabled={busy || (!topic.trim() && !files.length)} aria-label="Start learning">
              {busy ? progress || "Starting…" : (
                <>
                  Start <ArrowUp size={15} style={{ transform: "rotate(90deg)" }} />
                </>
              )}
            </button>
          </form>
          <div className="ideas">
            {IDEAS.map((i) => (
              <button key={i} onClick={() => start(i)} disabled={busy}>
                {i}
              </button>
            ))}
          </div>
          <p className="home-drop-hint">
            Studying a course? Drop the textbook, slides or notes here, at any size, and learn it topic by topic.
          </p>
          {err && <p className="err small">{err}</p>}
        </div>

        <div className="home-dock">
          {lastLesson && (
            <a className="dock-card" href={`#/lesson/${lastLesson.id}`}>
              <span className="ic"><BookOpen size={16} /></span>
              <span>
                <div className="l1">Continue</div>
                <div className="l2">{lastLesson.title}</div>
              </span>
            </a>
          )}
          <a className="dock-card" href="#/review">
            <span className="ic"><RotateCcw size={16} /></span>
            <span>
              <div className="l1">{stats?.due ? `Review ${stats.due} concept${stats.due > 1 ? "s" : ""}` : "Review"}</div>
              <div className="l2">{stats?.due ? "Due now, before you forget them" : "Nothing due right now"}</div>
            </span>
          </a>
          <a className="dock-card" href="#/exam">
            <span className="ic"><GraduationCap size={16} /></span>
            <span>
              <div className="l1">Exam coming up?</div>
              <div className="l2">Plan revision from your notes</div>
            </span>
          </a>
        </div>
      </div>
    </>
  );
}
