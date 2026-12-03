# Threat Model: Price Alerts

**Feature**: [spec.md](./spec.md) · **Created**: 2026-12-03 · **Scope**: sign-in stub, web app relay, alert create / list / cancel, alert engine, price service mock (incl. test tick entry point), event stream, Alerts page.

Decision IDs refer to `.ai/tasks/T-004.decisions.md`; FR IDs to `spec.md`; ADRs to `docs/adr/`.

## Assets

| ID | Asset | Why it matters |
|----|-------|----------------|
| AS1 | User's alerts (levels, notes, statuses) | Private to the user; notes are free text. |
| AS2 | Trigger notifications (`alert.triggered` events and toasts) | The feature's promise: notified exactly once, missed ones still delivered. |
| AS3 | User identity (cookie `uid` → `X-User-Id`) | Decides whose alerts are read and changed. |
| AS4 | Price ticks and last prices | Decide when alerts trigger and which levels are accepted. |
| AS5 | Idempotency records | Guarantee that a retried create acts at most once. |
| AS6 | Event journal and event ids | Ordering and replay; a wrong id silently skips events. |
| AS7 | Service availability (memory, CPU, connections, event loop) | Single in-memory process; exhaustion stops everyone. |
| AS8 | Alerts page state in the browser | What the user sees; must not be corrupted or used to inject markup. |

## Trust boundaries

- Browser → web app (page, sign-in action, relay routes for REST and stream).
- Web app → alerts API on loopback (identity header set by the relay).
- Any local process → alerts API port (bypasses the relay).
- Test harness → test tick entry point (manual mode only).
- Alerts API → browser (list responses and stream events parsed by the page).
- Process environment → settings at startup (price mode, alerts API address).

## STRIDE

| # | STRIDE | Asset | Threat | Mitigation | Test |
|---|--------|-------|--------|------------|------|
| T1 | Spoofing | AS3, AS1 | Browser sends its own `X-User-Id` through the relay to act as another user. | The relay drops the browser's header and sets it from the cookie only (FR-003) [D2, ADR-0005]. | Request through the relay with cookie `alice` and header `X-User-Id: bob` → acts as `alice`; without cookie and with header → 401. |
| T2 | Spoofing | AS3 | Missing or malformed identity reaches the alerts API. | One guard, regex `^[A-Za-z0-9_-]{1,64}$`, `401 unauthenticated` before any effect (FR-004) [D3]. | No header, empty, `a b`, 65 chars, `alice;` → 401 on POST, GET, DELETE, stream; state unchanged. |
| T3 | Spoofing | AS3, AS1 | Anyone can "sign in as" any user id (stub identity). | **Accepted risk**: mock authentication is out of scope; cookie content and guard are the single replacement points (ADR-0005). Malformed ids refused; invalid cookie deleted (FR-002). | Sign-in with `a b` → field error, no cookie; request with invalid cookie → cookie cleared, form shown. |
| T4 | Spoofing | AS3, AS4 | A local process calls the alerts API directly with any `X-User-Id`, or injects ticks. | API listens on loopback only (FR-001); test tick entry point exists only in manual mode (FR-029). **Accepted risk** for local processes on the same host. | API bound address is loopback (startup test of configured host); in random mode `POST /__test/ticks` → 404. |
| T5 | Spoofing | AS3 | Cross-site request from another origin uses the victim's cookie (CSRF) to create or cancel alerts. | `SameSite=Lax` cookie is not sent on cross-site `POST`/`DELETE`; creation also requires an `Idempotency-Key` header, which a simple cross-site form cannot set (FR-002, FR-016). | Cookie attributes asserted (`HttpOnly`, `SameSite=Lax`); POST without `Idempotency-Key` → 400, nothing created. |
| T6 | Tampering | AS1 | Malformed levels (JSON number, exponent, zero, negative, >8 decimals, >12 integer digits, leading zeros) bypass checks or break comparison. | Strict string regex, value > 0, exact scaled-integer comparison, no binary floats (FR-008, FR-011) [D5, D7, constitution I]. | `1e5`, `0`, `-1`, `01`, `1.123456789`, `1000000000000`, `100000` as number → 422; `999999999999.99999999` accepted and compared exactly. |
| T7 | Tampering | AS1, AS5 | Retry or replay with the same key creates duplicates or returns an old success for a different alert. | Mandatory key bound to the normalised body; mismatch → 409; only domain outcomes stored (FR-016, FR-017) [D11, ADR-0002]. | Same request ×2 → one alert, identical responses; same key, other level → 409; `"100000.0"` vs `"100000"` → replay. |
| T8 | Tampering | AS5 | One user's key blocks another user's request. | Keys scoped per user (FR-016). | `alice` and `bob` use the same key → both created. |
| T9 | Tampering | AS1, AS2 | Cancel or read another user's alert by guessing its id. | Per-user lookup; foreign or unknown id → 404 (no existence leak); UUID v4 ids (FR-020) [D14]. | `bob` cancels `alice`'s id → 404, alert unchanged; unknown UUID → 404; `123` → 422. |
| T10 | Tampering | AS4, AS2 | Malformed, stale or reordered ticks trigger alerts wrongly. | Tick schema validation and strictly increasing time per symbol; invalid ticks dropped and logged (FR-028) [D21]. | Tick with equal or earlier `ts`, `XRPUSDT`, price `"0"`, `"1e5"`, bad `ts` → dropped, no alert triggered, log entry. |
| T11 | Tampering | AS2 | Race between cancel and a crossing tick yields both a trigger and a cancel, or a double trigger. | Single event loop; check and update with no suspension point between them; terminal statuses (FR-009, FR-021, FR-024) [D14, D17]. | Cancel and crossing tick in both orders → exactly one terminal status and exactly one event. |
| T12 | Tampering | AS8 | Malicious or buggy stream / list data crashes the page or injects markup. | Never-throwing parser; strict schemas; invalid events dropped or treated as a gap; text rendered as text only (FR-040, FR-047) [D33, D38]. | Non-JSON data, unknown type, `price` `"abc"`, alert with `status: "x"`, note `<img src=x onerror=alert(1)>` → no throw, note shown literally, no script executes. |
| T13 | Tampering | AS6, AS8 | Duplicate, stale, or other-run events roll the list back or skip events. | Ignore `seq` ≤ last applied in the same epoch; another epoch without `resync` → gap → refetch (FR-038, FR-040) [D31, D33, ADR-0003]. | Replayed duplicate → ignored; event of epoch B while on epoch A → list refetched. |
| T14 | Repudiation | AS1, AS2 | No record of who created/cancelled what or which tick triggered what. | Alert keeps `createdAt`, `cancelledAt`, `triggeredAt`, `triggeredPrice`; every change is a journal event with id. Dropped ticks and rejected stream messages are logged (FR-028, FR-040). Structured write logging is recommended for the plan. | Triggered alert carries tick price and time; dropped tick produces a log entry. |
| T15 | Info disclosure | AS1, AS2 | User receives another user's alert events on the stream. | Events are routed per user; ids are per user, not global (FR-030, FR-031) [D23, ADR-0003]. | `alice` and `bob` streams open; `bob` creates/cancels/triggers → `alice` receives none of them, only `price`. |
| T16 | Info disclosure | AS1, AS7 | Error responses leak internals (stack traces, upstream addresses). | Fixed error bodies `{code, detail}`; relay maps upstream failures to `502`/`504` without details (FR-013, FR-035). | Force an internal error and an unreachable upstream → bodies contain only `code`/`detail`, no stack or host. |
| T17 | Info disclosure | AS4 | Test tick entry point reachable from the browser. | Not relayed by the web app in any mode; registered only in manual mode (FR-029) [D22]. | `POST /api/alerts/../__test/ticks` and similar through the web app → 404; random mode direct call → 404. |
| T18 | DoS | AS7 | Flood of creates or cancels. | Per-user token bucket (10, 5/s) on writes; retries consume tokens (FR-018) [D12]. | 11 writes at one instant → 11th `429` with `Retry-After`. |
| T19 | DoS | AS7 | Unbounded growth of alerts, idempotency records or journal per user. | 20 active, 100 inactive, 100 keys, 200 events per user (FR-015, FR-016, FR-023, FR-031). | Fill each bound + 1 → oldest evicted or request rejected; counts stay at the bound. |
| T20 | DoS | AS7 | Many open streams or slow readers exhaust connections and memory. | ≤ 5 streams per user (`429 too_many_streams`); close connection above 1 MiB unsent; heartbeat 10 s; relay does not buffer (FR-034, FR-036) [D27, D29]. | 6th stream → 429; simulated stalled reader closed above 1 MiB. |
| T21 | DoS | AS7 | Large bodies or oversized notes. | Body ≤ 4 KiB → else 413; note ≤ 140 chars (FR-011, FR-012). | 5 KiB body → 413; 141-char note → 422. |
| T22 | DoS | AS7 | Many alerts per symbol make tick processing linear and stall the event loop. | Two heaps per symbol, O(log n + k) per tick (FR-025) [D18, ADR-0004]; total active alerts bounded by 20 per user. | Operation-count test at 10 000 active alerts per symbol. |
| T23 | DoS | AS7, AS8 | Upstream outage turns clients into a retry storm. | Capped exponential backoff with ±20% jitter, reset only after 5 s healthy; 5 s timeouts on relay and snapshot (FR-035, FR-037, FR-039) [D28, D32]. | With API down: delays follow 0.4–0.6, 0.8–1.2, … ≤ 12 s with injected random and timers. |
| T24 | Elevation | AS4, AS7 | Misconfigured price mode enables test injection in a demo run, or startup with an unknown mode. | Exactly `random`/`manual`; anything else stops startup (FR-029) [D22]. | `ALERTS_PRICE_MODE=Manual`, `""`, `test` → startup fails naming the setting. |

## OWASP Top 10 (2021) review

| Category | Status | Notes |
|----------|--------|-------|
| A01 Broken Access Control | Mitigated / accepted | T1, T9, T15, T17 mitigated; T3, T4 accepted with stub auth. |
| A02 Cryptographic Failures | N/A / partial | No secrets stored; idempotency keys from a cryptographic random source (FR-044); transport security is deployment's concern; cookie is not a credential while auth is a stub. |
| A03 Injection | Mitigated | Strict schemas on all inputs (T6, T10, T21); page renders text only (T12); no database, shell or templating of user input. |
| A04 Insecure Design | Mitigated | Idempotency (ADR-0002), journal with epoch ids (ADR-0003), creation-time level check (ADR-0004), single origin (ADR-0005). |
| A05 Security Misconfiguration | Mitigated | Fail-fast price mode (T24); API on loopback (T4); no debug output in errors (T16); test endpoint only in manual mode (T17). |
| A06 Vulnerable Components | Out of feature scope | New runtime dependencies are listed and justified in the plan. |
| A07 Identification and Authentication Failures | Accepted risk | Stub identity (T3, T4); cookie `HttpOnly` + `SameSite=Lax` (T5); single guard to replace. |
| A08 Software and Data Integrity Failures | Mitigated | Page validates every message, orders by `seq`, resyncs on gap (T12, T13); ticks validated (T10). |
| A09 Security Logging and Monitoring Failures | Partial | Dropped ticks and rejected stream messages logged; structured logging of writes recommended for the plan (T14). |
| A10 SSRF | Mitigated | The relay's upstream address comes from configuration only; request paths are mapped to fixed alerts API routes, never to a user-supplied host (T17). |

## Residual risks for the plan

- Real authentication: signed/session cookie, CSRF tokens if `SameSite` is relaxed, origin checks on the stream.
- Direct access to the alerts API port by local processes (T4); mutual authentication between relay and API once it leaves loopback.
- Structured logging of writes and triggers (T14).
- Multi-instance: shared journal, epoch, idempotency records and tick fan-out; exactly-once trigger across instances (Scaling notes).
- Global (not per-user) limits on total streams and total alerts, since user ids are free to choose with the stub (T3 × T19/T20).
