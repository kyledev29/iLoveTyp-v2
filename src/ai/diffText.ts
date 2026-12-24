/** A unified diff of two texts (whole lines, with a little context). For the AI to compare two versions of a file. */
const MAX_SIDE = 2000, MAX_OUT = 300;

const lines = (t: string) => { const a = t.split("\n"); if (a.length > 1 && a[a.length - 1] === "") a.pop(); return a; };

export function unifiedDiff(a: string, b: string, labelA: string, labelB: string, context = 2): string {
  if (a === b) return "The files are identical.";
  const x = lines(a), y = lines(b);
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const mx = x.slice(s, x.length - e), my = y.slice(s, y.length - e);
  if (mx.length > MAX_SIDE || my.length > MAX_SIDE) return `The files differ in a large area (${mx.length} lines against ${my.length}, starting at line ${s + 1}). Compare smaller parts with read_file ranges.`;

  // longest common subsequence of the differing middle part
  const w = my.length + 1, dp = new Int32Array((mx.length + 1) * w);
  for (let i = mx.length - 1; i >= 0; i--) for (let j = my.length - 1; j >= 0; j--) dp[i * w + j] = mx[i] === my[j] ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  type Op = { t: " " | "-" | "+"; line: string; ia: number; ib: number };
  const ops: Op[] = [];
  for (let k = 0; k < s; k++) ops.push({ t: " ", line: x[k], ia: k, ib: k });
  let i = 0, j = 0;
  while (i < mx.length || j < my.length) {
    if (i < mx.length && j < my.length && mx[i] === my[j]) { ops.push({ t: " ", line: mx[i], ia: s + i, ib: s + j }); i++; j++; }
    else if (i < mx.length && (j === my.length || dp[(i + 1) * w + j] >= dp[i * w + j + 1])) { ops.push({ t: "-", line: mx[i], ia: s + i, ib: s + j }); i++; }
    else { ops.push({ t: "+", line: my[j], ia: s + i, ib: s + j }); j++; }
  }
  for (let k = 0; k < e; k++) ops.push({ t: " ", line: x[x.length - e + k], ia: x.length - e + k, ib: y.length - e + k });

  const out = [`--- ${labelA}`, `+++ ${labelB}`];
  const changed = ops.flatMap((o, idx) => (o.t === " " ? [] : [idx]));
  let n = 0;
  while (n < changed.length) {
    let from = Math.max(0, changed[n] - context), to = Math.min(ops.length - 1, changed[n] + context);
    while (n + 1 < changed.length && changed[n + 1] - context <= to + 1) { n++; to = Math.min(ops.length - 1, changed[n] + context); }
    n++;
    const hunk = ops.slice(from, to + 1);
    const a0 = hunk.find((o) => o.t !== "+")?.ia ?? hunk[0].ia, b0 = hunk.find((o) => o.t !== "-")?.ib ?? hunk[0].ib;
    out.push(`@@ -${a0 + 1},${hunk.filter((o) => o.t !== "+").length} +${b0 + 1},${hunk.filter((o) => o.t !== "-").length} @@`);
    for (const o of hunk) out.push(o.t + o.line);
    if (out.length > MAX_OUT) { out.length = MAX_OUT; out.push("… (diff cut)"); break; }
  }
  return out.join("\n");
}
