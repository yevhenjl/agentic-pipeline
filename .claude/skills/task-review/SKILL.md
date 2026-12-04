---
name: task-review
description: Pipeline stage "review" for the current task — sets Status review, runs verify and e2e, checks the running app in a browser when the task changes the UI, then a two-axis code review against the task's spec.
disable-model-invocation: true
argument-hint: "[--recheck]"
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate, verify and e2e (already executed by the pipeline script)

!`.ai/bin/task pre review`

## Your job

Arguments: `$ARGUMENTS`. With `--recheck` (after fixes): do steps 1 and 2, skip step 3, and in step 4 report only whether each previously chosen finding is now fixed. Matt's `code-review` runs once per task: a second full review on fixed code mostly finds new nits, not bugs.

1. If the output above contains `VERIFY: FAIL` or `E2E: FAIL`, stop here. Show the user the failing checks and propose fixes; do not run the review. After fixes are committed the user runs `/task-review` again.

2. **Browser check** — only if the output says `BROWSER_CHECK: required`. You did not write this code, so you are its independent checker: test it as a user would, not as its author. Do not edit code.
   - Run `.ai/bin/task serve`. Take `APP_URL`, `API_URL` and `COMMIT` from its output. If `COMMIT` ends with `+dirty`, stop and tell the user: the check must run on committed code.
   - Use the Claude in Chrome browser tools; if the session lists a Chrome browser skill, load it first. If they are not connected, ask the user once to run `/chrome`. Switch to headless Playwright without asking again as soon as the user cannot connect or two Chrome calls in a row fail (lost connection, error page, "Couldn't determine which page"): throwaway scripts in `.ai/run/` that import from `e2e/node_modules`, page text and JS state, a screenshot per key state at each width, console errors collected. Write the reason in the file under "Outside the scenarios".
   - Scenarios: every `[manual]` scenario of `QUICKSTART` plus the automated ones a user would notice first (for T1: the acceptance points of the task and its decisions). Then explore beyond them: the first and the empty state, recovery when a dependency fails longer than the first retry (`.ai/bin/task serve stop-backend`, wait well past the first retry delay, `.ai/bin/task serve start-backend`), the console, a narrow window.
   - Arrange data through `API_URL` (curl). Read state with page text or JS rather than many screenshots; take a screenshot or GIF only for each key state you report.
   - Write `VERIFICATION_FILE` in the format below, run `.ai/bin/task serve stop` and close your tab. `/task-done` checks the file: `VERIFICATION: PASS`, the `Commit:` line, and that no code changed after that commit.

   ```
   # Browser verification — <TASK_ID>
   Commit: <COMMIT from .ai/bin/task serve>
   Date: <YYYY-MM-DD HH:MM>
   Browser: Claude in Chrome | Playwright (headless)
   App: <APP_URL>, launched by .ai/bin/task serve

   | Scenario | How provoked | Expected | Observed | Result | Evidence |
   |---|---|---|---|---|---|
   | <TASK_ID>-QS1: … | … | … | … | ✅ / ❌ | <screenshot path or JS state> |

   ## Outside the scenarios
   - <console errors, layout, states nobody specified — one line each>

   VERIFICATION: PASS | FAIL
   ```
   `PASS` only if every row is ✅ and every console error is explained. Each ❌ row and each real problem outside the scenarios is a review finding (step 4).

3. Unless `--recheck`: invoke the `code-review` skill with fixed point `FIXED_POINT` and spec source `SPEC_REF` from the output above. Standards sources: `CODING_STANDARDS.md` and `.specify/memory/constitution.md`.

4. After the reports, add one short table over all findings (browser check and code review): finding → agree / disagree / needs check → why. A behaviour the browser check found that no scenario covers is also a gap in the scenarios: propose the new `<TASK_ID>-QSn` (with the user's consent it goes into `quickstart.md` as a spec amendment) and an e2e test for it. Do not fix anything until the user says which findings to fix. Code fixes are written by the `implementer` subagent: run `.ai/bin/task lease`, then call the Agent tool with `subagent_type: "implementer"` (no `run_in_background`: it starts in the background), worktree = the current directory, the chosen findings and TDD order (failing test commit, then fix). Do nothing else in the task until its report arrives; then show the report and run `.ai/bin/task release`. If the user asked for fixes `--here`, run `.ai/bin/task here` instead, make the fixes yourself by the printed rules, then `.ai/bin/task release`. Fixes go in separate commits `fix(<TASK_ID>): ...`; spec amendments stay with you (see CLAUDE.md).

5. After code fixes, tell the user to run `/task-review --recheck`: verify, e2e and, for UI tasks, the browser check run again on the fixed code (`/task-done` refuses a browser check older than the last code change). When nothing is left to fix: `/task-retro`, then `/task-done`.
