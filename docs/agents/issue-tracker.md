# Issue tracker: local markdown (pilot profile `local`)

Work items live as markdown files in `.ai/tasks/`. Specs live where spec-kit puts them, in `specs/NNN-<slug>/`. Do not create `.scratch/`: spec-kit is the single source of truth for specs.

Each task is broken down exactly one way, set by its `Breakdown:` line: `tasks` (spec-kit `tasks.md`), `tickets` (to-tickets, see below) or `none` (T1, no breakdown).

## Conventions

- One work item per file: `.ai/tasks/T-NNN-<slug>.md`.
- The header of each file has these lines:
  - `Tier:` T1 | T2 | T3
  - `Breakdown:` none | tasks | tickets (default by tier: T1 none, T2 tasks, T3 tickets)
  - `Status:` todo | grilling | spec | spec-approved | planning | in-progress | review | done (меняет только `.ai/bin/task`)
  - `Spec:` path to `specs/NNN-<slug>/spec.md` once it exists (empty for T1)
  - `Branch:` git branch for the work
- Grilling output sits next to the task: `.ai/tasks/T-NNN.decisions.md`; `/grill-with-docs` also writes `GLOSSARY.md` and `docs/adr/`.
- Commit messages carry the task ID, e.g. `feat(T-001): ...`.
- Scenarios for checking the running app live in spec-kit's `quickstart.md` as `### T-NNN-QSn: <title>` (`[manual]` = browser check only); e2e tests carry the ID in their title. The browser check result is `specs/NNN-<slug>/verification.md` (T1: `.ai/tasks/T-NNN.verification.md`).

## When a skill says "publish to the issue tracker"

- `to-tickets` (only for tasks with `Breakdown: tickets`, run from `/task-plan`): write local ticket files to `specs/NNN-<slug>/tickets/NN-<slug>.md`, using the local ticket template. `**Spec refs:**` (right before `**Blocked by:**`) lists what the ticket's implementer needs — `FR-012`, `FR-001..FR-011`, `US3`, `D7`, `A2`, `R4`, `T8`, `ADR-0001`, `T-NNN-QS2`, `contracts/ws.md`, `data-model.md#Participant`; `.ai/bin/task brief` prints only those excerpts, and every FR of the spec must be referenced by some ticket (`.ai/bin/task waves` → `SPEC_REFS`). `**Blocked by:**` lists only two-digit ticket numbers or `None`; `**Status:**` is `ready-for-agent`, then `done` (set by the implementer on the ticket's own branch; `in-progress` appears only for `/task-implement --here`). A ticket being built in parallel is visible as its branch `<task branch>--tNN` and worktree `.ai/worktrees/T-NNN-tNN`, not as a status line. The pipeline script `.ai/bin/task` reads both lines.
- This repo does not use `to-spec` or `triage`. If any other skill asks to publish, stop and ask the user instead of creating files.

## When a skill says "fetch the relevant ticket"

Find the task ID in the commit messages (`T-NNN`), open `.ai/tasks/T-NNN-*.md`, and follow its `Spec:` line. If `Spec:` is empty (T1), the task file plus its `.decisions.md` file are the spec.
