import { useEffect, useState } from "react";

export const go = (path: string) => {
  location.hash = path;
};

const parse = () => {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean), query: new URLSearchParams(query) };
};

/** Route segments, e.g. ["subject", "3"]. Query string is available via useQuery(). */
export function useRoute(): string[] {
  const [parts, setParts] = useState(() => parse().parts);
  useEffect(() => {
    const on = () => setParts(parse().parts);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parts;
}

export function useQuery(): URLSearchParams {
  const [q, setQ] = useState(() => parse().query);
  useEffect(() => {
    const on = () => setQ(parse().query);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return q;
}
