---
name: task-retro
description: Pipeline stage "retro" for the current task — runs Matt Pocock's retro on this task's sessions (including implementer subagents) and records the result in the pilot log, which /task-done requires.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Context (already collected by the pipeline script)

!`.ai/bin/task pre retro`

## Your job

1. Run the **retro** workflow below for task `TASK_ID`. The sessions to read are this conversation plus the transcripts in `SESSION_LOG_DIRS` for this worktree, including the `implementer` subagent runs: that is where implementation struggles are. If you cannot find them, say so and work from this conversation and the commits.
2. Present the ranked candidates and wait. The user picks which to apply. Apply the chosen ones in separate commits `chore(workflow): <what>`, not mixed with task code.
3. Append to `PILOT_LOG` a block that starts with the exact heading `### Retro <TASK_ID>` and follows the "Шаблон Retro" in that file, including the candidates (accepted and rejected, one line each). Commit it as `docs(<TASK_ID>): retro`.
4. Tell the user the next command: `/task-done`.

## retro instructions

!`.ai/bin/task inject retro`
