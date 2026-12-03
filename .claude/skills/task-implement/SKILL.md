---
name: task-implement
description: Pipeline stage "implement" for the current task — commits the plan and breakdown, sets Status in-progress, and delegates the implementation to the Sonnet implementer subagent (whole tasks.md, task + decisions for T1, or one ticket per run).
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate (already executed by the pipeline script)

!`.ai/bin/task pre implement`

## Your job

You are the main session. You do not implement anything yourself: do not read or edit code, do not run tests, do not commit. Code in `backend/` and `frontend/` is blocked for the main session by a hook.

1. Call the Agent tool exactly once with `subagent_type: "implementer"`, `run_in_background: false` (set it explicitly: the default may be background, and the next stage must not start while the subagent still edits files) and this prompt, filled from the gate output above:

   > Implement the current task <TASK_ID> (BREAKDOWN: <BREAKDOWN>). Start with `.ai/bin/task brief` and follow your agent rules.

   Add nothing else to the prompt: the subagent reads the task, decisions, spec and plan itself.
2. Wait for the subagent in this turn. When it returns, show the user its report as is. Then add one line with the next step: for `BREAKDOWN: tickets` — run `/task-implement` again while tickets remain; otherwise — run `/task-review`.
3. If the Agent tool is unavailable or the subagent fails to start, stop and tell the user. Do not fall back to implementing in this session.
