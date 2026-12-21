import type { useI18n } from "../../i18n";
import type { StepView } from "../store";

type T = ReturnType<typeof useI18n>["t"];
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** The file a tool step is about, if it is one that reads or changes a file. */
export const stepPath = (s: StepView): string => (s.name === "read_file" || s.name === "edit_file" || s.name === "write_file" ? str((s.input as Record<string, unknown> | undefined)?.path) : "");

/** One line for a tool call: what the agent did. */
export function toolLabel(t: T, s: StepView): string {
  const a = (s.input ?? {}) as Record<string, unknown>;
  switch (s.name) {
    case "list_files": return t("ai.tool.list_files");
    case "read_file": return t("ai.tool.read_file", { path: str(a.path) });
    case "edit_file": return t("ai.tool.edit_file", { path: str(a.path) });
    case "write_file": return t("ai.tool.write_file", { path: str(a.path) });
    case "search": return t("ai.tool.search", { query: str(a.query) });
    case "compile": return t("ai.tool.compile");
    case "search_packages": return t("ai.tool.search_packages", { query: str(a.query) });
    case "read_package_readme": return t("ai.tool.read_package_readme", { name: str(a.name) });
    case "read_skill": return t("ai.tool.read_skill", { name: str(a.name) });
    case "finish_task": return t("ai.tool.finish_task");
    default: return s.name ?? "";
  }
}
