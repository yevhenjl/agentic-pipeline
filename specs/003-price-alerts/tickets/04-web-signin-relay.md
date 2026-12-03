# 04: Web: sign in and relay requests to the alerts API

**What to build:** On the web origin a user signs in by typing a user id; the identity lives only in an httpOnly cookie. Every `/api/alerts…` request is relayed to the alerts API with `X-User-Id` taken from that cookie, never from the browser, with fixed timeouts and error mapping. Nothing else (in particular `/__test/*`) is reachable through the web app. The stream relay comes in ticket 07; this ticket builds the shared relay factory and the REST routes.

**Spec refs:** US2, FR-001, FR-002, FR-003, FR-035, D1, D2, D28, ADR-0005, R9, R10, T1, T3, T5, T16, T17, contracts/http-api.md

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Sign-in Server Action: `alice_1-x` sets cookie `uid` with `HttpOnly`, `SameSite=Lax`, `Path=/`; `a b`, empty and 65 chars → field error, no cookie.
- [ ] `/alerts` without a valid cookie renders the "Sign in" form (UI contract names); `proxy.ts` deletes an invalid `uid` cookie on `/alerts` and `/api/alerts/*` responses.
- [ ] Relay factory (`createRelay({fetch, baseUrl, timeoutMs})`) tests with a fake `fetch`: browser `X-User-Id` dropped; header set from a valid cookie only; no header for missing/invalid cookie; `Idempotency-Key`, `Content-Type`, `Last-Event-ID` forwarded; cookies and other headers not forwarded; body forwarded raw.
- [ ] Upstream status, `Content-Type`, `Retry-After` and body pass through unchanged (201, 401, 409, 413, 422, 429 examples).
- [ ] No response headers within 5 s → `504 {"code":"upstream_timeout"}`; refused/reset → `502 {"code":"upstream_unavailable"}`; bodies contain no upstream address or stack.
- [ ] Routes: `GET`/`POST /api/alerts`, `DELETE /api/alerts/[id]`; `ALERTS_API_URL` default `http://127.0.0.1:4000`; `/api/__test/ticks` and path-traversal variants → 404.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
