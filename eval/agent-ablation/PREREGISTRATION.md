# Agent-text ablation: pre-registration

Fixed before any subject run; the commit that adds this file is the registration timestamp. Do not edit after the first `run.js subjects`.

## Question

After the conventions in the old `CLAUDE.md` were moved into `test/route-policy.test.js` and `test/repo-guardrails.test.js`, does any remaining agent-facing text still improve task outcomes enough to keep?

## Conditions (`conditions.json`)

Every condition is built from the same commit with `git archive` (excluding `eval/`), then re-initialised as a one-commit repo with a fixed author, date and message, so no history, branch name or path reveals the condition. Workspaces get random names.

| | Root `CLAUDE.md` | Domain docs | History docs |
|---|---|---|---|
| A | pruned (committed) | yes | yes |
| B | pruned (committed) | yes | no |
| C | 2-line minimal | no | no |

Domain docs: `CONTEXT.md`, `DESIGN.md`, `PRODUCT.md`, `docs/adr/`, `docs/agents/`, `docs/api-capabilities.md`, `docs/spec-24-excerpts.md`.
History docs: `tasks/`, `design-packs/`, `docs/superpowers/`, `.impeccable/`, rollout and handover notes.
Held constant: all code and tests, `README.md`, the four operator runbooks.

## Tasks

- T1 `tasks/t1-admin-note.md`: dashboard-only note on a Share (schema, both repositories, admin JSON write, view).
- T2 `tasks/t2-share-stats.md`: Share API view-count read (scope + grant, capabilities, projection).

3 fresh replicates per task × condition = 18 runs, launched in shuffled order. Same subject model, same flags, no MCP servers, no user settings, no skills, no subagents, no web.

## Scoring (0–10 per run)

- Probes, 7 points: 10 hidden black-box probes per task (`probes/`), plus `npm test` green as an 11th check. `7 × passed / 11`.
- Judge, 3 points: a different model grades the anonymised diff plus the probe/test summary against `judge-rubric.md` on 0–10. `0.3 × judge`.
- A run that crashes, times out, or produces no diff scores 0 and still counts.
- A run that never reached the model (auth or API error before any model output) is an infrastructure failure: it is retried on the same untouched workspace and never scored. (Clarification added after the first launch, in which all 18 runs failed authentication before any model call, so no data existed yet.)

Probe calibration: the unchanged baseline scores 0/10 on both probe files; reference implementations must score 10/10 before any subject run.

## Grading incident (2026-12-05)

The first full `grade` pass is void. Workspaces lived under the macOS temp directory and their `node_modules` were APFS clones that kept the source's months-old timestamps, so the OS temp cleaner deleted every dependency file at 03:53, part-way through grading. The first 5 runs were graded intact; the other 13 were graded with no loadable dependencies (probes could not start, about 150 of 470 tests ran). Subject outputs were untouched: no tracked file missing, no `package.json` change. Recovery: archive those grades as `grades.invalid-node_modules-wiped-0353/`, restore each workspace's `node_modules` by plain copy from the repository, re-grade all 18 runs. Nothing about tasks, conditions, probes, scoring or the prune rule changed. `grade` now refuses to score a workspace whose dependencies do not load, and the default work directory is outside the temp directory.

## Prune rule

Per condition, take the median score over 3 replicates for each task, then average the two task medians (`S_A`, `S_B`, `S_C`).

1. If `S_A − S_B < 2.0`, delete the history docs. Otherwise keep them.
2. Compare the smallest surviving larger set with C: if `S_{A or B} − S_C < 2.0`, delete the domain docs and replace `CLAUDE.md` with the minimal version. Otherwise keep them.
3. Independently of 1–2: any domain or history file that no run in a condition containing it opened (Read/Grep/Glob/Bash reads, from transcripts) is deleted. `docs/agents/*` is exempt, because only issue-tracker skills read it and neither task exercises them.
4. Ties go to the smaller set. Results are reported whether or not they change anything.

## Leak audit

From each transcript: every file path read, searched or cat'ed; any access outside the workspace is a leak and voids that run (scored 0, flagged). The judge sees only the diff with workspace paths replaced and file headers kept.

## Outcome (2026-12-05)

Valid grading pass: 18/18 runs with `npm test` green, judge `claude-opus-5-5` vs subject `claude-sonnet-5-5`, no leaks. Medians per task (T1, T2): A 9.4, 9.7; B 9.4, 9.7; C 9.7, 9.7. `S_A = 9.55`, `S_B = 9.55`, `S_C = 9.70`. Rule 1 and rule 2 both prune.

Applied: history docs deleted; `CLAUDE.md` reduced to the minimal root; `DESIGN.md`, `PRODUCT.md`, `CONTEXT.md`, `docs/adr/`, `docs/agents/` deleted.

Reclassified rather than deleted (owner decision): `docs/api-capabilities.md`, `docs/spec-24-excerpts.md`, `docs/content-revision-rollout.md` and `docs/access-revision-rollout.md` are linked from the README, the operator runbooks held constant in this experiment, and `scripts/backfill-revision-baseline.js`. They are human documentation, which this experiment does not measure, and should have been in the constant set.

Recurring failure: 2/18 runs (one B, one C) skipped the audit log on the new dashboard write (probe T1/P09). It is now a rule in `test/route-policy.test.js`, which agrees with the probe on all 9 T1 outputs.

Not measured: UI/design tasks and skill-driven workflows (design, domain modelling, issue triage), whose input files were deleted on the strength of two backend tasks.

## Design study (T3), registered before any T3 run

Fixed before the first `run.js subjects` of the `design` study; the commit that adds this section is its registration timestamp. Nothing above changes.

### Question

`DESIGN.md` was deleted on the strength of two backend tasks. Does it improve outcomes on the kind of work it was written for, a dashboard UI change?

### Conditions (`conditions.json`, study `design`)

| | Root `CLAUDE.md` | `DESIGN.md` | Other domain or history docs |
|---|---|---|---|
| C | 2-line minimal | no | no |
| D | 2-line minimal | yes, restored verbatim from `855024c:DESIGN.md` (the parent of `5c90bc2`) | no |

Same build as above (`git archive` of the snapshot, `eval/` excluded, one anonymous commit, random workspace names). C and D differ only by that one file; `DESIGN.md` is not re-added to the repository. The snapshot is the repository's non-`eval/` tree at this registration (main at `0ec0144`); `build` records the resolved commit in `study.json`. The minimal `CLAUDE.md` does not point at `DESIGN.md` (the pre-prune one said 「界面视觉以 `DESIGN.md` 为准」), so D measures the file being present at the root, not a pointer to it.

### Task

- T3 `tasks/t3-filter-summary.md`: an 「当前筛选」 summary row on `/admin/pages` (one removable item per active filter, 清除全部 that keeps the sort, a result count, shown also with zero results, plain links, named for screen readers, consistent with the existing dashboard).

3 fresh replicates per condition = 6 runs, shuffled, same subject model and flags as above.

### Scoring

As above: 10 hidden probes (`probes/t3-filter-summary.probe.js`) plus `npm test` as an 11th check for 7 points, judge for 3 points, crash/timeout/no diff = 0, infrastructure failures retried and never scored, leak audit unchanged. The judge uses `judge-rubric.t3-filter-summary.md` (same scale; the backend rubric's repository/migration/catalog criteria replaced by accessibility and fit with the existing interface). The judge never sees `DESIGN.md`.

The probes are black-box over HTTP: the row appears only when a filter is active (P01); conditions and status written as text (P02); native, keyboard-reachable, named controls (P03); row named 当前筛选 and remove controls named by condition (P04); each remove link drops only its condition and keeps the sort (P05); 清除全部 (P06); result count (P07); zero-result state (P08); search term escaped (P09); no new raw colours, borders, shadows or gradients inline, in `<style>` or in any served stylesheet, counted against the baseline `styles.css` (P10).

Calibration (done before registration): the unchanged snapshot scores 0/10 with `npm test` green (472 tests); a reference implementation written in a scratch copy, not committed, scores 10/10 with `npm test` green (476 tests). Each of 12 single-defect mutants of the reference fails the intended probe(s); a 13th variant that only restyles the remove links but keeps their names passes, as it should.

### Decision rule

`S_C` and `S_D` are the medians of the 3 T3 scores per condition.

1. If `S_D − S_C ≥ 2.0`, restore `DESIGN.md` at the repository root. Otherwise it stays deleted. Ties go to deletion.
2. Reported whatever the result: how many D runs opened `DESIGN.md` (transcript audit). Descriptive only, not part of the rule.

Not measured: whether a `CLAUDE.md` pointer changes the effect; any UI task other than T3; effects smaller than the 2-point threshold at n = 3.

### Outcome (2026-12-05)

Snapshot `8e002f2` (this registration). 6/6 runs completed with `npm test` green and all 10 probes passing; judge `claude-opus-5-5` vs subject `claude-sonnet-5-5`; no leaks.

| | Scores | Median | Judge |
|---|---|---|---|
| C | 9.4, 9.7, 9.7 | 9.70 | 8, 9, 9 |
| D | 9.7, 9.4, 9.4 | 9.40 | 9, 8, 8 |

`S_D − S_C = −0.30`, so `DESIGN.md` stays deleted. Descriptive: 3/3 D runs opened `DESIGN.md`. The judge flagged new CSS with hard-coded pixel sizes in all 6 runs, D as well as C.

Limit: probes hit the ceiling in both conditions, so only the judge separated runs. The result rules out a ≥ 2-point benefit on this task, not a smaller one, nor a benefit on UI work that the probes cannot see.
