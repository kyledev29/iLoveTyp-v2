/** Tests for the markup the Insert menu produces (images, tables, links, toolbar settings).   Run: npm run test:insert */
import { codeBlockMarkup, escTypst, imageMarkup, linkMarkup, mdDest, normalizeUrl, ruleMarkup, tableMarkup } from "../src/editor/insert.ts";
import { searchSymbols, SYMBOL_GROUPS } from "../src/editor/symbols.ts";
import { ALL_TOOLS, DEFAULT_HIDDEN_TOOLS, hiddenToolSet } from "../src/editor/toolbarConfig.ts";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { failed++; console.log(`  ✗ ${name}\n      got  ${a}\n      want ${b}`); } else console.log("  ✓ " + name);
};

// images
eq("typst image", imageMarkup("typst", "assets/a.png"), '#image("assets/a.png")');
eq("typst image width", imageMarkup("typst", "a.png", { width: "50%" }), '#image("a.png", width: 50%)');
eq("typst figure", imageMarkup("typst", "a.png", { caption: "A cat [1]", width: "75%" }), '#figure(image("a.png", width: 75%), caption: [A cat \\[1\\]])');
eq("typst quotes in path", imageMarkup("typst", 'we"ird.png'), '#image("we\\"ird.png")');
eq("markdown image", imageMarkup("markdown", "assets/a.png", { caption: "cat" }), "![cat](assets/a.png)");
eq("markdown spaces in path", imageMarkup("markdown", "my pics/a b.png"), "![](<my pics/a b.png>)");
eq("markdown width uses html", imageMarkup("markdown", "a.png", { width: "50%", caption: 'say "hi"' }), '<img src="a.png" alt="say &quot;hi&quot;" width="50%">');

// tables
eq("typst table with header", tableMarkup("typst", 3, 2, true), "#table(\n  columns: 2,\n  table.header([Header 1], [Header 2]),\n  [], [],\n  [], [],\n)");
eq("typst table without header", tableMarkup("typst", 2, 2, false), "#table(\n  columns: 2,\n  [], [],\n  [], [],\n)");
eq("typst header-only table", tableMarkup("typst", 1, 1, true), "#table(\n  columns: 1,\n  table.header([Header 1]),\n)");
eq("markdown table with header", tableMarkup("markdown", 3, 2, true), "| Header 1 | Header 2 |\n| --- | --- |\n|   |   |\n|   |   |");
eq("markdown table without header", tableMarkup("markdown", 2, 2, false), "|   |   |\n| --- | --- |\n|   |   |\n|   |   |");
eq("table size is clamped", tableMarkup("markdown", 999, 99, true).split("\n")[0].split("|").length - 2, 26);

// links
eq("bare domain", normalizeUrl("example.com/x"), "https://example.com/x");
eq("scheme kept", normalizeUrl("http://a.b"), "http://a.b");
eq("mail address", normalizeUrl("me@example.com"), "mailto:me@example.com");
eq("anchor and relative kept", [normalizeUrl("#top"), normalizeUrl("../a.typ")], ["#top", "../a.typ"]);
eq("typst link", linkMarkup("typst", "https://a.b", "A #site"), '#link("https://a.b")[A \\#site]');
eq("typst link without text", linkMarkup("typst", "https://a.b", " "), '#link("https://a.b")[https://a.b]');
eq("markdown link", linkMarkup("markdown", "https://a.b/(x)", "see [it]"), "[see \\[it\\]](<https://a.b/(x)>)");
eq("md destination plain", mdDest("a/b.png"), "a/b.png");
eq("typst escaping", escTypst("a*b_c$"), "a\\*b\\_c\\$");

// misc
eq("rule", [ruleMarkup("typst"), ruleMarkup("markdown")], ["#line(length: 100%)", "---"]);
eq("code block", codeBlockMarkup("x"), "```\nx\n```");

// symbols
eq("search by name", searchSymbols("alpha").map((s) => s.c), ["α"]);
eq("search by character", searchSymbols("→").map((s) => s.c), ["→"]);
eq("empty search", searchSymbols("  "), []);
eq("no duplicated symbol in one result", new Set(searchSymbols("a").map((s) => s.c)).size, searchSymbols("a").length);
eq("every group has symbols", SYMBOL_GROUPS.every((g) => g.symbols.length > 0), true);

// toolbar settings
const ids = ALL_TOOLS.map((t) => t.id);
eq("tool ids are unique", new Set(ids).size, ids.length);
eq("defaults only hide known tools", DEFAULT_HIDDEN_TOOLS.every((id) => ids.includes(id)), true);
eq("unknown ids from other versions are ignored", [...hiddenToolSet(["bold", "nope"])], ["bold"]);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
