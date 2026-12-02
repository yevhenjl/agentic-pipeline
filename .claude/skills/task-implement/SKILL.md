---
name: task-implement
description: Pipeline stage "implement" for the current task — commits the plan and breakdown, sets Status in-progress, and runs the implementation in the Sonnet implementer subagent (whole tasks.md, or one ticket per run).
disable-model-invocation: true
context: fork
agent: implementer
background: false
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate (already executed by the pipeline script)

!`.ai/bin/task pre implement`

## Your job

You are running as the `implementer` subagent. Follow your agent rules. What to build depends on `BREAKDOWN` above:

- `tasks` (T2): follow the spec-kit **implement** workflow below for `FEATURE_DIR`. When it finishes, follow the **converge** workflow. If converge appends new tasks, run implement again for them. Stop when converge reports `Converged` or after 3 implement→converge rounds. Where a workflow refers to the user's input, there is none beyond this message.
- `tickets` (T3): build **only** `TICKET_FILE`. The spec is `SPEC`, the plan is `FEATURE_DIR/plan.md`. For each acceptance criterion, write a test that fails at the current commit, then make it pass. When every criterion is met: tick its checkbox, set the ticket's line to `**Status:** done` (exact format), and commit that together with the last code change. Do not start another ticket.
- `none` (T1): there is no spec-kit material. The spec is `TASK_FILE` plus `DECISIONS_FILE`; its "Technical direction" and "Test seams" sections replace the plan. If either section is missing, stop and report it as a blocking question. Work in vertical slices, tests first, one commit per slice.

Finish with `.ai/bin/task verify` and the report format from your rules.

## spec-kit instructions (only for BREAKDOWN = tasks)

!`.ai/bin/task inject-implement`
