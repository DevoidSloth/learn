export async function api<T = any>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(`/api${path}`, {
    ...rest,
    method: rest.method ?? (json !== undefined ? "POST" : "GET"),
    headers: json !== undefined ? { "content-type": "application/json" } : rest.headers,
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

/** Consume a server-sent-event stream from GET or POST. */
export async function stream(
  path: string,
  onEvent: (e: any) => void,
  init?: { method?: string; json?: unknown },
) {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? (init?.json !== undefined ? "POST" : "GET"),
    headers: init?.json !== undefined ? { "content-type": "application/json" } : undefined,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (chunk.startsWith("data: ")) {
        const e = JSON.parse(chunk.slice(6));
        if (e.type === "error") throw new Error(e.error);
        onEvent(e);
      }
    }
  }
}

/** Add a file to a subject's reference library. Sent as the raw body so huge files stream to disk. */
export async function uploadSource(subjectId: number, file: File) {
  const res = await fetch(`/api/subjects/${subjectId}/sources?name=${encodeURIComponent(file.name || "file")}`, {
    method: "POST",
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status})`);
  return data as { sourceId: number };
}

export interface Source {
  id: number;
  name: string;
  status: "reading" | "outlining" | "ready" | "error";
  detail: string;
  pages: number | null;
  unit: "page" | "slide";
  chars: number;
  sections: number;
  summary: string;
}

export interface Topic {
  id: number;
  source_id: number;
  position: number;
  unit: string;
  title: string;
  summary: string;
  done: number;
  lesson_id: number | null;
  where: string;
}

export interface Stats {
  xp: number;
  level: number;
  levelProgress: number;
  xpToday: number;
  answeredToday: number;
  dailyGoal: number;
  streak: number;
  accuracy: number;
  due: number;
  known: number;
}

export interface Concept {
  id: number;
  key: string;
  label: string;
  summary: string;
  root: number;
  weight: number;
  state: "new" | "weak" | "taught" | "known";
  inferred: "known" | "weak" | null;
  due_at: string | null;
  mastery: number;
}

export interface PublicQuestion {
  id: number;
  kind: "mcq" | "short" | "order";
  question: string;
  options: string[];
  items?: string[];
  figure?: { kind: string; source: string } | null;
  figureChecked?: string;
  multi: boolean;
  concept: { id: number; label: string; subjectId: number };
}
