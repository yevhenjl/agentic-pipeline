---
name: task-implement
description: Pipeline stage "implement" for the current task — commits the plan and breakdown, sets Status in-progress, then builds the code. Default — Sonnet implementer subagents in the background (for tickets: several in parallel, each in its own worktree, landed by the pipeline script). With --here — in this session with the current model.
disable-model-invocation: true
argument-hint: "[--here] [-j N] [--resume]"
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate (already executed by the pipeline script)

!`.ai/bin/task pre implement`

## Arguments

`$ARGUMENTS`

- `--here` — build in this session with the current model, no subagent. Mode C.
- `-j N` — maximum number of implementers running at once (tickets only). Without it, ask (step B1).
- `--resume` — the previous run was interrupted (session closed): adopt its leftovers instead of refusing.
- No arguments — background subagents: mode A or B by `BREAKDOWN`.

These are standing instructions: they hold for the whole run, including the turns that start when a background implementer finishes. You never edit code, resolve conflicts, merge or move tickets yourself: the script and the implementers do that. Never run two implementers on one ticket. If a script command fails with `⛔ task:`, tell the user what it says; do not work around it.

## Mode A — background, BREAKDOWN `none` or `tasks`

1. Run `.ai/bin/task lease` (with `--resume` if given). On `⛔` stop and show it.
2. Call the Agent tool once: `subagent_type: "implementer"`, no `run_in_background` (subagents start in the background), prompt:
   > Implement the current task <TASK_ID> (BREAKDOWN: <BREAKDOWN>) in worktree <current directory>. Start with `.ai/bin/task brief` and follow your agent rules.
3. Tell the user in two lines: the implementer runs in the background; they can talk to you meanwhile; no other `/task-*` stage until its report.
4. When it finishes: show its report as is, run `.ai/bin/task release`, show its COMMITS, then the next step: `/task-review`.

## Mode B — background, BREAKDOWN `tickets`: orchestrate the ticket graph

B1. **Concurrency J.** Take `-j N` if given. Otherwise, if `MAX_PARALLEL` above is 2 or more, ask once with AskUserQuestion: "How many implementers may run at once?", options `1`, `2 (Recommended)`, `3` (offer 3 only if `MAX_PARALLEL` ≥ 3). In the question, list the waves and name any pair in the same wave that is likely to touch one shared file (a module moved to `shared/`, `GLOSSARY.md`, `package.json`, one router or type): such a pair is safer one after the other. If nobody answers, J = 2. If `MAX_PARALLEL` is 1, J = 1 without asking.

B2. **Leftovers.** If `LEASED` above is not empty and no implementer of this conversation is running for those tickets: without `--resume`, stop and tell the user (an earlier run may still be working; if the session was closed, run `/task-implement --resume`). With `--resume`: for each leased ticket marked "done в ветке тикета, ждёт land", go to B5; for each other one, dispatch an implementer into its existing worktree (B3 prompt plus "Resume: the worktree already has your earlier commits.").

   If a ticket shows `in-progress (worktree задачи)`, an interrupted `--here` run (or the earlier one-ticket flow) left it. Do not build it yourself. Ask the user to choose: finish it in this session with `/task-implement --here --resume`, or return it to the queue with `.ai/bin/task reopen NN` (then it is claimed like any other ticket).

B3. **Fill.** While fewer than J implementers run and `FRONTIER` is not empty: run `.ai/bin/task claim NN` for the lowest-numbered frontier ticket and take `WORKTREE` from its output. Then dispatch all newly claimed tickets **in one message**, one Agent call each: `subagent_type: "implementer"`, no `run_in_background`, `description: "T-xxx ticket NN"`, prompt:
   > Implement ticket NN of <TASK_ID> in worktree <WORKTREE>. Run every shell command as `cd <WORKTREE> && …` and use absolute paths under <WORKTREE> for every file. Start with `.ai/bin/task brief` and follow your agent rules.

   Remember which agent ID builds which ticket.

B4. **Tell the user** in at most three lines: which tickets are running, that they can keep talking to you, and that no other `/task-*` stage runs until you say ALL_DONE.

B5. **On every implementer completion:** show its report as is under the heading `### Ticket NN`, then run `.ai/bin/task land NN` and act on the result:
   - `LANDED NN` → go to B3 with the new `FRONTIER`.
   - `RESYNC NN` (the task branch moved) → send that implementer (SendMessage to its agent ID) the message: "The task branch moved. Run `cd <WORKTREE> && .ai/bin/task sync`, resolve conflicts if any, run verify, report." If it cannot be resumed, dispatch a fresh implementer with the B3 prompt plus "Resync only: the ticket is built; run `.ai/bin/task sync`, resolve conflicts, verify, report."
   - `VERIFY_FAIL NN`, `SMOKE_FAIL NN` (the app from the ticket branch does not open cleanly) or `NOT_COMMITTED NN` → send it back the same way with the failing output.
   - `NOT_DONE NN` (blocking question, failed attempt) → do not resend. Tell the user the question, keep the other implementers going, and wait for the user's decision on this ticket.

B6. When `land` prints `ALL_DONE`, tell the user: all tickets are on the task branch; next `/task-review`. If no implementer runs, nothing is on the frontier and tickets remain (blocked by a `NOT_DONE` ticket), say which ticket blocks the rest.

## Mode C — `--here`: in this session

1. Run `.ai/bin/task here` (with `--resume` if given). It reserves the task worktree, unlocks code edits for this session, picks one ticket in tickets mode, and prints the brief and the implementer rules. On `⛔` stop and show it.
2. Build exactly what the brief names, following the printed implementer rules yourself (scope, TDD order, commits, `.ai/bin/task verify` before you claim anything). In tickets mode, build only that one ticket.
3. Run `.ai/bin/task release`. Then give the report in the implementer report format and the next step: in tickets mode `/task-implement` again while tickets remain (or `/clear` first if `/context` is over half), otherwise `/task-review`.
