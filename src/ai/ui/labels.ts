import type { useI18n } from "../../i18n";
import { parseVPath } from "../history";
import type { StepView } from "../store";

type T = ReturnType<typeof useI18n>["t"];
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The file a tool step is about, if it is one that reads or changes a file. */
export const stepPath = (s: StepView): string => {
  if (s.name !== "read_file" && s.name !== "edit_file" && s.name !== "write_file" && s.name !== "fill_section" && s.name !== "show_file") return "";
  const v = parseVPath(str((s.input as Record<string, unknown> | undefined)?.path));
  return "kind" in v && v.kind === "main" ? v.path : ""; // snapshots and the history map are not files of the project
};

/** One line for a tool call: what the agent did. */
export function toolLabel(t: T, s: StepView): string {
  const a = (s.input ?? {}) as Record<string, unknown>;
  switch (s.name) {
    case "list_files": return t("ai.tool.list_files");
    case "read_file": return t("ai.tool.read_file", { path: str(a.path) });
    case "edit_file": return t("ai.tool.edit_file", { path: str(a.path) });
    case "write_file": return t("ai.tool.write_file", { path: str(a.path) });
    case "fill_section": return t("ai.tool.fill_section", { section: str(a.section), path: str(a.path) });
    case "show_file": return t("ai.tool.show_file", { path: str(a.path) });
    case "show_widget": return t("ai.tool.show_widget", { title: str(a.title) });
    case "remember": return t("ai.tool.remember", { note: str(a.note).slice(0, 160) });
    case "forget": return t("ai.tool.forget", { note: str(a.text).slice(0, 100) });
    case "create_plan": return t("ai.tool.create_plan");
    case "apply_template": return t("ai.tool.apply_template", { name: str(a.name) });
    case "run_plan": return t("ai.tool.run_plan");
    case "revise_plan": return t("ai.tool.revise_plan");
    case "complete_step": return t("ai.tool.complete_step", { report: str(a.report).slice(0, 160) });
    case "search": return t("ai.tool.search", { query: str(a.query) });
    case "compile": return t("ai.tool.compile");
    case "search_packages": return t("ai.tool.search_packages", { query: str(a.query) });
    case "read_package_readme": return t("ai.tool.read_package_readme", { name: str(a.name) });
    case "list_package_files": return t("ai.tool.list_package_files", { name: str(a.name) });
    case "read_package_file": return t("ai.tool.read_package_file", { name: str(a.name), path: str(a.path) });
    case "read_skill": return t("ai.tool.read_skill", { name: str(a.name) });
    case "finish_task": return t("ai.tool.finish_task");
    case "list_fonts": return t("ai.tool.list_fonts");
    case "create_dir": return t("ai.tool.create_dir", { path: str(a.path) });
    case "delete_path": return t("ai.tool.delete_path", { path: str(a.path) });
    case "move_path": return t("ai.tool.move_path", { from: str(a.from), to: str(a.to) });
    case "copy_path": return t("ai.tool.copy_path", { from: str(a.from), to: str(a.to) });
    case "view_file": return t("ai.tool.view_file", { path: str(a.path) });
    case "diff_files": return t("ai.tool.diff_files", { a: str(a.a), b: str(a.b) });
    default: return s.name ?? "";
  }
}
