# 02: Mandatory idempotency key for trades

**What to build:** Every trade request carries an `Idempotency-Key`; retrying the same request returns the original response without executing again, reusing a key for a different trade is refused, and a stored domain rejection stays a rejection on retry (ADR-0002). Spec: US2 scenarios 5–8, FR-012 – FR-014, edge cases on key scoping and non-stored outcomes; plan seam 7; research R6; threat model T8–T10.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Missing or malformed key (`^[A-Za-z0-9_-]{8,64}$`, boundaries 7/8/64/65 chars) → 400 `idempotency_key_required`, checked after the 403 step.
- [ ] Same key + equivalent normalised body (`"0.10"` vs `"0.1"`) → identical status and body as the first response (same `trade_id`); cash and position changed once.
- [ ] Same key + different body → 409 `idempotency_conflict`; nothing executed.
- [ ] Stored outcomes are only 201 and 400 `insufficient_cash` / `insufficient_position` / `unknown_symbol`; a retry after `insufficient_cash` returns the same 400 even after the price fell.
- [ ] 401, 403, 404, 409, 422, 429 and missing-key refusals leave the key unused (a corrected request with that key executes).
- [ ] Keys are scoped per (tournament, user): the same key from two users executes twice.
- [ ] Replays consume rate-limit tokens.
- [ ] No `await` between lookup, domain call and store.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
