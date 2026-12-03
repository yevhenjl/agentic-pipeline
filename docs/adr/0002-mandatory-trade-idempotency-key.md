---
status: proposed
---

# Trade idempotency key is mandatory and replays stored domain rejections

Every `POST /tournaments/{id}/trades` must carry an `Idempotency-Key` (scoped per tournament and user); a request without one is refused. For a known key the server returns the stored response, including a stored domain rejection (`insufficient_cash`, `insufficient_position`, `unknown_symbol`): a retry after `insufficient_cash` stays rejected even if the price has since fallen, and a new attempt needs a new key. A trade moves money at a price that changes 10 times per second, so a retry that silently re-executes, or that executes at a different price than the first attempt was judged on, is worse than forcing the client to decide. Only domain outcomes are stored; transport-level refusals (401, 403, 404, 409, 422, 429, missing key) leave the key unused, so a client can fix and resend.

## Considered Options

- Optional key: clients that omit it get double execution on retry; constitution V asks for the key on any retryable write.
- Store only successful trades and re-run rejected ones: a retry of the same key could then succeed at a different price, so the key no longer pins one outcome.

## Consequences

- Clients must generate a key per user intent, not per HTTP attempt.
- The key store grows without bound until expiry is designed (plan → "Scaling notes").
