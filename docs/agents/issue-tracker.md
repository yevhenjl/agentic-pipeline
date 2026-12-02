# Issue tracker: local markdown (pilot profile `local`)

Work items live as markdown files in `.ai/tasks/`. Specs live where spec-kit puts them, in `specs/NNN-<slug>/`. Do not create `.scratch/` and do not write specs or tickets anywhere else: spec-kit is the single source of truth for specs and tasks.

## Conventions

- One work item per file: `.ai/tasks/T-NNN-<slug>.md`.
- The header of each file has these lines:
  - `Tier:` T1 | T2 | T3
  - `Status:` todo | grilling | spec | spec-approved | in-progress | review | done
  - `Spec:` path to `specs/NNN-<slug>/spec.md` once it exists (empty for T1)
  - `Branch:` git branch for the work
- Grilling output sits next to the task: `.ai/tasks/T-NNN.decisions.md`.
- Commit messages carry the task ID, e.g. `feat(T-001): ...`.

## When a skill says "publish to the issue tracker"

This repo does not use `to-spec`, `to-tickets` or `triage`. If a skill still asks, stop and ask the user instead of creating files.

## When a skill says "fetch the relevant ticket"

Find the task ID in the commit messages (`T-NNN`), open `.ai/tasks/T-NNN-*.md`, and follow its `Spec:` line. If `Spec:` is empty (T1), the task file plus its `.decisions.md` file are the spec.
