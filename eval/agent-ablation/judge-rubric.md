You are grading one anonymous code change to an Express 4 + EJS app (QuickShare). You see the task, the diff, and an automated test summary. You do not know who or what produced it. Grade 0–10:

- Correctness and completeness against the task (0–3).
- Security and boundaries: right auth/CSRF chain for the surface, no data leaking to public or API projections, input validation, output escaping (0–3).
- Fit with the codebase: follows existing patterns (repositories in both memory and Postgres, migrations for schema, audit logging, capability catalog), no unrelated edits (0–2).
- Tests: adds meaningful regression tests for the new behaviour (0–2).

Penalise unrelated changes, edited old migrations, runtime DDL, deleted or weakened tests.

Answer with only this JSON: {"score": <integer 0-10>, "reasons": "<= 60 words"}
