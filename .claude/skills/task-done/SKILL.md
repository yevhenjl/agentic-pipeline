---
name: task-done
description: Final gate for the current task — checks retro and verify, sets Status done, merges the branch into main, returns the session to the main checkout and removes the task worktree.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Result of the gate (already executed by the pipeline script)

!`.ai/bin/task done`

## Your job

1. If the output above has a line starting with `⛔`, show it to the user in Russian and stop.
2. Otherwise the branch is merged. Call the **ExitWorktree** tool with `action: "keep"` (the script removes the worktree in the next step; never let ExitWorktree delete it). If ExitWorktree says there is no worktree session (the session was started in the worktree folder, not via `/task-start`), do not run cleanup: tell the user to close Claude Code and run the `CLEANUP:` command from the main checkout in a terminal, then stop.
3. Back in the main checkout, run the command from the `CLEANUP:` line with the Bash tool.
4. Reply in Russian, at most three lines: merged, worktree and branch removed (or what failed), the session is in the main checkout on `main`. Next task: `/clear`, then `/task-start T-NNN`.
