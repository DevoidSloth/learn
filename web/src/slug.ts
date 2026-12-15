// Mirrors the server's slug() so plan keys match saved concept keys.
export const slug = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "concept";
