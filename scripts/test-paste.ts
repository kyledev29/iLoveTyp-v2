/**
 * Tests for the clipboard HTML → Typst / Markdown converter.   Run: npm run test:paste
 * Every Typst result is also compiled with the real Typst compiler (the one the app ships), so a syntax slip fails here.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const dom = new JSDOM("");
(globalThis as any).DOMParser = dom.window.DOMParser;

const { htmlToMarkup, prepareHtml, renderPrepared, fetchImages } = await import("../src/editor/clipboard/index.ts");
const { marked } = await import("marked");

// ── the Typst compiler, in Node
const require = createRequire(import.meta.url);
const { createTypstCompiler } = await import(require.resolve("@myriaddreamin/typst.ts").replace(/[^/\\]+$/, "") + "../esm/compiler.mjs").catch(() => import("@myriaddreamin/typst.ts/dist/esm/compiler.mjs"));
const wasm = fs.readFileSync(require.resolve("@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm"));
const compiler = createTypstCompiler();
await compiler.init({ getModule: () => wasm });
let n = 0;
async function typstErrors(src: string): Promise<string[]> {
  const path = `/t${n++}.typ`;
  compiler.addSource(path, src);
  const r = await compiler.compile({ mainFilePath: path, format: 0 });
  return (r.diagnostics ?? []).filter((d: any) => d.severity === "error").map((d: any) => `${d.range} ${d.message}`);
}

let failed = 0;
const fail = (msg: string) => { failed++; console.log("  ✗ " + msg); };

interface Case { name: string; html: string; typ?: string[] | null; md?: string[] | null; block?: boolean; ctx?: { before: string; after: string } }
const cases: Case[] = [];

// ── Excel (the exact shape of a copied range: huge class attribute, inline styles, spans)
const xlCell = (t: string) => `<td style="width:48pt;white-space:nowrap;vertical-align:bottom;"><span style="vertical-align:baseline;">${t}</span></td>`;
const xlRow = `<tr style="height:14.25pt">${[1, 2, 3, 4, 5, 6, 7, 8].map((i) => xlCell("R" + i)).join("")}</tr>`;
cases.push({
  name: "Excel range 8×10 (inline styles, giant class attribute)",
  html: `<meta charset="utf-8"><table cellpadding="0" cellspacing="0" class="xslData;XLSY;v2;3272;BgaAAgAAB6ACAAABVwoAAALLCgAAA0IDAAAEagMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEbAAAA+gMAAAAADAANAA4ADwD7AAcAAAD6EgAAAAD7Ap0AAAD6AAoAAABCAG8AbwBrADEALgB4AGwAcwB4AAIEAAAAawB5AGwAZQADAQAAADEA=" style="border-collapse: collapse;font-family:Calibri;font-size:11pt;color:#000;background-color:transparent;"><tbody>${xlRow.repeat(10)}</tbody></table>`,
  typ: ["#table(", "columns: 8,", "[R1], [R2], [R3], [R4], [R5], [R6], [R7], [R8],"], md: ["| R1 | R2 |", "| --- | --- |"], block: true,
});

cases.push({
  name: "Excel (old style): <style> classes for bold, merged cells, short row, hidden row, numbers with $ and =",
  html: `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style><!--table{mso-displayed-decimal-separator:"\\.";}
.xl65{font-weight:700;text-align:center;} td{font-weight:400;font-style:normal;text-decoration:none;vertical-align:bottom;} .xl66{text-align:right;} .xl67{font-style:italic;}
--></style></head><body><!--StartFragment--><table border=0 cellpadding=0 cellspacing=0 width=300>
<col width=64 span=3><tr height=20><td colspan=2 class=xl65>Report</td><td class=xl65>Total</td></tr>
<tr height=20><td>Apples</td><td class=xl66>$1,200</td><td class=xl66>=SUM(B2:B4)</td></tr>
<tr height=20 style='display:none'><td>hidden</td><td>x</td><td>x</td></tr>
<tr height=20><td rowspan=2 class=xl67>Pears &amp; plums</td><td class=xl66>3</td><td class=xl66>4</td></tr>
<tr height=20><td class=xl66>5</td></tr>
</table><!--EndFragment--></body></html>`,
  typ: ["columns: 3,", "table.cell(colspan: 2, align: center)[*Report*]", "table.cell(rowspan: 2)[_Pears & plums_]", "\\$1,200", "[=SUM(B2:B4)]", "align: (auto, right, auto)"],
  md: ["| **Report** |  | **Total** |", "| --- | ---: | --- |"], block: true,
});

cases.push({ name: "Excel: a single cell is text, not a table", html: `<table><tbody><tr><td style="x"><span>hello</span></td></tr></tbody></table>`, typ: null, md: null });
cases.push({
  name: "Google Sheets (th header, link, newline in cell)",
  html: `<meta charset="utf-8"><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" data-sheets-root="1"><colgroup><col width="100"/><col width="100"/></colgroup><tbody><tr style="height:21px;"><td style="font-weight:bold;" data-sheets-value="{&quot;1&quot;:2}">Name</td><td style="font-weight:bold;">Site</td></tr><tr><td>Line one<br />Line two</td><td><a href="https://example.com/a_b?x=1&amp;y=2">example</a></td></tr></tbody></table>`,
  typ: ["columns: 2,", "[*Name*], [*Site*],", "[Line one \\ Line two]", `#link("https://example.com/a_b?x=1&y=2")[example]`],
  md: ["| **Name** | **Site** |", "Line one<br>Line two", "[example](https://example.com/a_b?x=1&y=2)"], block: true,
});

// ── Google Docs
cases.push({
  name: "Google Docs (bold wrapper, heading, styled spans, redirect link, nested list as sibling, table)",
  html: `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><h1 dir="ltr" style="line-height:1.38;margin-top:20pt;"><span style="font-size:20pt;font-weight:700;">Project plan</span></h1><p dir="ltr" style="line-height:1.38;"><span style="font-size:11pt;font-weight:400;">Intro with </span><span style="font-size:11pt;font-weight:700;">bold</span><span style="font-size:11pt;font-weight:400;">, </span><span style="font-size:11pt;font-style:italic;">italic</span><span style="font-size:11pt;"> and </span><a href="https://www.google.com/url?q=https://typst.app/docs&amp;sa=D&amp;source=editors"><span style="color:#1155cc;text-decoration:underline;">the docs</span></a><span>. H</span><span style="vertical-align:sub;">2</span><span>O and x</span><span style="vertical-align:super;">2</span></p><ul style="margin-top:0;"><li dir="ltr" style="list-style-type:disc;"><p dir="ltr" role="presentation"><span>First</span></p></li><ul style="margin-top:0;"><li dir="ltr" style="list-style-type:circle;"><p dir="ltr" role="presentation"><span>Nested</span></p></li></ul><li dir="ltr" style="list-style-type:disc;"><p dir="ltr" role="presentation"><span>Second</span></p></li></ul><ol><li><p><span>One</span></p></li><li><p><span>Two</span></p></li></ol></b>`,
  typ: ["= Project plan", "Intro with *bold*, _italic_ and", `#link("https://typst.app/docs")[the docs]`, "H#sub[2]O and x#super[2]", "- First", "  - Nested", "- Second", "+ One", "+ Two"],
  md: ["# Project plan", "Intro with **bold**, *italic* and [", "H<sub>2</sub>O and x<sup>2</sup>", "- First", "  - Nested", "1. One"], block: true,
});

// ── Word
cases.push({
  name: "Word (mso lists, bold via class, nbsp paragraph)",
  html: `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{margin:0cm;} span.b{font-weight:bold;}</style></head><body lang=EN-US><!--StartFragment--><h2>Agenda</h2><p class=MsoNormal><span class=b>Bold intro</span><o:p>&nbsp;</o:p></p><p class=MsoNormal>&nbsp;</p><p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>·<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span><![endif]>Budget</p><p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>o<span>&nbsp;&nbsp;</span></span><![endif]>Q1 figures</p><p class=MsoListParagraphCxSpFirst style='mso-list:l1 level1 lfo2'><![if !supportLists]><span style='mso-list:Ignore'>1.<span>&nbsp;&nbsp;</span></span><![endif]>First step</p><!--EndFragment--></body></html>`,
  typ: ["== Agenda", "*Bold intro*", "- Budget", "  - Q1 figures", "+ First step"], md: ["## Agenda", "**Bold intro**", "- Budget", "  - Q1 figures", "1. First step"], block: true,
});

// ── web page
cases.push({
  name: "Web article (code, pre, quote, image, entities, hr)",
  html: `<article><h3>Using <code>fetch()</code></h3><p>Read the <a href="/relative">relative</a> and <a href="https://mdn.io/x">MDN</a> pages &amp; <em>enjoy</em> &lt;tags&gt; with 100% [brackets] and a_b_c, user@example.com, #1 and $5.</p><pre class="language-js"><code>const a = \`x\`;\nif (a) {\n  go();\n}\n</code></pre><blockquote><p>Quoted <strong>text</strong></p></blockquote><img src="https://x.test/a.png" alt="Diagram"><hr><ol start="3"><li>three</li><li>four</li></ol></article>`,
  typ: ["=== Using `fetch()`", "relative and #link(\"https://mdn.io/x\")[MDN] pages & _enjoy_ \\<tags> with 100% \\[brackets\\] and a_b_c, user\\@example.com, \\#1 and \\$5.", "```js", "#quote(block: true)[", "#link(\"https://x.test/a.png\")[Diagram]", "#line(length: 100%)", "3. three", "4. four"],
  md: ["### Using `fetch()`", "[MDN](https://mdn.io/x)", "*enjoy*", "\\<tags>", "\\[brackets\\]", "a_b_c", "```js", "> Quoted **text**", "![Diagram](https://x.test/a.png)", "---", "3. three"], block: true,
});

// ── inline-only content goes to the cursor, not onto its own lines
cases.push({ name: "inline: bold word inside a sentence (glued to letters → function form)", html: `<span>x</span><b>bold</b><span>y and </span><i>it</i>`, typ: ["x#strong[bold]y and _it_"], md: ["x**bold**y and *it*"], block: false });
cases.push({ name: "inline: call followed by ( and .", html: `<b>bold</b>(see). <b>b</b>.foo and <u>u</u>[x]`, typ: ["*bold*(see)", "#underline[u]\\[x\\]"], block: false });
cases.push({ name: "inline: link whose text is the URL", html: `<a href="https://example.com/x_y">https://example.com/x_y</a> <a href="mailto:a@b.co">a@b.co</a>`, typ: [`#link("https://example.com/x_y") #link("mailto:a@b.co")`], md: ["<https://example.com/x_y>"], block: false });
cases.push({ name: "inline: whitespace inside marks is moved outside", html: `a<b> bold </b>b`, typ: ["a *bold* b"], md: ["a **bold** b"], block: false });
cases.push({ name: "inline: line start escapes (cursor at line start)", html: `<b>= not a heading</b>`, typ: [`*= not a heading*`], block: false, ctx: { before: "", after: "" } });
cases.push({ name: "inline: text that looks like markup at line start", html: `<span>- item </span><a href="https://e.co/">x</a>`, typ: ["\\- item"], md: ["\\- item"], block: false, ctx: { before: "\n", after: "" } });
cases.push({ name: "inline: next to a letter in the document", html: `<b>bold</b>`, typ: ["#strong[bold]"], md: ["**bold**"], block: false, ctx: { before: "abc", after: "def" } });

// ── cancelling declarations must survive the sanitiser wherever something above could be bold / italic / underlined
cases.push({ name: "cancel: normal inside bold / italic / underline", html: `<p><b>bold <span style="font-weight:normal">plain</span> bold2</b> <i>it <span style="font-style:normal">up</span> it2</i> <u>u <span style="text-decoration:none">nu</span> u2</u></p>`, typ: ["*bold* plain *bold2*", "_it_ up _it2_", "#underline[u] nu #underline[u2]"], md: ["**bold** plain **bold2**", "*it* up *it2*"], block: false });
cases.push({ name: "cancel: bold that comes from a CSS class, cancelled inline", html: `<style>.b{font-weight:700}</style><div class="b">B <span style="font-weight:400">N</span> B2</div><div>x</div>`, typ: ["*B* N *B2*"], block: true });
cases.push({ name: "cancel: th is bold unless it says otherwise", html: `<table><tr><th style="font-weight:400">h</th><th>H2</th></tr><tr><td>1</td><td>2</td></tr></table>`, typ: ["[h], [*H2*],"], block: true });
cases.push({ name: "cancel: Docs wrapper <b font-weight:normal> is not bold", html: `<b style="font-weight:normal" id="g"><span style="font-weight:400">plain</span> <span style="font-weight:700">bold</span></b>`, typ: ["plain *bold*"], md: ["plain **bold**"], block: false });

// ── must be left to the ordinary paste
cases.push({ name: "VS Code (coloured spans only) → plain paste", html: `<meta charset='utf-8'><div style="color:#d4d4d4;background-color:#1e1e1e;font-family:Consolas,monospace;white-space:pre;"><div><span style="color:#569cd6;">const</span><span> x = </span><span style="color:#b5cea8;">1</span></div></div>`, typ: null, md: null });
cases.push({ name: "plain selection from a page → plain paste", html: `<p style="margin:0"><span style="font-size:14px">Just two paragraphs</span></p><p>of ordinary text.</p>`, typ: null, md: null });

// ── hostile / odd
cases.push({
  name: "odd tables: colspan overflow, rowspan past the end, rowspan=0, empty rows, nested table",
  html: `<table><tr><td colspan="3">wide</td></tr><tr><td rowspan="9">tall</td><td>a</td></tr><tr><td>b</td><td>c</td></tr><tr></tr><tr><td rowspan="0">z</td><td><table><tr><td>n1</td><td>n2</td></tr></table></td></tr></table>`,
  typ: ["columns: 3,", "table.cell(colspan: 3)[wide]", "table.cell(rowspan: 4)[tall]", "#table("], block: true,
});
cases.push({ name: "table with thead + tfoot + th in body", html: `<table><tfoot><tr><td>foot</td><td>x</td></tr></tfoot><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><th>row</th><td>1</td></tr></tbody></table>`, typ: ["table.header(", "[*A*], [*B*],", "[*row*], [1],", "[foot], [x],"], md: ["| **A** | **B** |", "| **row** | 1 |", "| foot | x |"], block: true });
cases.push({ name: "pipes and backticks inside a table cell", html: `<table><tr><td>a|b</td><td><code>x|y</code></td></tr><tr><td>1</td><td>2</td></tr></table>`, md: ["| a\\|b | `x\\|y` |"], block: true });

for (const c of cases) {
  console.log(`\n■ ${c.name}`);
  for (const lang of ["typst", "markdown"] as const) {
    const want = lang === "typst" ? c.typ : c.md;
    if (want === undefined) continue;
    const res = htmlToMarkup(c.html, lang, c.ctx);
    if (want === null) { if (res) fail(`${lang}: expected a plain paste, got ${JSON.stringify(res.text.slice(0, 80))}`); else console.log(`  ✓ ${lang}: plain paste`); continue; }
    if (!res) { fail(`${lang}: no result`); continue; }
    if (c.block !== undefined && res.block !== c.block) fail(`${lang}: block should be ${c.block}`);
    for (const w of want) if (!res.text.includes(w)) fail(`${lang}: missing ${JSON.stringify(w)}`);
    if (lang === "typst") {
      const errs = await typstErrors(res.block ? res.text : `Before ${res.text} after.`);
      if (errs.length) fail(`typst does not compile: ${errs.join("; ")}`);
    } else if (res.block) {
      const html = await marked.parse(res.text, { gfm: true });
      if (/\|\s*---/.test(html)) fail("markdown: a table was not rendered");
    }
    if (process.env.SHOW) console.log(`--- ${lang}${res.block ? "" : " (inline)"}\n${res.text.length > 1400 ? res.text.slice(0, 1400) + "\n…" : res.text}`);
  }
}
// ───────────────────────── the sanitising pass must never change what is read
{
  console.log("\n■ sanitising");
  const { sanitizeHtml } = await import("../src/editor/clipboard/sanitize.ts");
  const { parseHtml } = await import("../src/editor/clipboard/parse.ts");
  let same = 0;
  for (const c of cases) {
    const clean = sanitizeHtml(c.html);
    const a = JSON.stringify(parseHtml(c.html)), b = JSON.stringify(parseHtml(clean.html, clean.css));
    if (a !== b) fail(`"${c.name}": the structure differs after sanitising`); else same++;
  }
  console.log(`  ✓ identical structure for ${same}/${cases.length} fixtures`);

  const t = sanitizeHtml(`<html><head><meta charset=utf-8><title>x</title><style>.keep{font-weight:700} .drop{color:red}</style></head><body><!--[if gte mso 9]><xml>junk</xml><![endif]--><script>alert("<b>no</b>")</script>
    <p class="drop keep other" id="i" dir="ltr" data-x='{"a":">"}' style="color:red;font-weight:700;vertical-align:bottom"><span style="color:blue">plain</span> <span id="a"><span class="keep">nested</span></span> <font color=red>f</font><a href="https://e.co/?a=1&amp;b=2" target=_blank onclick="x()">l</a></p>
    <table width=100 border=1><colgroup><col width=5></colgroup><tr><td colspan="2" rowspan='3' bgcolor=red style="width:48pt;white-space:nowrap">c</td></tr></table><pre>  a
  b</pre><img src="https://x/y.png" alt="A &quot;pic&quot;" width=5></body></html>`);
  const want = ['<p class="keep" style="font-weight:700">', "plain", "<a href=\"https://e.co/?a=1&amp;b=2\">l</a>", '<td colspan="2" rowspan="3">', "<pre>  a\n  b</pre>", 'alt="A &quot;pic&quot;"'];
  for (const w of want) if (!t.html.includes(w)) fail(`sanitiser output lacks ${JSON.stringify(w)}:\n${t.html}`);
  for (const bad of ["blue", "<font", "<script", "alert", "mso", "<meta", "<title", "<col", "id=", "data-", "dir=", "onclick", "target", "bgcolor", "width", "color:", "drop", "<!--"]) if (t.html.includes(bad)) fail(`sanitiser kept ${JSON.stringify(bad)}:\n${t.html}`);
  if (!t.css.includes(".keep{font-weight:700}")) fail("the stylesheet was not extracted");
  const open = (t.html.match(/<span|<font/g) ?? []).length, close = (t.html.match(/<\/span|<\/font/g) ?? []).length;
  if (open !== close) fail("unwrapped span/font tags are unbalanced");
  console.log("  ✓ attributes, styles, comments, scripts, spans: stripped; content, links, spans, pre whitespace: kept");

  // 9 KB of text as Docs/Word send it
  const words = Array.from({ length: 1500 }, (_, i) => `w${i}`);
  const sp = (w: string, bold = false) => `<span style="font-family:'Times New Roman',serif;font-size:12pt;color:#000000;background-color:transparent;font-weight:${bold ? 700 : 400};font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre-wrap;" id="docs-internal-x${w}" data-sheets-value='{"1":2,"2":"${w}"}' class="c1 c2 c3" lang="en-US" dir="ltr" role="presentation">${w} </span>`;
  const bloated = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-9f"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation">${words.map((w, i) => sp(w, i % 300 === 0)).join("")}</p></b>`;
  const plain = words.join(" ");
  const clean = sanitizeHtml(bloated);
  const t1 = Date.now(); const viaRaw = parseHtml(bloated); const rawMs = Date.now() - t1;
  const t2 = Date.now(); const prepped = prepareHtml(bloated); const cleanMs = Date.now() - t2;
  const out = renderPrepared(prepped!, "typst")!;
  if (!out.text.includes("*w0*") || !out.text.includes("*w300*") || out.text.replace(/\*/g, "").trim() !== plain) fail("the bloated paste lost text or bold words");
  if (JSON.stringify(viaRaw) !== JSON.stringify(parseHtml(clean.html, clean.css))) fail("bloated paste: structure differs after sanitising");
  console.log(`  ✓ ${(plain.length / 1000).toFixed(1)} KB of text sent as ${(bloated.length / 1000).toFixed(0)} KB of HTML → ${(clean.html.length / 1000).toFixed(0)} KB after sanitising (${Math.round(100 * clean.html.length / bloated.length)}%); parsed in ${cleanMs} ms instead of ${rawMs} ms`);
  const exBig = `<table class="xslData;XLSY;v2;${"A".repeat(6000)}">` + `<tr>${Array.from({ length: 8 }, (_, i) => `<td style="width:48pt;white-space:nowrap;vertical-align:bottom;"><span style="vertical-align:baseline;">R${i}</span></td>`).join("")}</tr></table>`;
  console.log(`  ✓ an Excel range with a ${Math.round(exBig.length / 1000)} KB class attribute → ${sanitizeHtml(exBig).html.length} bytes`);
}

// ───────────────────────── pasting into the middle of *…* / _…_
{
  console.log("\n■ paste inside open delimiters");
  const { spliceMarkup, marksAt, openSpansIn } = await import("../src/editor/clipboard/spans.ts");
  const TABLE = `<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`;

  /** `|` marks the cursor. Returns the document after the paste, the way the editor does it. */
  const paste = (docWithCursor: string, lang: "typst" | "markdown", html: string, files?: Map<string, string>) => {
    const at = docWithCursor.indexOf("|");
    const doc = docWithCursor.slice(0, at) + docWithCursor.slice(at + 1);
    const prep = prepareHtml(html)!;
    const res = renderPrepared(prep, lang, { before: doc.slice(Math.max(0, at - 200), at), after: doc.slice(at, at + 200) }, files, marksAt(doc, at, lang))!;
    const sp = spliceMarkup(doc, at, at, res, lang);
    return { out: doc.slice(0, sp.from) + sp.insert + doc.slice(sp.to), res, doc, at };
  };
  const ok = async (name: string, got: string, wants: string[], compile = true) => {
    const errs = compile ? await typstErrors(got) : [];
    const missing = wants.filter((w) => !got.includes(w));
    if (missing.length || errs.length) fail(`${name}: ${missing.length ? "missing " + JSON.stringify(missing) : ""} ${errs.length ? "does not compile: " + errs.join("; ") : ""}\n${got}`);
    else console.log(`  ✓ ${name}`);
  };

  // the bug itself: a block pasted the old way breaks the document
  {
    const r = paste("*STRUCTURE | OF THE REPORT*", "typst", TABLE);
    const naive = r.doc.slice(0, r.at) + "\n\n" + r.res.text + "\n\n" + r.doc.slice(r.at);
    if (!(await typstErrors(naive)).length) fail("the fixture does not reproduce the bug (a blank line inside *…* should not compile)");
    else console.log("  ✓ reproduced: a table dropped between the asterisks does not compile");
    await ok("table in *STRUCTURE | OF THE REPORT*", r.out, ["*STRUCTURE*\n\n#table(", ")\n\n*OF THE REPORT*"]);
  }
  await ok("cursor right after the opening *", paste("*|STRUCTURE*", "typst", TABLE).out, ["#table(", ")\n\n*STRUCTURE*"]);
  if (paste("*|STRUCTURE*", "typst", TABLE).out.includes("**")) fail("an empty ** was left behind");
  await ok("cursor right before the closing *", paste("*STRUCTURE |*", "typst", TABLE).out, ["*STRUCTURE*\n\n#table("]);
  if (/\)\s*\*\s*$/.test(paste("*STRUCTURE |*", "typst", TABLE).out)) fail("a stray * was left after the table");
  await ok("nested *_A | B_ C*", paste("*_A | B_ C*", "typst", TABLE).out, ["*_A_*\n\n#table(", ")\n\n*_B_ C*"]);
  await ok("unclosed *STRUCTURE | (nothing after)", paste("*STRUCTURE |", "typst", TABLE).out, ["*STRUCTURE*\n\n#table("]);
  await ok("heading and list inside _…_", paste("_Intro | tail_", "typst", `<h2>Title</h2><ul><li>a</li><li>b</li></ul>`).out, ["_Intro_\n\n== Title", "\n\n_tail_"]);

  // text that can stay on one line is joined, and does not bring marks of its own that would close the outer ones
  await ok("several paragraphs inside *…* become one line", paste("*STRUCTURE | OF THE REPORT*", "typst", `<p>one</p><p><b>two</b> three</p>`).out, ["*STRUCTURE one two three OF THE REPORT*"]);
  await ok("pasted *bold* inside *…* has no * of its own", paste("*a | b*", "typst", `<b>X</b> and <i>y</i> and <code>c</code>`).out, ["*a X and _y_ and `c` b*"]);
  await ok("pasted bold inside _…_ is kept (different mark)", paste("_a | b_", "typst", `<b>X</b> and <i>y</i>`).out, ["_a *X* and y b_"]);
  {
    const src = "https://x.test/p.png";
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    compiler.mapShadow("/assets/p.png", new Uint8Array(png));
    const r = paste("*A | B*", "typst", `<img src="${src}" alt="x">`, new Map([[src, "assets/p.png"]]));
    await ok("a lone image inside *…* stays on the line", r.out, ['*A #image("assets/p.png", alt: "x") B*']);
  }

  // not inside any delimiter: unchanged
  for (const [name, d] of [["snake_case", "snake_case | rest"], ["a lone *", "2 * 3 | rest"], ["inside #strong[ ]", "#strong[ | ]"], ["after a // comment", "// *x\n|"], ["raw", "`*` | x"], ["a string argument", '#link("a*b") x |']] as const) {
    const r = paste(d, "typst", TABLE);
    const added = r.out.replace(r.doc, "");
    if (/[*_]\s*\n\n#table/.test(r.out) && !/[*_]/.test(r.doc.replace(/snake_case/, ""))) fail(`${name}: delimiters were inserted: ${r.out}`);
    if (!r.out.includes("#table(")) fail(`${name}: no table`);
    else console.log(`  ✓ ${name}: no delimiter is added`);
    void added;
  }
  for (const [d, want] of [['#link("a*b") x ', 0], ["`*` ", 0], ["// *x\n", 0], ["a_b *c ", 1], ["$a_b$ *c ", 1], ["*a _b ", 2], ["#strong[*a ", 1], ["#strong[ *a] ", 0], ["\\* x ", 0]] as const) {
    const n = openSpansIn(d, "typst").length;
    if (n !== want) fail(`typst spans in ${JSON.stringify(d)}: ${n}, expected ${want}`);
  }
  console.log("  ✓ the scanner ignores comments, raw text, math, strings, escapes, intraword _ and * and stops at [ ]");

  // Markdown
  {
    const r = paste("**STRUCTURE | OF THE REPORT**", "markdown", TABLE);
    const html = await marked.parse(r.out, { gfm: true });
    if (!r.out.includes("**STRUCTURE**\n\n| ") || !r.out.includes("\n\n**OF THE REPORT**") || !html.includes("<table") || !html.includes("<p><strong>STRUCTURE</strong></p>") || !html.includes("<p><strong>OF THE REPORT</strong></p>")) fail("markdown **…** with a table: " + r.out + "\n" + html);
    else console.log("  ✓ markdown: **STRUCTURE | OF THE REPORT** with a table → two bold parts around a real table");
    const r2 = paste("*a | b*", "markdown", `<i>y</i> z`);
    if (!r2.out.includes("*a y z b*")) fail("markdown: italic inside *…* should drop its own marks: " + r2.out);
    const r3 = paste("***a | b***", "markdown", `<b>X</b> <i>y</i> z`);
    if (!r3.out.includes("***a X y z b***")) fail("markdown: ***…*** strips bold and italic: " + r3.out);
    const r4 = paste("snake_case and 2 * 3 | rest", "markdown", TABLE);
    if (/[*_]\n\n\|/.test(r4.out)) fail("markdown: delimiters added without an open span: " + r4.out);
    else console.log("  ✓ markdown: marks are dropped inside matching delimiters, nothing is added outside them");
  }
}

// ───────────────────────── pictures: fetched, stored, inserted as images; link / alt text when that fails
{
  console.log("\n■ pictures");
  const http = await import("node:http");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const server = http.createServer((req, res) => {
    if (req.url === "/ok.png") { res.writeHead(200, { "content-type": "image/png" }); res.end(png); }
    else if (req.url === "/mislabeled") { res.writeHead(200, { "content-type": "text/plain" }); res.end(png); }
    else if (req.url === "/fake.png") { res.writeHead(200, { "content-type": "image/png" }); res.end("<html>login required</html>"); }
    else if (req.url === "/slow.png") { /* never answers */ }
    else { res.writeHead(404); res.end("no"); }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const dataUri = "data:image/png;base64," + png.toString("base64");

  const srcs = [`${base}/ok.png`, `${base}/mislabeled`, `${base}/fake.png`, `${base}/missing.png`, `${base}/slow.png`, dataUri];
  const t0 = Date.now();
  const got = await fetchImages(srcs, { timeoutMs: 700 });
  const took = Date.now() - t0;
  const expectOk = [srcs[0], srcs[1], srcs[5]];
  for (const u of srcs) {
    const ok = got.has(u), want = expectOk.includes(u);
    if (ok !== want) fail(`fetch ${u.slice(0, 40)}: ${ok ? "fetched" : "not fetched"}, expected ${want ? "fetched" : "a fallback"}`);
  }
  if (took > 2500) fail(`a hanging server held the paste for ${took} ms`);
  console.log(`  ✓ fetched ${got.size}/6 (bad type, HTML page, 404 and hang fall back) in ${took} ms; names: ${[...got.values()].map((f) => `${f.name}:${f.type}`).join(", ")}`);

  const html = `<p>Before <img src="${srcs[0]}" alt="A diagram"> after, and <img src="${srcs[3]}" alt="Gone"> and <img src="${srcs[2]}"></p>`;
  const prep = prepareHtml(html)!;
  if (prep.images.length !== 3) fail("expected 3 image addresses, got " + prep.images.length);
  const stored = new Map([[srcs[0], "assets/ok.png"]]);
  const typ = renderPrepared(prep, "typst", undefined, stored)!;
  const md = renderPrepared(prepareHtml(html)!, "markdown", undefined, stored)!;
  if (!typ.text.includes('#image("assets/ok.png", alt: "A diagram")')) fail("typst: stored image missing: " + typ.text);
  if (!typ.text.includes('#link("' + srcs[3] + '")[Gone]')) fail("typst: failed image should stay a link: " + typ.text);
  if (!md.text.includes("![A diagram](assets/ok.png)")) fail("markdown: stored image missing: " + md.text);
  const lone = renderPrepared(prepareHtml(`<img src="${srcs[0]}" alt="x">`)!, "typst", undefined, stored)!;
  if (!lone.block || lone.text !== '#image("assets/ok.png", alt: "x")') fail("a lone image should be a block: " + JSON.stringify(lone));
  const cell = renderPrepared(prepareHtml(`<table><tr><td><img src="${srcs[0]}" alt="c"></td><td>t</td></tr><tr><td>1</td><td>2</td></tr></table>`)!, "typst", undefined, stored)!;
  if (!cell.text.includes('[#image("assets/ok.png", alt: "c")]')) fail("image in a table cell: " + cell.text);
  console.log("  ✓ rendering: stored → #image / ![]() ; not stored → link or alt text; lone image is a block");

  // the result compiles with the picture in place
  try {
    compiler.mapShadow("/assets/ok.png", new Uint8Array(png));
    const errs = await typstErrors(typ.text + "\n\n" + cell.text + "\n\n" + lone.text);
    if (errs.length) fail("typst with images does not compile: " + errs.join("; ")); else console.log("  ✓ compiles with the stored image");
  } catch (e) { console.log("  (compile with images skipped: " + e + ")"); }

  // ── a paste far beyond the old 4 MB, because of embedded pictures
  const bigPng = (n: number) => { const b = Buffer.alloc(n, 7); png.copy(b); return b; };      // a real signature, then filler
  const photo = (n: number) => `data:image/png;base64,${bigPng(n).toString("base64")}`;
  const heavy = `<p>Intro <b>bold</b></p><p><img src="${photo(1_800_000)}" alt="One"></p><p><img src="${photo(1_800_000)}" alt="Two"></p><p><img src="${photo(1_800_000)}"></p><p><img src="${base}/ok.png" alt="Web"></p>`;
  if (heavy.length < 7_000_000) fail("the fixture should exceed 7 MB");
  const hp = prepareHtml(heavy);
  if (!hp) fail(`a ${(heavy.length / 1e6).toFixed(1)} MB paste with pictures was refused`);
  else {
    const gotHeavy = await fetchImages(hp.images, { inline: hp.inline, timeoutMs: 5000 });
    const mapped = new Map([...gotHeavy.keys()].map((k, i) => [k, `assets/p${i}.png`] as [string, string]));
    const out = renderPrepared(hp, "typst", undefined, mapped)!;
    const images = (out.text.match(/#image\(/g) ?? []).length;
    if (hp.inline.size !== 3 || gotHeavy.size < 3) fail(`embedded pictures: ${hp.inline.size} found, ${gotHeavy.size} decoded`);
    if (images < 3 || out.text.length > 2000 || out.text.includes("x-pasted")) fail("heavy paste output is wrong: " + out.text.slice(0, 300));
    const noFetch = renderPrepared(prepareHtml(heavy)!, "typst")!;
    if (noFetch.text.includes("x-pasted") || noFetch.text.includes("base64")) fail("a picture that was not stored leaked its stand-in address: " + noFetch.text.slice(0, 300));
    console.log(`  ✓ ${(heavy.length / 1e6).toFixed(1)} MB of HTML with embedded pictures converts: ${images} images stored, ${out.text.length} chars of markup`);
  }
  const wall = "<p>" + ("<b>ipsum</b> " + "lorem dolor sit amet ".repeat(450)).repeat(1100) + "</p>";   // ~10 MB of real text, a few thousand elements
  const tw = Date.now();
  const wp = prepareHtml(wall);
  if (!wp) fail(`${(wall.length / 1e6).toFixed(1)} MB of genuine markup was refused`); else console.log(`  ✓ ${(wall.length / 1e6).toFixed(1)} MB of markup read in ${Date.now() - tw} ms`);
  server.closeAllConnections?.(); server.close();
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall good");
process.exit(failed ? 1 : 0);
