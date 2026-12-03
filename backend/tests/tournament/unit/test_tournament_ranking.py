from decimal import Decimal

from tournament.domain.ranking import LeaderboardBook, RankedEntry, rank
from tournament.domain.trading import Participant

PRICES = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}


def cash(amount: str) -> Participant:
    return Participant(Decimal(amount))


def entries(book: LeaderboardBook, limit: int = 100) -> list[tuple[int, str, str]]:
    return [(e.rank, e.user_id, e.pnl_pct) for e in book.top(limit)]


# --- equity and PnL (FR-017) ---


def test_worked_example_cash_plus_position_at_a_new_price() -> None:
    trader = Participant(Decimal("5150"), {"BTCUSDT": Decimal("0.05")})
    prices = {**PRICES, "BTCUSDT": Decimal("97970")}
    (entry,) = rank({"alice": trader}, prices)
    assert entry == RankedEntry(1, "alice", "0.49", Decimal("0.485"))


def test_equity_sums_every_position_at_its_own_price() -> None:
    holder = Participant(Decimal("0"), {"BTCUSDT": Decimal("0.1"), "ETHUSDT": Decimal("1")})
    (entry,) = rank({"alice": holder}, PRICES)
    # 9700 + 3500 = 13200 -> +32 %
    assert entry.exact == Decimal("32")
    assert entry.pnl_pct == "32.00"


def test_loss_is_negative_and_exact_value_is_not_rounded() -> None:
    (entry,) = rank({"alice": cash("9950.003")}, PRICES)
    assert entry.exact == Decimal("-0.49997")
    assert entry.pnl_pct == "-0.50"


# --- competition ranking (FR-018) ---


def test_ties_share_a_rank_and_the_next_rank_skips() -> None:
    ranking = rank(
        {
            "d": cash("10100"),
            "c": cash("10300"),
            "b": cash("10300"),
            "a": cash("10500"),
        },
        PRICES,
    )
    assert [(e.rank, e.user_id) for e in ranking] == [(1, "a"), (2, "b"), (2, "c"), (4, "d")]


def test_ties_are_ordered_by_user_id_ascending() -> None:
    ranking = rank({"zed": cash("10000"), "amy": cash("10000"), "Bob": cash("10000")}, PRICES)
    assert [e.user_id for e in ranking] == ["Bob", "amy", "zed"]
    assert [e.rank for e in ranking] == [1, 1, 1]


def test_rank_uses_the_exact_value_not_the_rounded_text() -> None:
    ranking = rank({"a": cash("10000.1"), "b": cash("10000.4")}, PRICES)
    assert [(e.rank, e.user_id, e.pnl_pct) for e in ranking] == [
        (1, "b", "0.00"),
        (2, "a", "0.00"),
    ]
    assert ranking[0].exact == Decimal("0.004")
    assert ranking[1].exact == Decimal("0.001")


def test_exactly_equal_pnl_with_different_cash_and_positions_ties() -> None:
    a = Participant(Decimal("5150"), {"BTCUSDT": Decimal("0.05"), "ETHUSDT": Decimal(0)})
    b = Participant(Decimal("10000"))
    c = Participant(Decimal("6500"), {"BTCUSDT": Decimal("0")})
    ranking = rank({"a": a, "b": b, "c": c}, PRICES)
    assert [(e.rank, e.user_id) for e in ranking] == [(1, "a"), (1, "b"), (3, "c")]


def test_rank_of_nobody_is_empty() -> None:
    assert rank({}, PRICES) == ()


# --- LeaderboardBook: cache and seq (FR-020) ---


def test_new_book_has_seq_zero_and_no_entries() -> None:
    book = LeaderboardBook("demo")
    assert book.seq == 0
    assert book.top(20) == ()
    assert book.standing("alice") is None


def test_tick_with_no_participants_keeps_seq_zero() -> None:
    book = LeaderboardBook("demo")
    book.tick(PRICES)
    assert book.seq == 0


def test_reads_never_recompute_between_ticks() -> None:
    book = LeaderboardBook("demo")
    book.participants["alice"] = cash("10100")
    book.tick(PRICES)
    book.participants["bob"] = cash("10500")
    assert entries(book) == [(1, "alice", "1.00")]
    assert book.standing("bob") is None
    assert book.seq == 1
    book.tick(PRICES)
    assert entries(book) == [(1, "bob", "5.00"), (2, "alice", "1.00")]
    assert book.seq == 2


def test_seq_increases_by_one_when_a_participant_appears() -> None:
    book = LeaderboardBook("demo")
    book.participants["alice"] = cash("10000")
    book.tick(PRICES)
    assert book.seq == 1
    book.participants["bob"] = cash("10000")
    book.tick(PRICES)
    assert book.seq == 2


def test_seq_stays_when_nothing_displayed_changed() -> None:
    book = LeaderboardBook("demo")
    book.participants["alice"] = cash("10100")
    book.tick(PRICES)
    book.tick(PRICES)
    book.tick(PRICES)
    assert book.seq == 1


def test_seq_stays_when_only_the_exact_pnl_changed_below_the_displayed_precision() -> None:
    book = LeaderboardBook("demo")
    book.participants["alice"] = cash("10100.001")
    book.tick(PRICES)
    book.participants["alice"] = cash("10100.002")
    book.tick(PRICES)
    assert book.seq == 1
    assert book.top(1)[0].exact == Decimal("1.00002")


def test_seq_increases_when_a_rounded_pnl_changes() -> None:
    book = LeaderboardBook("demo")
    book.participants["alice"] = cash("10100")
    book.tick(PRICES)
    book.participants["alice"] = cash("10101")
    book.tick(PRICES)
    assert book.seq == 2
    assert entries(book) == [(1, "alice", "1.01")]


def test_seq_increases_when_only_a_rank_changes() -> None:
    book = LeaderboardBook("demo")
    book.participants["a"] = cash("10000.4")
    book.participants["b"] = cash("10000.1")
    book.tick(PRICES)
    assert entries(book) == [(1, "a", "0.00"), (2, "b", "0.00")]
    book.participants["a"] = cash("10000.1")
    book.participants["b"] = cash("10000.4")
    book.tick(PRICES)
    assert entries(book) == [(1, "b", "0.00"), (2, "a", "0.00")]
    assert book.seq == 2


def test_prices_drive_the_ranking_on_tick() -> None:
    book = LeaderboardBook("demo")
    book.participants["btc"] = Participant(Decimal("0"), {"BTCUSDT": Decimal("0.1")})
    book.participants["eth"] = Participant(Decimal("0"), {"ETHUSDT": Decimal("2")})
    book.tick(PRICES)  # btc 9700, eth 7000
    assert [e.user_id for e in book.top(10)] == ["btc", "eth"]
    book.tick({**PRICES, "ETHUSDT": Decimal("5000")})  # eth 10000
    assert [e.user_id for e in book.top(10)] == ["eth", "btc"]
    assert book.seq == 2


# --- top and standing ---


def test_top_cuts_by_position_even_inside_a_tie() -> None:
    book = LeaderboardBook("demo")
    for user in ("a", "b", "c"):
        book.participants[user] = cash("10000")
    book.tick(PRICES)
    assert entries(book, 2) == [(1, "a", "0.00"), (1, "b", "0.00")]
    assert entries(book, 1) == [(1, "a", "0.00")]


def test_top_returns_everything_when_limit_exceeds_participants() -> None:
    book = LeaderboardBook("demo")
    book.participants["a"] = cash("10000")
    book.tick(PRICES)
    assert len(book.top(100)) == 1


def test_standing_is_the_users_own_entry_with_its_competition_rank() -> None:
    book = LeaderboardBook("demo")
    book.participants["a"] = cash("10500")
    book.participants["b"] = cash("10100")
    book.participants["c"] = cash("10100")
    book.tick(PRICES)
    standing = book.standing("c")
    assert standing is not None
    assert (standing.rank, standing.user_id, standing.pnl_pct) == (2, "c", "1.00")
    assert book.standing("nobody") is None
