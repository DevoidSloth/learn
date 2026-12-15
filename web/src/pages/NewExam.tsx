import { Upload } from "lucide-react";
import { useState } from "react";
import { go } from "../router";
import { TopBar } from "../shell";
import { useApp } from "../widgets";

export function NewExam() {
  const { refreshTree } = useApp();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const tomorrow = new Date(Date.now() + 86400000);
  tomorrow.setHours(9, 0, 0, 0);
  const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const form = new FormData(e.currentTarget);
    form.set("kind", "exam");
    const at = form.get("examAt") as string;
    if (at) form.set("examAt", new Date(at).toISOString());
    try {
      const res = await fetch("/api/subjects", { method: "POST", body: form });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error);
      refreshTree();
      go(`/subject/${d.subjectId}`);
    } catch (e: any) {
      setErr(e.message);
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Exam prep" }, { label: "New plan" }]} />
      <div className="scroll">
        <div className="page">
          <header className="page-head">
            <h1>Plan revision for an exam</h1>
            <p className="lede">
              Tell us what's on it and how long you have. We'll map the subject, find your gaps with a short diagnostic, and
              order your time so the foundations everything else rests on come first.
            </p>
          </header>
          <form className="form" onSubmit={submit}>
            <div className="field">
              <label htmlFor="title">Exam or subject</label>
              <input id="title" name="title" className="input" required placeholder="Organic Chemistry midterm, chapters 4–7" />
            </div>
            <div className="form-row">
              <div className="field">
                <label htmlFor="examAt">Exam date and time</label>
                <input id="examAt" name="examAt" type="datetime-local" className="input" defaultValue={local} />
              </div>
              <div className="field">
                <label htmlFor="hours">Hours to study</label>
                <input id="hours" name="hours" type="number" min="0.5" step="0.5" defaultValue="3" className="input" />
              </div>
            </div>
            <div className="field">
              <label htmlFor="material">Syllabus, topic list or notes</label>
              <textarea id="material" name="material" className="input" placeholder="Paste anything: the topic list, lecture notes, past-paper questions. More detail gives a sharper map." />
            </div>
            <div className="field">
              <label htmlFor="files">Files</label>
              <label className="btn ghost" style={{ justifySelf: "start", cursor: "pointer" }}>
                <Upload size={15} /> {files.length ? `${files.length} file${files.length > 1 ? "s" : ""} selected` : "Add textbooks, slides, notes or photos"}
                <input
                  id="files"
                  name="files"
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => setFiles([...(e.target.files ?? [])].map((f) => f.name))}
                />
              </label>
              {files.length > 0 && <span className="hint">{files.join(", ")}</span>}
              <span className="hint">Any size: a whole textbook is fine. PDF, HTML, Word, PowerPoint, EPUB or text. Files stay on this computer.</span>
            </div>
            <div className="field">
              <label htmlFor="goal">Anything else</label>
              <input id="goal" name="goal" className="input" placeholder="Optional. For example: I mostly struggle with mechanisms" />
            </div>
            {err && <p className="err">{err}</p>}
            <div>
              <button className="btn lg" disabled={busy}>{busy ? "Uploading…" : "Build my study map"}</button>
            </div>
          </form>
        </div>
      </div>
    </>
  );
}
