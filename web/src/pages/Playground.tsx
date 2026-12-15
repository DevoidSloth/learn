import { useState } from "react";
import { useQuery } from "../router";
import { Figure } from "../figures";
import { TopBar } from "../shell";
import { EXAMPLES } from "../trace/examples";

/** Paste any JavaScript and watch it run, one line at a time. */
export function Playground() {
  // #/code?ex=2&step=14 opens an example on a given step.
  const query = useQuery();
  const [pick, setPick] = useState(() => Math.max(0, Math.min(EXAMPLES.length - 1, Number(query.get("ex")) || 0)));
  const step = query.get("step");
  return (
    <>
      <TopBar crumbs={[{ label: "Code visualiser" }]} />
      <div className="scroll">
        <div className="play">
          <h1>Code visualiser</h1>
          <p className="lede">
            Real code, run for real, one line at a time. Arrays, linked lists, trees, graphs, tables and recursion are drawn from the
            program's actual state. Press Edit to change the code or paste your own JavaScript.
          </p>
          <div className="play-examples">
            {EXAMPLES.map((e, i) => (
              <button key={e.name} className={`chip-btn${i === pick ? " on" : ""}`} onClick={() => setPick(i)}>
                {e.name}
              </button>
            ))}
          </div>
          <Figure key={pick} spec={{ kind: "trace", source: EXAMPLES[pick].code }} startAt={step != null ? Number(step) : undefined} />
        </div>
      </div>
    </>
  );
}
