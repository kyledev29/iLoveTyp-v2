/**
 * HTML files of a project are untrusted (written by a model, or imported). They run in an iframe with `allow-scripts` only:
 * an opaque origin, so no access to the app, its storage or the API keys. They do have the internet, so a page can send
 * anywhere what is typed into it. Its messages are checked here; `send` and `form` start a run of the AI, so the parent
 * takes them only right after a real click or key press in that frame (a script alone cannot spend the user's money).
 */
export const SANDBOX = "allow-scripts";
export const FORM_MESSAGE = "ilovetyp:form";
export const SEND_MESSAGE = "ilovetyp:send", OPEN_MESSAGE = "ilovetyp:open", HEIGHT_MESSAGE = "ilovetyp:height";
export const MAX_SEND_CHARS = 2_000;
export const MAX_FORM_CHARS = 20_000;

/**
 * Runs inside the frame, before the page. A frame without `allow-forms` never fires `submit`, so the bridge listens
 * for the click on a submit button (pressing Enter in a field produces that click too).
 */
const BRIDGE = `
(function () {
  function collect(form) {
    var data = {};
    Array.prototype.forEach.call(form.elements, function (el, i) {
      var type = el.type, key = el.name || el.id || "field" + i;
      if (el.disabled || type === "submit" || type === "button" || type === "reset" || type === "file" || type === "password" || el.tagName === "FIELDSET") return;
      if (type === "radio") { if (el.checked) data[key] = el.value; return; }
      if (type === "checkbox") {
        var group = form.querySelectorAll('input[type="checkbox"][name="' + CSS.escape(key) + '"]').length > 1;
        if (group) { data[key] = data[key] || []; if (el.checked) data[key].push(el.value); } else data[key] = el.checked;
        return;
      }
      data[key] = el.multiple && el.options ? Array.prototype.map.call(el.selectedOptions, function (o) { return o.value; }) : el.value;
    });
    return data;
  }
  function send(data, form) { parent.postMessage({ type: "${FORM_MESSAGE}", form: String(form || ""), data: data }, "*"); }
  function post(type, key, value) { var m = { type: type }; m[key] = value; parent.postMessage(m, "*"); }
  window.iloveTyp = {
    submit: send,
    send: function (text) { post("${SEND_MESSAGE}", "text", String(text)); },
    open: function (path) { post("${OPEN_MESSAGE}", "path", String(path)); }
  };
  window.addEventListener("click", function (e) {
    var a = e.target && e.target.closest && e.target.closest("[data-send], [data-open]");
    if (!a || (a.form && a.type === "submit")) return;
    e.preventDefault();
    if (a.hasAttribute("data-send")) window.iloveTyp.send(a.getAttribute("data-send"));
    else window.iloveTyp.open(a.getAttribute("data-open"));
  });
  window.addEventListener("DOMContentLoaded", function () {
    var report = function () { post("${HEIGHT_MESSAGE}", "height", Math.ceil(document.body.getBoundingClientRect().height)); };
    new ResizeObserver(report).observe(document.body);
  });
  window.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("button, input");
    if (!b || !b.form || (b.type !== "submit" && b.type !== "image")) return;
    e.preventDefault();
    if (!b.form.noValidate && !b.formNoValidate && !b.form.reportValidity()) return;
    var data = collect(b.form);
    if (b.name) data[b.name] = b.value;
    send(data, b.form.id || b.form.getAttribute("name"));
  });
})();`;

const LINK_RE = /<link\b[^>]*\bhref\s*=\s*["']ilovetyp\.css["'][^>]*>/gi;

/** The document given to the frame: the bridge first, so it is there before anything of the page runs. */
export function buildSrcdoc(html: string, css: string, theme: "light" | "dark"): string {
  const body = html.replace(/^\s*<!doctype[^>]*>/i, "").replace(LINK_RE, () => `<style>${css}</style>`);
  return `<!doctype html><meta charset="utf-8"><script>document.documentElement.dataset.theme=${JSON.stringify(theme)};${BRIDGE}</script>${body}`;
}

export interface FormSubmission { form: string; data: Record<string, unknown> }
const plain = (v: unknown): boolean => typeof v === "string" || typeof v === "number" || typeof v === "boolean" || v === null
  || (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number" || typeof x === "boolean"));

export type FrameAction =
  | { kind: "form"; form: FormSubmission }
  | { kind: "send"; text: string }
  | { kind: "open"; path: string }
  | { kind: "height"; height: number };

/** A message from a frame, if it is well formed and reasonably small. */
export function parseFrameMessage(message: unknown): FrameAction | null {
  const m = message as { type?: unknown; form?: unknown; data?: unknown; text?: unknown; path?: unknown; height?: unknown } | null;
  if (!m || typeof m !== "object") return null;
  if (m.type === SEND_MESSAGE) return typeof m.text === "string" && m.text.trim() && m.text.length <= MAX_SEND_CHARS ? { kind: "send", text: m.text.trim() } : null;
  if (m.type === OPEN_MESSAGE) return typeof m.path === "string" && m.path && m.path.length <= 500 ? { kind: "open", path: m.path.replace(/^\/+/, "") } : null;
  if (m.type === HEIGHT_MESSAGE) return typeof m.height === "number" && m.height > 0 ? { kind: "height", height: Math.min(m.height, 4000) } : null;
  if (m.type !== FORM_MESSAGE || typeof m.data !== "object" || !m.data || Array.isArray(m.data)) return null;
  const data = m.data as Record<string, unknown>;
  if (!Object.values(data).every(plain) || JSON.stringify(data).length > MAX_FORM_CHARS) return null;
  return { kind: "form", form: { form: String(m.form ?? "").slice(0, 100), data } };
}

/** The chat message for a submitted form. `<` is escaped so that typed text cannot close the block. */
export const formMessage = (source: string, s: FormSubmission) =>
  `Form ${s.form ? `"${s.form.replace(/["<>]/g, "")}" ` : ""}(${source})\n<form_data>\n${JSON.stringify(s.data, null, 2).replace(/</g, "\\u003c")}\n</form_data>`;

/** What an action of a page says in the chat. A button of a project file names the file, a widget of the chat does not need to. */
export const actionMessage = (a: FrameAction, path?: string): string | null =>
  a.kind === "form" ? formMessage(path ?? "widget", a.form) : a.kind === "send" ? (path ? `${a.text}\n(button in ${path})` : a.text) : null;
