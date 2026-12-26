---
name: content-creation
description: >
  Create a whole document well: report, article, slides, CV, letter, poster, handout. Outline, length, choosing
  a template, writing style, layout, and the chooser widget for plan review. Read it before writing a new document.
license: MIT
metadata:
  author: iLoveTyp
  version: "1.0.0"
  auto-load: "generate"
---

# Creating a document

## Decide first
Who reads it, what they should know or do afterwards, how long it is. Take these from the request and its files; assume the rest and say what you assumed.

## Outline by kind
| Kind | Shape | Typical length |
|---|---|---|
| Report | summary, context, findings, recommendation, appendix only if needed | 3-10 pages |
| Article or essay | a claim early, one idea per section, a closing that adds something | 2-6 pages |
| Slides | title, agenda if more than 8, one message per slide stated as its title, close with the next action | 6-15 slides |
| CV | name and contact, short profile, experience (newest first, results with numbers), education, skills | 1-2 pages |
| Letter | recipient, subject, purpose in the first sentence, one request, signature | 1 page |
| Poster or flyer | one headline, what, when, where, one action | 1 page |

## Write
- Lead each section with its conclusion. Concrete nouns and numbers over adjectives. No filler introductions.
- Use only facts from the request and the files. Mark gaps with placeholders.
- Slides: at most about 6 short lines; move detail to a figure or table.

## Layout
- One text font and size system, set once with `#set`. Only installed fonts: check `list_fonts`. Libertinus Serif covers Vietnamese.
- Set `#set text(lang: ...)` to the document's language.
- Accent colour used for headings or rules only. Tables for comparisons, lists for sequences.
- Anything long: skeleton with `// @section:name` markers, then one `fill_section` per section.

## Templates
- Search with `templates_only: true`. Read the README before using one.
- Prefer templates whose fonts are installed or that let you set the font.
- After `apply_template`, keep its structure and replace all of its sample content. Delete sample files you no longer use.
- If it does not compile after two fixes, drop it and build the layout yourself. Say so.

For the plan chooser read `references/chooser.md`.
