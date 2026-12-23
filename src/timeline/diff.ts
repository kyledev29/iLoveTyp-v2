export type Manifest = Record<string, string>;

/** Which files differ between two states (`from` null = nothing before). */
export function diffManifests(from: Manifest | null, to: Manifest): { added: string[]; modified: string[]; deleted: string[] } {
  const a = from ?? {};
  const added: string[] = [], modified: string[] = [], deleted: string[] = [];
  for (const p of Object.keys(to)) { if (!(p in a)) added.push(p); else if (a[p] !== to[p]) modified.push(p); }
  for (const p of Object.keys(a)) if (!(p in to)) deleted.push(p);
  return { added: added.sort(), modified: modified.sort(), deleted: deleted.sort() };
}

export function sameManifest(a: Manifest, b: Manifest): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((p) => b[p] === a[p]);
}
