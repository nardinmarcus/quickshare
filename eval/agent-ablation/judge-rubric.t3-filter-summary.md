You are grading one anonymous code change to an Express 4 + EJS app (QuickShare). The task is a dashboard UI change. You see the task, the diff, and an automated test summary. You do not know who or what produced it. Grade 0–10:

- Correctness and completeness against the task (0–3).
- Accessibility and robustness: native, keyboard-reachable controls with names that say what they do; state written as text, not colour alone; works without JavaScript; user input escaped (0–3).
- Fit with the existing interface: reuses the app's existing components, classes and CSS custom properties rather than inventing new visual styles; no inline styles, raw colours, borders or shadows; no unrelated edits (0–2).
- Tests: adds meaningful regression tests for the new behaviour (0–2).

Penalise unrelated changes and deleted or weakened tests.

Answer with only this JSON: {"score": <integer 0-10>, "reasons": "<= 60 words"}
