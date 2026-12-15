import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { fieldPalette, ForceGraph, Legend, STATE_LABEL, tone, type CrossLink, type MapConcept } from "../Graph";

/** Cluster key: field › area, or the subject itself when it hasn't been filed yet. */
const areaOf = (c: any) => (c.domain?.length ? c.domain.slice(0, 2).join(" › ") : c.subject ?? "Unfiled");
import { go } from "../router";
import { TopBar } from "../shell";

export function GraphView() {
  const [data, setData] = useState<{
    concepts: (MapConcept & { subject_id: number; subject: string; summary: string; domain: string[] })[];
    edges: any[];
    links: CrossLink[];
  } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showLinks, setShowLinks] = useState(true);
  const [showGroups, setShowGroups] = useState(true);
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [sel, setSel] = useState<MapConcept | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    api("/graph").then(setData).catch((e) => setErr(e.message));
  }, []);

  // Fields and their areas, with concept counts, for the filter panel.
  const areas = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data?.concepts ?? []) m.set(areaOf(c), (m.get(areaOf(c)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data]);

  // Fields → their areas, for the filter tree.
  const fields = useMemo(() => {
    const m = new Map<string, [string, number][]>();
    for (const [area, n] of areas) {
      const field = area.split(" › ")[0];
      m.set(field, [...(m.get(field) ?? []), [area, n]]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [areas]);
  // Distinct colours per field, assigned across the whole library so filtering never recolours anything.
  const colorOfField = useMemo(() => {
    const all = [...new Set((data?.concepts ?? []).map((c) => (c.domain?.[0] as string) ?? c.subject))].sort();
    const pal = fieldPalette();
    return (f: string) => pal[Math.max(0, all.indexOf(f)) % pal.length];
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return null;
    const concepts = data.concepts.filter((c) => !hidden.has(areaOf(c)) && (!onlyGaps || ["weak", "new"].includes(tone(c))));
    const ids = new Set(concepts.map((c) => c.id));
    return {
      concepts,
      edges: data.edges.filter((e) => ids.has(e.from_id) && ids.has(e.to_id)),
      links: showLinks ? (data.links ?? []).filter((e) => ids.has(e.from_id) && ids.has(e.to_id)) : [],
    };
  }, [data, hidden, onlyGaps, showLinks]);

  const selFull = sel ? data?.concepts.find((c) => c.id === sel.id) : null;

  const teach = async () => {
    if (!selFull) return;
    const r = await api(`/subjects/${selFull.subject_id}/lessons`, { json: { conceptId: selFull.id } });
    go(`/lesson/${r.lessonId}`);
  };

  return (
    <>
      <TopBar crumbs={[{ label: "Graph view" }]} />
      <div className="graph-page">
        {err && <p className="err" style={{ padding: 24 }}>{err}</p>}
        {filtered && filtered.concepts.length > 0 && (
          <ForceGraph
            concepts={filtered.concepts}
            edges={filtered.edges}
            links={filtered.links}
            groupPath={(c: any) => [...(c.domain ?? []), c.subject]}
            showGroups={showGroups}
            colorOfField={colorOfField}
            padLeft={280}
            onSelect={setSel}
            selected={sel?.id ?? null}
          />
        )}
        {data && data.concepts.length === 0 && (
          <div className="done-hero">
            <div className="big">Your graph is empty</div>
            <p>Every concept you learn becomes a node here, linked to the ideas it builds on.</p>
            <a className="btn" href="#/">Learn something</a>
          </div>
        )}
        {data && data.concepts.length > 0 && (
          <div className="glass-panel graph-filters">
            <div className="small" style={{ fontWeight: 600 }}>Library</div>
            <div className="stack" style={{ gap: 4 }}>
              {fields.map(([field, list]) => {
                const allOn = list.every(([a]) => !hidden.has(a));
                return (
                  <div key={field} className="filter-field">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={allOn}
                        onChange={() =>
                          setHidden((h) => {
                            const next = new Set(h);
                            for (const [a] of list) allOn ? next.add(a) : next.delete(a);
                            return next;
                          })
                        }
                      />
                      <i className="field-swatch" style={{ background: colorOfField(field) }} />
                      <span style={{ flex: 1, fontWeight: 550 }}>{field}</span>
                    </label>
                    {list.map(([area, n]) => (
                      <label key={area} className="check filter-area">
                        <input
                          type="checkbox"
                          checked={!hidden.has(area)}
                          onChange={() =>
                            setHidden((h) => {
                              const next = new Set(h);
                              if (next.has(area)) next.delete(area);
                              else next.add(area);
                              return next;
                            })
                          }
                        />
                        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {area.includes(" › ") ? area.split(" › ").slice(1).join(" › ") : area}
                        </span>
                        <span className="tiny faint">{n}</span>
                      </label>
                    ))}
                  </div>
                );
              })}
            </div>
            <label className="check">
              <input type="checkbox" checked={showGroups} onChange={() => setShowGroups((v) => !v)} />
              Show groups
            </label>
            <label className="check">
              <input type="checkbox" checked={showLinks} onChange={() => setShowLinks((v) => !v)} />
              Connections across subjects
              <span className="tiny faint">{data.links?.length ?? 0}</span>
            </label>
            <label className="check">
              <input type="checkbox" checked={onlyGaps} onChange={() => setOnlyGaps((v) => !v)} />
              Show only gaps
            </label>
            <Legend />
            <div className="tiny faint">Scroll to zoom, drag to move. Click a concept for details.</div>
          </div>
        )}
        {selFull && (
          <div className="glass-panel graph-card">
            <div className="tiny muted">{[...(selFull.domain ?? []), selFull.subject].join(" › ")}</div>
            <h3 style={{ margin: 0 }}>{selFull.label}</h3>
            <span className="legend"><span><i className={`dot ${tone(selFull)}`} />{STATE_LABEL[tone(selFull)]}{selFull.root ? ", foundation" : ""}</span></span>
            {selFull.summary && <p className="small" style={{ margin: 0, color: "var(--text-2)" }}>{selFull.summary}</p>}
            {(data?.links ?? [])
              .filter((l) => l.from_id === selFull.id || l.to_id === selFull.id)
              .map((l) => {
                const otherId = l.from_id === selFull.id ? l.to_id : l.from_id;
                const other = data!.concepts.find((c) => c.id === otherId);
                if (!other) return null;
                const rel = l.kind === "same" ? "Same idea as" : l.kind === "prerequisite" ? (l.to_id === selFull.id ? "Builds on" : "Leads to") : "Related to";
                return (
                  <button key={`${l.from_id}-${l.to_id}`} className="graph-link" onClick={() => setSel(other)}>
                    <span className={`conn-kind ${l.kind}`}>{rel}</span>
                    <span>{other.label}</span>
                    <span className="tiny faint">{other.subject}</span>
                  </button>
                );
              })}
            <div className="row">
              <button className="btn sm" onClick={teach}>Teach me this</button>
              <a className="btn sm ghost" href={`#/subject/${selFull.subject_id}`}>Open subject</a>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
