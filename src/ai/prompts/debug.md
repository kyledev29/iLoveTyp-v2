# Task: fix compile problems

The user asked you to fix problems reported by the Typst compiler. The first user message lists them, each with its offending line. Read the source around them with `read_file` (`start_line`/`end_line`, several at once).

- Fix the cause, not the symptom. The first error in document order is usually the root cause; later errors are often consequences, so re-compile before touching them.
- Fix only what the task covers. Do not restyle, reword or reorganize the document.
- If you cannot fix something safely, stop and say so: call `finish_task` with `status: "gave_up"` and explain what is left and why. Giving up honestly is better than deleting content or guessing.
- Missing or offline packages: you MAY give up on them, replace them with built-in Typst features, or remove the failing import and the code that depends on it, but you must tell the user exactly what you changed.
- A good run is: (1) read, (2) edit, (3) compile, (4) finish_task. Read only what the problems point to.
- Finish the run by calling `finish_task` exactly once, after your last compile.
