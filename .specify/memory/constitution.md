# trading-lab Constitution

trading-lab is a sandbox for trading-platform mini apps (tournaments, challenges, order book).

## Core Principles

### I. Correct Money (NON-NEGOTIABLE)

- Money, prices and quantities MUST NOT be represented as binary floating-point numbers.
- Python: `Decimal`, constructed from strings (never from `float`).
- TypeScript: strings or integer ticks; arithmetic on them MUST NOT go through `number` floats.
- Rounding MUST happen only at display time or at points explicitly specified in the spec/plan,
  with the rounding mode stated.

Rationale: float rounding errors in balances, PnL or matching are silent, cumulative and
destroy trust in every number the platform shows.

### II. Test-First on Agreed Seams

- Domain logic MUST be pure (no I/O, clock or randomness without injection).
- The seams to test MUST be agreed in `plan.md` before implementation starts.
- Tests for domain logic MUST be written and seen failing before the implementation.
- Every business rule and every rejection path MUST have at least one test.

Rationale: agreed seams keep tests stable under refactoring; covering rejection paths is where
trading bugs hide.

### III. Simplicity

- State MUST be in-memory first; no infrastructure is added until a spec explicitly requires it.
- Scaling (PostgreSQL, Redis, Kafka, multiple instances) MUST be described in `plan.md` →
  "Scaling notes" and MUST NOT be built speculatively.
- Any added complexity MUST be justified in the plan's Complexity Tracking section.

Rationale: the sandbox exists to exercise the pipeline and the domain, not infrastructure.

### IV. Real-Time Discipline

- Real-time feeds MUST use snapshot + deltas, with sequence numbers checked by the client and a
  resync (snapshot refetch) on any gap.
- The server MUST throttle outgoing updates; the client MUST buffer incoming updates.
- Clients MUST reconnect with capped exponential backoff and refetch the snapshot on reconnect.

Rationale: without sequencing and resync, a dropped message leaves the client silently wrong.

### V. Security Baseline

- Identity MUST come from authentication, never from the request body.
- All input MUST be validated at the boundary (Pydantic models in Python, schemas in TypeScript).
- Writes that may be retried MUST accept an idempotency key.
- Write endpoints MUST be rate-limited.
- T3 work MUST include an OWASP Top 10 review (security checklist + `threat-model.md`).

Rationale: these are the minimum controls whose absence leads to account takeover, double
spending or abuse, even in a sandbox that models real money flows.

## Additional Constraints

- Stack and coding standards are defined in `CLAUDE.md` and `CODING_STANDARDS.md`; they are
  binding for all code in the code roots listed in `.ai/code-units`.
- Code, specs, commits and code comments are written in English.

## Development Workflow

- Work follows the tiers T1 / T2 / T3 defined in `CLAUDE.md`; a task's tier may only increase.
- Nothing is "done" until `.ai/bin/task verify` has been run and its output, ending in
  `VERIFY: PASS`, shown in the session. Which checks it runs for each code root is defined by
  `.ai/code-units`.
- Every change MUST be reviewed with `/code-review` against `main` on two axes — Standards and
  Spec — before merge.

## Governance

- This constitution supersedes other practices; on conflict, the constitution wins.
- Amendments are made only by the user, in a separate commit `docs(constitution): ...`.
- Versioning follows semver: MAJOR for removed or redefined principles, MINOR for new
  principles/sections or materially expanded guidance, PATCH for clarifications.
- Compliance is checked in the plan's Constitution Check and in the Standards axis of
  `/code-review`; violations MUST be fixed or explicitly justified in the plan.

**Version**: 1.0.1 | **Ratified**: 2026-12-02 | **Last Amended**: 2026-12-03
