# Threat Model: Tournament Leaderboard

**Feature**: [spec.md](./spec.md) · **Created**: 2026-12-03 · **Scope**: trade submission, leaderboard snapshot, real-time feed, leaderboard view, demo seeding.

Decision IDs refer to `.ai/tasks/T-003.decisions.md`; FR IDs to `spec.md`.

## Assets

| ID | Asset | Why it matters |
|----|-------|----------------|
| AS1 | Participant cash and positions | Virtual money; determines ranks and fairness. |
| AS2 | Leaderboard ranking and version `seq` | Public result of the tournament; clients trust its order. |
| AS3 | User identity (stub) | Decides whose cash a trade moves. |
| AS4 | Idempotency records | Guarantee that a retried trade executes at most once. |
| AS5 | Service availability (process memory, CPU, open connections) | Single in-memory instance; exhaustion stops everyone. |
| AS6 | Leaderboard view state in the browser | What the user sees; must not be corrupted by bad input. |

## Trust boundaries

- Browser / any HTTP client → trade endpoint and snapshot endpoint.
- Browser / any client → real-time feed (handshake query parameter, then messages in both directions).
- Server → browser (snapshot and feed messages parsed by the view).
- Process environment → settings at startup.

## STRIDE

| # | STRIDE | Asset | Threat | Mitigation | Test |
|---|--------|-------|--------|------------|------|
| T1 | Spoofing | AS3, AS1 | Trade for another user by putting their id in the body. | Identity from authentication only; body `user_id` must equal it, else `forbidden` (FR-006) [D6]. | Authenticated `alice`, body `bob` → 403 `forbidden`, state unchanged. |
| T2 | Spoofing | AS3 | Request without or with a malformed identity. | Missing/invalid identity → `unauthenticated` before any effect (FR-006, FR-011). | No header, empty header, header `a b`, 65 chars → 401; no participant created. |
| T3 | Spoofing | AS3, AS2 | Claim any `user_id` on the feed or snapshot to read that user's standing (stub identity). | **Accepted risk**: the leaderboard and every participant's rank/PnL are public (spec Assumptions); the stub is a single seam for real auth [A2, D19]. Malformed `user_id` is refused. | Feed handshake with malformed `user_id` → refused before accept; standing filled for any well-formed claimed id (documents the accepted risk). |
| T4 | Spoofing | AS3 | Stub auth lets anyone act as any user on the trade endpoint by setting the identity header. | **Accepted risk in the sandbox**: real authentication is out of scope; `get_current_user`-style seam is the only replacement point [A2]. | Test that identity is read only through the auth seam (replacing it changes the acting user). |
| T5 | Tampering | AS1 | Malformed numbers (floats, exponents, negatives, >8 decimals, zero) to create cash or bypass checks. | Strict string pattern for `qty`, JSON numbers rejected, value > 0; exact decimal arithmetic; no binary floats (FR-007, FR-008) [D7, constitution I]. | `qty` as number, `"0"`, `"-1"`, `"1e2"`, `"0.000000001"`, `"01"` → 422; 8-decimal qty accepted. |
| T6 | Tampering | AS1 | Overspend or oversell (negative cash or position). | Buy iff cost ≤ cash; sell iff qty ≤ position; no shorts or leverage (FR-008) [D8]. | Boundaries `cost == cash` accepted, +1 step rejected; `qty == position` accepted, +1 step rejected; sell with no position rejected. |
| T7 | Tampering | AS1 | Race between check and update lets two trades spend the same cash. | Single process; check and update of state happen with no suspension point in between [A1]. Multi-instance in Scaling notes. | Two trades submitted concurrently that together exceed cash → exactly one accepted. |
| T8 | Tampering | AS4 | Reuse a key with a different body to replay an old success for a new trade. | Key bound to the normalised body; mismatch → `idempotency_conflict` (FR-013) [D9]. | Same key, different qty → 409; equivalent body (`"0.10"` vs `"0.1"`) → stored response. |
| T9 | Tampering | AS4, AS1 | Double execution on network retry. | Mandatory key, stored domain outcome replayed (FR-012 – FR-014) [ADR-0002]. | Same request twice → one trade, identical responses; cash changed once. |
| T10 | Tampering | AS4 | Key collision across users or tournaments (one user blocks another's key). | Keys scoped per (tournament, user) (FR-013). | Same key used by `alice` and `bob` → both executed independently. |
| T11 | Tampering | AS6 | Malicious or buggy server/proxy message crashes the view or injects markup. | Never-throwing parser with strict patterns; invalid messages dropped; text rendered as text, never as markup; PnL kept as string (FR-032, FR-035) [D26]. | Messages with extra-long entries list, rank 0, `pnl_pct` `"1e2"`, `user_id` `<img…>`, non-JSON → dropped, view unchanged, no throw. |
| T12 | Tampering | AS2, AS6 | Stale or reordered messages roll the view back. | Apply only `seq` greater than last applied (FR-030) [D24]. | `seq` equal / lower → ignored, no re-render; higher with gap → applied. |
| T13 | Repudiation | AS1 | A user denies having made a trade. | Each accepted trade gets a unique `trade_id` returned to the client (FR-009). **Residual**: no trade history or audit log (out of scope); plan should log accepted trades with user, key and trade id. | Response contains a unique trade id per accepted trade; replay returns the same id. |
| T14 | Information disclosure | AS5 | Error responses leak internals (stack traces, state). | Fixed `{code, detail}` bodies with a closed list of codes (FR-028) [D13]. | Each error path returns only `code` and `detail`; unexpected error returns no trace. |
| T15 | Information disclosure | AS1 | Another user's cash/positions exposed. | Only the trade response shows cash and position, and only to the acting (authenticated) user; leaderboard exposes rank and rounded PnL % only (FR-009, FR-021). | Leaderboard and feed payloads contain only `rank`, `user_id`, `pnl_pct`, `seq`. |
| T16 | Information disclosure | logs | Log injection via user-controlled fields. | `user_id`, symbol, key and tournament id constrained by strict patterns before use [D4, D6, D7, D9]; client feed messages logged only after size check. | Ids with newline or control chars → rejected at validation. |
| T17 | Denial of service | AS5 | Flood trades to exhaust CPU or grow the key store. | Per-user token bucket, replays consume tokens (FR-015) [D10]. **Residual**: with stub auth an attacker can mint unlimited user ids → unbounded participants and idempotency records; addressed by real auth and key expiry (Scaling notes). | Burst > capacity → 429 with retry-after; refill after controlled time → accepted. |
| T18 | Denial of service | AS5 | Create tournaments or state by posting to arbitrary ids. | Tournaments are a fixed list; unknown → 404 with no state created (FR-001, FR-002) [D4]. | POST to `nope` → 404; tournament list unchanged; malformed id → 422. |
| T19 | Denial of service | AS5 | Open thousands of feed connections. | Max 1000 open connections per tournament, refused before accept (FR-023) [D19]. **Residual**: no per-client connection limit; snapshot endpoint not rate-limited (reads are from the cache, constant cost). | 1001st connection refused; closing one allows a new one. |
| T20 | Denial of service | AS5 | Send large or many messages over the feed. | Client messages ignored; > 4 KiB closes with 1009 (FR-027) [D22]. | 4096-byte message ignored; 4097-byte → close 1009. |
| T21 | Denial of service | AS5 | Slow consumer makes the server buffer unbounded updates. | Per-connection queue of size 1, newest replaces older (FR-026) [D21]. | Blocked consumer, three ticks with changes → only the newest is sent when unblocked. |
| T22 | Denial of service | AS5 | Price/trade bursts amplify into a message storm. | Sends only on the 500 ms tick and only when the view changed (FR-025, SC-004) [D20]. | 10 price ticks + trades between leaderboard ticks → no sends; unchanged view → no send. |
| T23 | Denial of service | AS5 | Client reconnect storm after a server restart. | Capped exponential backoff with ±20 % jitter; reset only after 5 s stable (FR-031) [D25]. | Delays with fixed random: 500, 1000, 2000, … capped at 10000 × jitter; immediate re-close keeps growing. |
| T24 | Denial of service | AS5 | `limit` abuse on the snapshot. | `limit` 1..100 (FR-021) [D18]. | `limit` 0, 101, `-1`, `abc` → 422. |
| T25 | Elevation of privilege | AS1, AS2 | Bypass trade rules through demo seeding. | Seeding only from a startup setting (`"0"`/`"1"` exact, fail-fast), never through any request (FR-003, FR-036) [D3, D30]. | Invalid seed values refuse startup; no endpoint triggers seeding. |
| T26 | Elevation of privilege | AS5 | Misconfiguration (e.g. capacity 0, infinite refill) silently disables rate limiting. | Fail-fast settings validation naming the variable (FR-003) [D3]. | Capacity `0`, `abc`; refill `0`, `inf`, `nan` → startup error naming the variable. |

## OWASP Top 10 (2021) review

| Category | Status | Notes |
|----------|--------|-------|
| A01 Broken Access Control | Mitigated / accepted | T1, T10 mitigated; T3, T4 accepted with stub auth. |
| A02 Cryptographic Failures | N/A | No secrets or sensitive data stored; transport security is deployment's concern. |
| A03 Injection | Mitigated | Strict patterns on all inputs (T5, T16); view renders text only (T11); no database or shell. |
| A04 Insecure Design | Mitigated | Idempotency (ADR-0002), versioned full-state feed (ADR-0001), fixed tournaments. |
| A05 Security Misconfiguration | Mitigated | Fail-fast settings (T26); no debug output in errors (T14). |
| A06 Vulnerable Components | Out of feature scope | No new runtime dependencies expected; checked in plan. |
| A07 Identification and Authentication Failures | Accepted risk | Stub authentication (T3, T4); single seam to replace. |
| A08 Software and Data Integrity Failures | Mitigated | Client validates every message and orders by `seq` (T11, T12). |
| A09 Security Logging and Monitoring Failures | Partial | Ignored/invalid feed messages logged; accepted-trade logging recommended for plan (T13). |
| A10 SSRF | N/A | Server makes no outbound requests (price service is a local mock). |

## Residual risks for the plan

- Real authentication, including origin checks on the feed handshake once identity is a real credential (cross-site WebSocket hijacking is moot with the stub, not with real auth).
- Idempotency record expiry and per-identity caps on participants (T17).
- Accepted-trade logging (T13).
- Multi-instance consistency of cash checks and of `seq` (T7; Scaling notes).
