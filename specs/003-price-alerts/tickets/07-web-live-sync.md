# 07: Web: live updates, trigger toasts and recovery after disconnect

**What to build:** While `/alerts` is open the page follows the user's alert events and prices over the relayed stream: rows change status live (also changes from another tab), every trigger (live, replayed or discovered after a resync) shows a toast, the current price of the selected symbol is shown next to the form, and the connection indicator tells `connecting` / `live` / `reconnecting`. After any break the page reconnects with capped, jittered backoff and ends up equal to the server. Builds the stream relay route on the relay factory from ticket 04.

**Spec refs:** US4, FR-036, FR-038, FR-039, FR-040, FR-041, FR-042, FR-046, FR-048, D29, D31, D32, D33, D34, D35, D38, ADR-0003, R9, R11, T12, T13, T23, contracts/sse-stream.md, data-model.md#Web page state (client reducer)

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] Stream relay `GET /api/alerts/stream`: forwards `Last-Event-ID`; 504 when no headers within 5 s, 502 when refused; body passed through without buffering (test: chunks arrive before the upstream ends); browser abort aborts upstream; upstream end ends the response.
- [ ] `decodeSse` tests: multi-frame chunks, frames split across chunks, comments, `\r\n`, `event` without `data` (`resync`).
- [ ] `parseStreamEvent` never throws: unknown type → ignored + logged; invalid `price` → dropped; invalid alert event or other epoch without `resync` → gap.
- [ ] Reducer tests: created/cancelled/triggered by id; `seq` ≤ last applied (same epoch) ignored; resync → refetch → replace list and continue from its `lastEventId`; retention applied after each event; toast for every `alert.triggered` (live and replayed) and for every alert active locally that is triggered in a resync snapshot.
- [ ] `syncMachine` tests with injected random and timers: first connect uses the snapshot's `lastEventId`; delays `min(10000, 500·2^attempt)·(0.8+0.4·r)` for r = 0 and r = 1 up to the cap; reset only after ≥ 5 s open (4.9 s keeps growing); 30 s without bytes closes and reconnects; snapshot unanswered in 5 s → failed, retried with the same backoff; SSR failure → `reconnecting` + snapshot fetch before the stream.
- [ ] Indicator: `connecting` first, `live` only when the stream is open and no resync snapshot is pending, `reconnecting` otherwise; list dimmed (`data-stale`) while not live.
- [ ] Prices: buffered in a ref and flushed at most every 250 ms (no `setState` per `price`); shows the server string unchanged or `—`; alert events applied immediately.
- [ ] `useAlertsSync` tested without rendering the page; every stream, timer and subscription released on unmount.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
