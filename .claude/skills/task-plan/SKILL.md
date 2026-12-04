---
name: task-plan
description: Pipeline stage "plan" for the current task (T2/T3) — checks the spec is approved, runs spec-kit plan, then breaks the work down (spec-kit tasks or to-tickets, per BREAKDOWN).
disable-model-invocation: true
argument-hint: "<technical direction, e.g. apps/api on NestJS, apps/web on Next.js, in-memory>"
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate (already executed by the pipeline script)

!`.ai/bin/task pre plan`

## Your job

Technical direction from the user: $ARGUMENTS

1. Run the spec-kit **plan** workflow below for `FEATURE_DIR`. Where it refers to the user's input, use the technical direction above. `plan.md` must name the test seams (which pure functions / modules get tests first) and contain a "Scaling notes" section; infrastructure from that section is not built.
   `quickstart.md` is the contract for checking the running app (`.ai/bin/task e2e` and the browser check in `/task-review` read it). Write each scenario under its own heading `### <TASK_ID>-QSn: <title>` with: how to provoke it (API calls with `curl`, `.ai/bin/task serve stop-backend` / `start-backend`, waits), what the user must see, and the timing. Cover the happy paths, the empty and first states, and every recovery mechanism (reconnect, retry, backoff) including the case where the first recovery attempt fails too. Add `[manual]` to the heading only for what a test cannot judge (visual quality); everything else gets an e2e test. A layout requirement with a number in it (fits N px without horizontal scrolling, a value stays on one line, a button is not covered) is measurable: give it its own scenario, with realistic data (longest allowed values) at every width it names plus one between the breakpoints.
   If the task changes how the app is launched (entry point, env, ports), say so in `plan.md`: `.ai/serve.env` is updated in the same task.
   Code roots: compare the source layout in `plan.md` with `.ai/code-units` (format in that file). If the plan adds a root (a new app or package, a monorepo `apps/*` / `packages/*`, a project in the repo root with `src/`) or renames one, edit `.ai/code-units` now: one line per root with its kind and whether it is UI. The pipeline uses it to verify the code, to require quickstart / e2e / browser checks for UI roots, and to keep the code guarded. Each new `node` root's tickets must give its `package.json` the scripts `test`, `typecheck` and `lint`. Add the stack of a new root to the "Стек" section of `CLAUDE.md`.
2. Break the work down exactly one way, according to `BREAKDOWN`. Never produce both.
   - `tasks`: run the spec-kit **tasks** workflow (and **analyze**, if it is included below). Each test task comes before the implementation task it covers. If the work changes a UI root (`ui: yes` in `.ai/code-units`), the final phase has one task per non-`[manual]` quickstart scenario: a Playwright test in `e2e/tests/` with the scenario ID in its title, after the behaviour it checks is built; and a last task "`.ai/bin/task e2e` green".
   - `tickets`: run the **to-tickets** workflow below on `spec.md` + `plan.md`, with these overrides for this repo:
     - Write one file per ticket to `TICKETS_DIR/NN-<slug>.md` (not `.scratch/`), numbered from `01`, blockers first.
     - Use the local ticket template. The `**Blocked by:**` line lists only two-digit ticket numbers (`**Blocked by:** 01, 03`) or `None`.
     - The `**Status:**` line starts as `ready-for-agent`. The pipeline script reads both lines, so keep their exact format.
     - Right before `**Blocked by:**`, every ticket has a `**Spec refs:**` line: comma-separated references to exactly what its implementer needs. The implementer gets only these excerpts, plus Edge Cases, Key Entities, Assumptions / Out of Scope and the non-functional requirements (every ticket gets those), and reads `plan.md` in full. Forms: `FR-012`, ranges `FR-001..FR-011`, user stories `US3`, decisions `D7`, assumptions `A2`, research `R4`, threat-model rows `T8`, `ADR-0001`, quickstart scenarios `<TASK_ID>-QS2`, files relative to `FEATURE_DIR` such as `contracts/ws-feed.md` (whole file), or one section such as `data-model.md#Participant`. Every FR of `spec.md` is referenced by at least one ticket; reference a decision directly when the ticket depends on a detail the FR does not state; the E2E ticket references the scenario IDs it automates.
     - Each ticket is a vertical slice that fits one fresh implementer session; merge tickets that are too small.
     - Every acceptance criterion is something a unit or integration test checks. Behaviour of the running app (a reconnect after a backend restart, what the user sees) is a quickstart scenario, built by the E2E ticket below and checked by `/task-review`.
     - Do the quiz step with the user before writing files.
     - If the work changes a UI root (`ui: yes` in `.ai/code-units`): the last ticket is "E2E: quickstart scenarios", blocked by every ticket it exercises. Acceptance criteria: one Playwright test per non-`[manual]` scenario in `e2e/tests/`, with the scenario ID in the test title; `.ai/bin/task e2e` green; `.ai/serve.env` matches the launch. Browser tests come after the behaviour works, so no other ticket writes them.
   - After writing the tickets (tickets mode only), run `.ai/bin/task waves` and show the waves and `MAX_PARALLEL`. If it prints `SPEC_REFS: gaps`, fix every listed line (a ticket without refs, a ref that resolves to nothing, an FR no ticket covers) and run it again: `/task-implement` refuses to start until it prints `SPEC_REFS: ok`. Tickets in one wave may be built in parallel, each in its own worktree. For every pair in one wave that is likely to touch the same file (a module moved to `shared/`, `GLOSSARY.md`, `package.json`, one router, schema or type), propose either a blocking edge between them or fixing in the tickets the exact names each one adds. Apply what the user picks.
3. Do not commit and do not write code. Finish with the generated paths and anything the user must decide, then tell the user: review, then run `/task-implement` (tickets: it asks how many implementers may run at once; `/task-implement --here` builds in this session instead).

## Workflow instructions

!`.ai/bin/task inject-plan`
