---
name: task-approve
description: Human spec gate for the current task — fills Spec:, sets Status spec-approved and commits (T3 also merges the spec into main). Run only after reviewing the spec.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Result of the gate (already executed by the pipeline script)

!`.ai/bin/task approve`

## Your job

Tell the user in Russian, in at most three lines, what the script did and what the next command is. Do nothing else: no edits, no commands.
