# Coding standards

The Standards axis of `/code-review` checks the diff against this file and `.specify/memory/constitution.md`. Rules marked **[hard]** are violations; the rest are judgement calls.

## Shared

- **[hard]** Money, prices, quantities and percentages that feed money are never binary floats. Python: `Decimal` built from strings. TypeScript: strings or integer minor units/ticks; convert to `number` only for display.
- **[hard]** Identity comes from authentication, never from the request body. Until auth exists, isolate the stub in one dependency (`get_current_user`) so it is easy to replace.
- **[hard]** Validate every input at the boundary (Pydantic models, typed WS message parsers). Unknown message types are ignored and logged, not crashed on.
- **[hard]** Time is injected (a clock function or parameter), so windows, throttling and backoff are testable without `sleep`.
- Domain logic is pure and has no I/O. HTTP, WebSocket and timers sit at the edges and call into it.
- If `GLOSSARY.md` exists and defines a term, names follow it, and the words under `_Avoid_` are not used. A missing `GLOSSARY.md`, or a term it does not define, is never a finding: the glossary grows lazily during `/grill-with-docs`.
- No speculative abstraction: in-memory first; scaling ideas go to `plan.md` → "Scaling notes".

## Python

- Type hints on all public functions; `ruff` clean.
- No bare `except`; no swallowed exceptions in background tasks: log them.
- Shared mutable state touched from async code is changed only in one place, and any `await` between read and write of that state is a review flag (race).
- Background tasks are started and stopped through FastAPI `lifespan`, not `on_event`.
- HTTP errors: 400 for business rule violations with a machine-readable `code`, 422 left to Pydantic.

## TypeScript / React

- `strict` on; no `any`; no non-null `!` unless the line above is `// oxlint-disable-next-line typescript/no-non-null-assertion -- <why it is safe>`.
- List keys are stable domain IDs (`user_id`, price level), never array indexes.
- Every effect that opens a socket, timer or subscription cleans it up on unmount.
- High-frequency feeds are buffered in a ref and flushed to state on a timer or `requestAnimationFrame`; never `setState` per message.
- Reconnect uses exponential backoff with a cap and re-fetches the snapshot after reconnecting.
- Components get data via a hook; the hook is tested without rendering the table.

## Tests

- Test names state the behaviour: `test_sell_more_than_position_is_rejected`.
- Each business rule from the spec has at least one test; each rejection path has one.
- Ties and boundaries are tested explicitly (equal PnL, exactly-at-target, empty book).
- **[hard]** A request body the client builds for its own API is tested against the server's schema for that endpoint (the shared contract), including the case with every optional field left empty. A test that only mocks `fetch` and checks the client's own expectations does not count.
