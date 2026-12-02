# Вход для `/speckit-constitution`

Project: trading-lab — sandbox for trading-platform mini apps (tournaments, challenges, order book).

Principles:

1. **Correct money (NON-NEGOTIABLE).** Money, prices and quantities are never binary floats: `Decimal` from strings in Python, strings or integer ticks in TypeScript. Rounding happens only at display or at explicitly specified points.
2. **Test-first on agreed seams.** Domain logic is pure and covered by tests written before the implementation; the seams to test are agreed in the plan. Every business rule and every rejection path has a test.
3. **Simplicity.** In-memory first, no infrastructure until a spec asks for it. Scaling (PostgreSQL, Redis, Kafka, multiple instances) is described in `plan.md` → "Scaling notes", not built speculatively.
4. **Real-time discipline.** Snapshot + deltas with sequence checks and resync; server-side throttling; client-side buffering; reconnect with capped exponential backoff and snapshot refetch.
5. **Security baseline.** Identity from auth, never from the body; input validation at the boundary; idempotency keys for writes that may be retried; rate limits on write endpoints; OWASP Top 10 reviewed for T3 work.

Additional constraints: stack and standards in `CLAUDE.md` and `CODING_STANDARDS.md`.

Development workflow: tiers T1 / T2 / T3 as in `CLAUDE.md`; nothing is "done" without test and lint output shown; every change is reviewed with `/code-review` on two axes (Standards, Spec) before merge.

Governance: amendments only by the user, via a separate commit `docs(constitution): ...`.
