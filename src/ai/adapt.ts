import type { Diagnostic, MissingPackageInfo } from "../compiler/protocol";
import type { MissingPkg, Problem } from "./types";

/** Compiler diagnostics as the agent sees them. Problems inside packages are left out: the user cannot edit them. */
export const toProblems = (diags: Diagnostic[]): Problem[] =>
  diags.filter((d) => !d.package).map((d) => ({
    severity: d.severity === "warning" ? "warning" : "error",
    path: d.path.replace(/^\//, ""), line: d.from.line + 1, col: d.from.col + 1, message: d.message,
  }));

export const toMissing = (m: MissingPackageInfo[]): MissingPkg[] => m.map((x) => ({ spec: x.spec, reason: x.reason }));

const NAMES: Record<string, string> = { en: "English", vi: "Vietnamese", fr: "French", de: "German", es: "Spanish", pt: "Portuguese", ja: "Japanese", ko: "Korean", zh: "Chinese" };
/** The language the model should answer in, from the interface language. */
export const languageName = (locale: string) => NAMES[locale.split("-")[0].toLowerCase()] ?? "the language the user writes in";
