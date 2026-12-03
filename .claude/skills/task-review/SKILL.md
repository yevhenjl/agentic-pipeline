---
name: task-review
description: Pipeline stage "review" for the current task — sets Status review, runs verify, then a two-axis code review against the task's spec.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate and verify (already executed by the pipeline script)

!`.ai/bin/task pre review`

## Your job

1. If the output above contains `VERIFY: FAIL`, stop here. Show the user the failing checks and propose fixes; do not run the review. After fixes are committed the user runs `/task-review` again.
2. Otherwise invoke the `code-review` skill with fixed point `FIXED_POINT` and spec source `SPEC_REF` from the output above. Standards sources: `CODING_STANDARDS.md` and `.specify/memory/constitution.md`.
3. After the two reports, add a short table: finding → agree / disagree / needs check → why. Do not fix anything until the user says which findings to fix. Code fixes are written by the `implementer` subagent: run `.ai/bin/task lease`, then call the Agent tool with `subagent_type: "implementer"` (no `run_in_background`: it starts in the background), worktree = the current directory, the chosen findings and TDD order (failing test commit, then fix). Do nothing else in the task until its report arrives; then show the report and run `.ai/bin/task release`. If the user asked for fixes `--here`, run `.ai/bin/task here` instead, make the fixes yourself by the printed rules, then `.ai/bin/task release`. Fixes go in separate commits `fix(<TASK_ID>): ...`; spec amendments stay with you (see CLAUDE.md).
4. Remind the user: when review is closed, ask for the retro in `.ai/pilot-log.md`, then run `/task-done`.
