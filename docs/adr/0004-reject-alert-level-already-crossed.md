---
status: proposed
---

# Alerts whose level is already crossed are rejected at creation

`POST /alerts` rejects a `crossing_up` alert whose level is not strictly above the symbol's last price, and a `crossing_down` alert whose level is not strictly below it (`400 level_already_crossed`; no price yet → `503 price_unavailable`). This keeps an invariant: every active crossing-up alert lies above the last price and every active crossing-down alert lies below it. The engine can then keep one min-heap (up) and one max-heap (down) per symbol and, on each price tick, pop from the top while the condition holds. That is O(log n + k) per tick with no scan, and cancellation is a lazy mark. Accepting such alerts (TradingView style: wait until price returns to the other side, then cross) would need a per-alert "armed" state and a second structure for disarmed alerts, and the user's intent behind "notify me when BTC rises above 90 000" while it trades at 97 000 is ambiguous anyway.

## Considered Options

- Accept and wait for a real crossing: extra state and structures; surprising for users who expect an immediate effect.
- Accept and trigger at once on the next tick: notifies about something the user can already see.

## Consequences

- A request can fail because the price moved while the user typed; the form shows the error and the user resubmits.
- A stored idempotent `level_already_crossed` response stays rejected even if the price later moves back (as in ADR-0002).
