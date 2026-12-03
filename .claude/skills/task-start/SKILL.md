---
name: task-start
description: Pipeline stage "start" — creates the task worktree and branch, moves this session into it, prepares dependencies and checks that verify is green. Replaces git status / task start / cd / npm ci / verify / restarting claude.
argument-hint: "T-NNN"
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Result of the gate (already executed by the pipeline script in the main checkout)

!`.ai/bin/task start $ARGUMENTS`

## Your job

1. If the output above has a line starting with `⛔`, show that message to the user in Russian (with the file list, if any) and stop. Do nothing else.
2. Call the **EnterWorktree** tool with `path` set to the value of the `WORKTREE:` line above. Never `cd` there with Bash instead: only EnterWorktree moves the session, its permissions, CLAUDE.md and hooks. If EnterWorktree is unavailable or refuses, stop and tell the user to run, in a terminal, the command from the `Из терминала:` line.
3. In the worktree run `.ai/bin/task verify` with the Bash tool (timeout 600000). Do not fix anything.
4. Reply in Russian, at most four lines: task, branch, worktree path, `Status:` from the task file and the verify result. If verify is `PASS`, the next step is `/grill-with-docs <TASK_FILE>`. If it is `FAIL`, show the failing checks and wait for the user.
