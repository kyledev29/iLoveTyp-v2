/**
 * The approval gate of Generate's Plan mode. It is code, not a prompt rule: while the plan is not approved,
 * no tool can change anything except the plan file.
 */
import type { ToolSet } from "ai";

const WRITES_ONE_FILE = new Set(["write_file", "edit_file", "fill_section"]);
const WRITES = new Set([...WRITES_ONE_FILE, "create_dir", "delete_path", "move_path", "copy_path", "apply_template"]);

export function gateTools(tools: ToolSet, planFile: string, closed: () => boolean): ToolSet {
  return Object.fromEntries(Object.entries(tools).map(([name, t]) => {
    const run = t.execute;
    if (!WRITES.has(name) || !run) return [name, t];
    const execute: typeof run = (input, options) => {
      const path = String((input as { path?: unknown }).path ?? "").trim().replace(/^(\.?\/|workspace\/)+/, "");
      if (closed() && !(WRITES_ONE_FILE.has(name) && path === planFile)) return `Error: the plan is waiting for the user's approval. Until then only ${planFile} can be written. When the user approves, call run_plan.`;
      return run(input, options);
    };
    return [name, { ...t, execute }];
  }));
}
