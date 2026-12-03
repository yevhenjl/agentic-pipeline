# 06: Web: the Alerts page — server-rendered list, create form, cancel, toasts

**What to build:** A signed-in user opens `/alerts` and sees their alerts already in the server-rendered HTML (or a "Could not load alerts" banner when the API is down), creates alerts through a form validated by the shared schema with a retry-safe idempotency key, cancels active alerts, and sees errors as a form line or a toast. The toast system (8 s, 3 visible, "+N more") is built here and used for cancel errors; trigger toasts and live updates come in ticket 07. The page follows the plan's UI contract exactly.

**Spec refs:** US3, FR-037, FR-043, FR-044, FR-045, FR-046, FR-047, FR-048, D30, D36, D37, D38, R9, R10, R13, T12, data-model.md#Web page state (client reducer), contracts/http-api.md

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] Server Component fetches the snapshot for the cookie's user with a 5 s timeout; tests of the fetch helper: success, timeout, refused, invalid body → `null`; the page with `null` shows the banner, an empty list and indicator `reconnecting`.
- [ ] Form: submit validates with `CreateAlertBody`; field errors next to fields with `aria-describedby`; server 422 issues mapped by `path`; other errors as one line using the plan's message map; submit disabled while in flight; after 201 the form clears and the returned alert is added once (a later duplicate by id is ignored).
- [ ] Idempotency-key policy tests: 32 lowercase hex from `crypto.getRandomValues`; new key on any field change and after 2xx/4xx; same key reused after 5xx, timeout, network error.
- [ ] List: columns and order per UI contract; ↑ / ↓; triggered rows show triggered price and time; Cancel only on active rows; "No alerts yet" when empty; row key = alert id.
- [ ] `formatTime` tests: `HH:mm:ss` in the given zone; date added when not today; midnight boundary.
- [ ] Cancel: status changes only after 200 (no optimistic update); 409/404/5xx → toast with the mapped message.
- [ ] Toast queue tests with an injected clock: each lasts 8 s; at most 3 visible; "+N more" counts the rest; expiring ones reveal queued ones.
- [ ] Note and user id rendered as text only (`<img src=x onerror=…>` note shows literally; no `dangerouslySetInnerHTML`).
- [ ] Every timer is cleared on unmount.
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
