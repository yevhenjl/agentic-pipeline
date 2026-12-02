---
name: task-specify
description: Pipeline stage "specify" for the current task (T2/T3) — commits grilling decisions, sets Status, then writes the spec with spec-kit.
disable-model-invocation: true
allowed-tools: Bash(.ai/bin/task *)
---

## Stage gate (already executed by the pipeline script)

!`.ai/bin/task pre specify`

## Your job

Run the spec-kit **specify** workflow below for this task.

- The feature description is the content of `TASK_FILE` plus every decision in `DECISIONS_FILE` (read both now). Where the spec-kit text refers to the user's input or arguments, use exactly that: "Specify the feature described in TASK_FILE, honouring all decisions in DECISIONS_FILE".
- Every decision, assumption and out-of-scope item from the decisions file must be reflected in the spec. Keep "how" (frameworks, storage, class names) out of the spec.
- Use the vocabulary of `GLOSSARY.md` and respect the ADRs in `docs/adr/` (both may have been created during `/grill-with-docs`).
- For T3 also write `threat-model.md` next to `spec.md` (STRIDE-style table: asset, threat, mitigation, test). If no ADR exists yet for a hard-to-reverse decision of this task, propose one in `docs/adr/NNNN-<slug>.md` using the domain-modeling ADR format.
- Do not commit, do not plan, do not touch code. When done, show the spec path and a 5-line summary, then tell the user: review the spec, ask for changes if needed, then run `/task-approve`.

## spec-kit instructions

!`.ai/bin/task inject speckit-specify`
