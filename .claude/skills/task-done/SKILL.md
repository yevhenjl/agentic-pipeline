---
name: task-done
description: Final gate for the current task — checks retro and verify, sets Status done and merges the branch into main.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Result of the gate (already executed by the pipeline script)

!`.ai/bin/task done`

## Your job

Tell the user in Russian, in at most three lines, what the script did and the terminal command it printed for cleanup. Do nothing else.
