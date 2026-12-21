const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** The smallest single replacement that turns `prev` into `next` (so the editor keeps its cursor and undo history). */
export function changeRange(prev: string, next: string): { from: number; to: number; insert: string } {
  const max = Math.min(prev.length, next.length);
  let a = 0;
  while (a < max && prev.charCodeAt(a) === next.charCodeAt(a)) a++;
  if (a > 0 && isHigh(prev.charCodeAt(a - 1))) a--; // never cut a character in two
  let b = 0;
  while (b < max - a && prev.charCodeAt(prev.length - 1 - b) === next.charCodeAt(next.length - 1 - b)) b++;
  if (b > 0 && isLow(prev.charCodeAt(prev.length - b))) b--;
  return { from: a, to: prev.length - b, insert: next.slice(a, next.length - b) };
}
