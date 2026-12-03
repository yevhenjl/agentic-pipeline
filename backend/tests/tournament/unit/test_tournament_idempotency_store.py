from decimal import Decimal

from tournament.domain.idempotency import Conflict, IdempotencyStore, Replay

SCOPE = ("demo", "alice")
BODY = {"trade_id": "trade-1"}


def fingerprint(qty: str, symbol: str = "BTCUSDT", side: str = "buy") -> tuple[str, str, Decimal]:
    return (symbol, side, Decimal(qty).normalize())


def test_unknown_key_is_not_found() -> None:
    assert IdempotencyStore().lookup(SCOPE, "key-00001", fingerprint("0.1")) is None


def test_same_key_and_fingerprint_replays_the_stored_outcome() -> None:
    store = IdempotencyStore()
    store.store(SCOPE, "key-00001", fingerprint("0.1"), 201, BODY)
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.1")) == Replay(201, BODY)


def test_equivalent_decimal_spellings_share_a_fingerprint() -> None:
    store = IdempotencyStore()
    store.store(SCOPE, "key-00001", fingerprint("0.10"), 201, BODY)
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.1")) == Replay(201, BODY)
    store.store(SCOPE, "key-00002", fingerprint("10"), 201, BODY)
    assert store.lookup(SCOPE, "key-00002", fingerprint("10.00")) == Replay(201, BODY)


def test_same_key_with_a_different_fingerprint_conflicts() -> None:
    store = IdempotencyStore()
    store.store(SCOPE, "key-00001", fingerprint("0.1"), 201, BODY)
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.2")) == Conflict()
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.1", side="sell")) == Conflict()
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.1", symbol="ETHUSDT")) == Conflict()


def test_keys_are_scoped_per_tournament_and_user() -> None:
    store = IdempotencyStore()
    store.store(SCOPE, "key-00001", fingerprint("0.1"), 201, BODY)
    assert store.lookup(("demo", "bob"), "key-00001", fingerprint("0.1")) is None
    assert store.lookup(("other", "alice"), "key-00001", fingerprint("0.1")) is None


def test_stored_rejection_is_replayed_with_its_status() -> None:
    store = IdempotencyStore()
    rejection = {"code": "insufficient_cash", "detail": "not enough cash for this trade"}
    store.store(SCOPE, "key-00001", fingerprint("9"), 400, rejection)
    assert store.lookup(SCOPE, "key-00001", fingerprint("9")) == Replay(400, rejection)


def test_stored_body_is_not_changed_by_later_mutation_of_the_original() -> None:
    store = IdempotencyStore()
    body = {"trade_id": "trade-1"}
    store.store(SCOPE, "key-00001", fingerprint("0.1"), 201, body)
    body["trade_id"] = "changed"
    assert store.lookup(SCOPE, "key-00001", fingerprint("0.1")) == Replay(201, BODY)
