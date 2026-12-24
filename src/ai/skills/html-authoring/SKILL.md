---
name: html-authoring
description: >
  How to write HTML files that run in iLoveTyp: the sandbox limits, the built-in stylesheet, and forms
  that send what the user typed back to you. Read it before writing any .html file.
license: MIT
---
# The sandbox
- Scripts run and the page has internet access: CDN libraries, web fonts, remote images and `fetch` work. There is no access to the app, its storage or the project files, so your own code belongs in the one file.
- The page has a `null` origin: `fetch` only reads servers that allow any origin (CORS). Pin CDN versions, and keep the page usable if a request fails (the user may be offline).
- Never send what the user typed, or project content, to a server unless the user asked for exactly that.
- `alert`, `confirm`, `prompt`, popups (links with `target="_blank"` included), `localStorage` and cookies do not work. The page restarts whenever the file changes.

# Look
Link the built-in stylesheet and write no CSS of your own unless the page really needs it:
`<link rel="stylesheet" href="ilovetyp.css">` (light and dark are handled).
Plain elements are already styled (headings, `input`, `select`, `textarea`, `button`, `table`). Classes: `card`, `grid` (responsive columns), `row`, `muted`, `badge`, `note`, `error`, `label.inline` for checkboxes and radios, `button.primary`.

# In the chat
`show_widget` takes the same HTML, body only; the stylesheet is added for you. Keep widgets compact (the chat is narrow) and put the whole choice on the buttons, so the message you get back says what was chosen.

# Forms
A normal `<form>` with a `<button type="submit">` is enough. No script is needed: on submit the values are checked (`required`, `type="email"`…), collected by `name`, and arrive at once as your next message in `<form_data>`.
- Give every field a `name` that says what it is, and the form an `id`.
- Checkboxes sharing a `name` arrive as a list. Never ask for passwords, keys or files (they are not sent).
- Buttons without a form: `<button data-send="Run the plan">Run</button>` sends that text as the user's message, `data-open="plan.md"` opens a file. From a script: `window.iloveTyp.send(text)` and `.open(path)`. All of these work only in answer to a click or key press.
- Custom interactions (a picker, a game, drag and drop): call `window.iloveTyp.submit({ key: value }, "id")`. Values: text, numbers, booleans or lists of them.

```html
<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="ilovetyp.css">
<h1>Your CV</h1>
<form id="cv">
  <fieldset><legend>Contact</legend>
    <div class="grid">
      <label>Full name <input name="full_name" required></label>
      <label>Email <input name="email" type="email"></label>
    </div>
  </fieldset>
  <!-- @section:experience -->
  <button type="submit">Send</button>
</form>
```

After writing a form, tell the user in one or two sentences to fill it in the preview, and stop. When the answer arrives, do the work with it; never invent facts that were left empty.
