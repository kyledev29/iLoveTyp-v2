# iLoveTyp

Unofficial, community-built Typst editor that runs locally in the browser (PWA, offline-first).
Not affiliated with Typst GmbH.

## Run

    npm install
    npm run dev        # http://localhost:5173
    npm run build      # output in dist/ (deploy to Cloudflare Pages)

`predev`/`prebuild` run `scripts/prepare-assets.mjs`, which splits the 27 MiB compiler wasm into
8 MiB parts (Cloudflare Pages rejects files over 25 MiB) and copies the renderer wasm to `public/wasm/`.
Cloudflare Pages: build command `npm run build`, output directory `dist`.

## Structure

    src/compiler/   worker.ts (typst.ts compiler, incremental), client.ts (main-thread handle), protocol.ts
    src/preview/    SVG delta merge + DOM patch, SVG export helper
    src/packages/   offline package store (IndexedDB), pre-flight import scan, sync registry
    src/project/    project files in OPFS
    src/editor/     CodeMirror 6 editor, text commands, side panels, MarkdownPreview, PdfViewer
    src/pages/      Setup, Dashboard, Editor
    src/storage/    settings, project/folder metadata
    src/i18n/       typed translations (en.ts)

## Offline

- `npm run build` also writes `dist/precache-manifest.json` (every file with a content hash) and `dist/sw.js`
  (`scripts/offline-plugin.mjs`). Development builds (`npm run dev`) never cache anything.
- The Setup page starts downloading all files (app, Typst engine, fonts, about 37 MB) into Cache Storage
  (`ilovetyp-<version>`) with byte progress. If the wizard is finished first, a progress page waits for the download.
- The service worker serves those files cache-first, so the app starts and compiles without a network.
- Every service worker serves only its own `ilovetyp-<version>` cache and never claims pages opened by an
  older worker, so a running page and its files always come from the same version (no mixed versions after a deploy).
- On a new deployment the app updates quietly in the background; unchanged files (such as the engine) are copied
  from the previous cache instead of being downloaded again. Old caches are only deleted once no running page
  still needs them. Settings → Update goes to the Setup page, which first unregisters every old service worker
  and deletes the old caches (user data is never touched), then re-downloads the current build.
- Test it with a production build: `npm run build && npm run preview`, finish Setup, then go offline.

## Features

- Generate (dashboard): describe a document, attach files, and the chat sidebar of a new project builds it. "Plan first" shows a chooser and writes only `plan.md` until you approve (delete `plan.md` to drop the plan). "Create now" asks nothing.
- Dashboard and editor share one menu bar; menus change with the page. The setup wizard has none.
- Live preview with page gaps, zoom, presentation mode (current page or from the start), PDF/SVG/PNG export.
- File manager: folders, inline create/rename (F2), drag and drop, context menu, tabs, upload by drop.
- The preview follows the file you are editing; pin a `.typ` file (right-click) to fix the entry file.
- Collapsible outline, project-wide search and replace, diagnostics panel.
- Markdown (`.md`, `.markdown`): the source on the left, a live rendered preview on the right (GitHub-style tables, task lists,
  code blocks, project images and links between files). The preview follows the editor's scroll position, and the formatting
  toolbar inserts Markdown syntax. Rendering is sanitised (DOMPurify); remote images load only over https.
- PDF (`.pdf`): opening one in the Files panel shows it read-only and full width, with continuous scrolling, zoom, fit to width,
  page jump, selectable text and download. pdf.js and its worker are separate chunks, fetched on first use and cached for offline.
- Layout modes: Auto (mobile below 768 px wide), Desktop, Mobile. Mobile shows one area at a time (Sidebar, editor or preview).
- Settings: general, appearance (theme, accent colour), editor, preview, storage, shortcuts, about.

## Terms used in the code and UI

- **Menu Bar**: iLoveTyp / File / Edit / View / Project / Help (`TopBar`, `MenuBar`).
- **Toolbar**: bold, italic, underline, heading, lists, math, code, image, table, link, comment, symbols... (and the Editor/Preview toggle on mobile). Which buttons show is configurable in Settings → Editor → Toolbar buttons.
- **Insert menu**: images (upload, project files, web address), tables (pick a size on a grid), links (web address or project file), comments, symbols, horizontal line, code block, and for Typst equation block, footnote and page break.
- **Panels bar**: the column of icons; each opens a **Sidebar** (Files, Search, Outline, Improve).

## Links

Source: https://github.com/kyledev29/iLoveTyp  ·  Contact: nguyenhuuhoa@proton.me  ·  Licence: MIT (see LICENSE)

## Notes

- Packages: before each compile the worker scans `#import "@preview/..."` (recursively), loads tarballs from
  IndexedDB, and downloads missing ones from packages.typst.org only when online (cached afterwards).
- Fonts are bundled in `public/fonts`; add files there and list them in `src/compiler/fonts.ts`.

## AI (bring your own key)

Settings → AI holds the models (OpenAI, Anthropic, Google, OpenRouter, any OpenAI-compatible server such as Ollama) and the rounds per run.
Requests go straight from the browser to the provider; the key stays in this browser's `localStorage`, unencrypted.

- **Fix with AI** (Improve panel): a quiet button on each problem and *Fix all with AI* in the header. The agent edits the project directly, re-compiles, and ends with a summary; *Undo all changes* restores every touched file.
- Code: `src/ai/`. Prompts are markdown files in `src/ai/prompts/`, skills are folders in `src/ai/skills/<name>/SKILL.md` (Claude Skill format, extra files in `references/`). Drop a new skill folder in and it is bundled and listed to the model; `metadata.auto-load` decides in which modes it is loaded automatically.
- **Chat** (rail → Chat, a wider sidebar you can drag): ask about the document or ask for changes. Each message carries a snapshot of the project (files, the open file with cursor and selection, compile errors, `@file` mentions, attachments). The assistant edits the project directly, shows its edits in the editor as it writes them (switchable in Settings → AI), and *Undo all changes* restores the last turn. Conversations are saved per project on this device and deleted with the project.
- Attachments: text and Word files are read as text; PDFs and pictures go to the model as they are when the model accepts them (Settings → AI), otherwise a PDF is read as text and a picture is refused with a message.
- Tests: `npm run test:ai`, `npm run test:chat`.

## Autosave and Timeline

There is no Save button and no manual compile: edits are written to disk shortly after you stop typing and the preview always follows them (the typing delay is in Settings → Preview). `Ctrl+S` only reminds you of this.

The **Timeline** (rail → Timeline) records snapshots only where work changes hands or is interrupted, never on a timer:
your edits just before the AI starts, what the AI did (with its one-line summary) when it stops, when you leave or hide the project, before you go back to an older state, and before you delete a file or folder.
Snapshots form a tree. *Go back to this point* only moves the "You are here" marker (your unsaved edits are snapshotted first), and editing from there starts a new branch.
Snapshots are complete and stored by content (identical files are stored once) in IndexedDB; the number of snapshots and the size kept are set in Settings → Storage. Pinned or named snapshots are never deleted. The history is deleted with the project and is not part of exports or backups.
Code: `src/timeline/`; tests: `npm run test:timeline`.

## What the AI can do with files

The assistant works in the project (`/workspace`; plain relative paths mean the same) and can create, edit, move, copy and delete files and folders, text or binary (`write_file`, `edit_file`, `create_dir`, `move_path`, `copy_path`, `delete_path`). Everything it changes is listed with the turn and can be undone; the timeline also has a snapshot from just before it started.
It can look at pictures (`view_file`, only for a model marked as able to see pictures in Settings → AI; big pictures are scaled down first), read PDF and Word files as text, and list the installed fonts (`list_fonts`).

For packages it can search the index (`search_packages`), read a package's README (`read_package_readme`) and read its source: `list_package_files` lists every file of a package version (rebuilt from the `typst-packages-tree.json` index), and `read_package_file` reads one of those files from the registry source, so it can look up a package's exact API instead of guessing. The package detail page has a **Files** tab that shows the same tree in the browser.

The history is a second, read-only part of its file system that you never see in the file tree:

```
/workspace          the project (writable)
/workspace-<id>     a complete copy of the project at one snapshot (read-only)
/timeline.json      the map: the tree of snapshots, who made each, what it did, which files changed
```

The ids mean nothing by themselves, so the tools refuse to open a snapshot until `/timeline.json` has been read in that run. From a snapshot the assistant can read, search, `diff_files` and `copy_path` (to bring an old file back); nothing in it can be changed.
Code: `src/ai/tools.ts`, `src/ai/history.ts`; tests: `npm run test:fs`.
