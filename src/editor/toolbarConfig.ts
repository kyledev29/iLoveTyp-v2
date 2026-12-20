import { AtSign, Bold, Code, Heading, Image as ImageIcon, Italic, Link as LinkIcon, List, ListOrdered, MessageSquare, Minus, Quote, Sigma, Strikethrough, Table as TableIcon, Underline, Omega, type LucideIcon } from "lucide-react";

/** Every button the main toolbar can show. The order here is the order on the toolbar. */
export type ToolId =
  | "bold" | "italic" | "underline" | "strike"
  | "heading" | "bullets" | "numbers" | "quote"
  | "math" | "code" | "reference"
  | "image" | "table" | "link" | "comment" | "symbols" | "rule";

export type ToolGroupId = "text" | "blocks" | "code" | "insert";

export interface ToolInfo { id: ToolId; icon: LucideIcon; /** Exists only in Typst (hidden while a Markdown file is open). */ typstOnly?: boolean }

/** Buttons are shown in groups; a thin separator sits between two groups that both have something to show. */
export const TOOL_GROUPS: { id: ToolGroupId; tools: ToolInfo[] }[] = [
  { id: "text", tools: [
    { id: "bold", icon: Bold }, { id: "italic", icon: Italic }, { id: "underline", icon: Underline }, { id: "strike", icon: Strikethrough },
  ] },
  { id: "blocks", tools: [
    { id: "heading", icon: Heading }, { id: "bullets", icon: List }, { id: "numbers", icon: ListOrdered }, { id: "quote", icon: Quote },
  ] },
  { id: "code", tools: [
    { id: "math", icon: Sigma, typstOnly: true }, { id: "code", icon: Code }, { id: "reference", icon: AtSign, typstOnly: true },
  ] },
  { id: "insert", tools: [
    { id: "image", icon: ImageIcon }, { id: "table", icon: TableIcon }, { id: "link", icon: LinkIcon },
    { id: "comment", icon: MessageSquare }, { id: "symbols", icon: Omega }, { id: "rule", icon: Minus },
  ] },
];

export const ALL_TOOLS: ToolInfo[] = TOOL_GROUPS.flatMap((g) => g.tools);
const KNOWN = new Set<string>(ALL_TOOLS.map((t) => t.id));

/** Hidden out of the box: the original buttons stay, the new everyday ones (image, table, link …) show up, the rarer ones wait in Settings. */
export const DEFAULT_HIDDEN_TOOLS: ToolId[] = ["strike", "quote", "rule"];

/** Settings may hold ids from another version of the app; only known ones count. */
export const hiddenToolSet = (hidden: readonly string[]): Set<string> => new Set(hidden.filter((id) => KNOWN.has(id)));
