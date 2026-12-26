# The plan chooser (`show_widget`)

One `<form>` under 8000 characters, adapted to the document: a CV does not ask what slides ask.

- **Template**: radio cards, 2-4 candidates, each with the `preview image` URL from `search_packages` in an `<img>` (width 100%, with `alt`), its name and one line on why. Always offer "no template". Never make up an image URL; a card without a picture is fine.
- **Theme**: a few accent colours or styles.
- **Length**: a number input for pages or slides.
- **Outline**: a `<textarea name="outline">`, one section per line, already filled, so it can be reordered and edited freely.
- **Notes**: an optional text field.
- A submit button that says what happens, e.g. "Create document".

```html
<form id="plan">
  <fieldset><legend>Template</legend>
    <label><input type="radio" name="template" value="NAME" checked><img src="URL" alt="NAME preview" style="width:140px"> NAME</label>
    <label><input type="radio" name="template" value="none"> No template</label>
  </fieldset>
  <label>Pages <input type="number" name="pages" value="4" min="1"></label>
  <label>Outline <textarea name="outline" rows="6">Summary&#10;Findings</textarea></label>
  <button type="submit">Create document</button>
</form>
```

Write the labels in the user's language. A submitted form is the approval: write the choices into the plan file, then call `run_plan`. A typed message that only asks for changes is not an approval: update the plan and show it again.
