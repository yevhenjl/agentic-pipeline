import random
from decimal import ROUND_DOWN, Decimal

from tournament.config import START_PRICES
from tournament.domain.ranking import LeaderboardBook
from tournament.domain.seeding import seed_demo


class ScriptedRandom(random.Random):
    """Returns the scripted integers from randint, in order."""

    def __init__(self, values: list[int]) -> None:
        super().__init__(0)
        self.values = list(values)
        self.bounds: list[tuple[int, int]] = []

    def randint(self, a: int, b: int) -> int:
        self.bounds.append((a, b))
        return self.values.pop(0)


def equity(book: LeaderboardBook, user: str) -> Decimal:
    p = book.participants[user]
    return p.cash + sum((q * START_PRICES[s] for s, q in p.positions.items()), Decimal(0))


def test_seeds_thirty_bots_and_the_demo_user() -> None:
    book = LeaderboardBook("demo")
    seed_demo(book, random.Random(7))
    bots = [f"bot-{i:02d}" for i in range(1, 31)]
    assert set(book.participants) == {*bots, "demo-user"}


def test_demo_user_has_cash_9950_and_no_positions() -> None:
    book = LeaderboardBook("demo")
    seed_demo(book, random.Random(7))
    user = book.participants["demo-user"]
    assert user.cash == Decimal("9950")
    assert all(q == 0 for q in user.positions.values())
    book.tick(START_PRICES)
    standing = book.standing("demo-user")
    assert standing is not None
    assert standing.pnl_pct == "-0.50"
    assert standing.exact == Decimal("-0.5")


def test_bot_equity_is_in_range_and_positions_are_valid_for_many_seeds() -> None:
    for seed in range(20):
        book = LeaderboardBook("demo")
        seed_demo(book, random.Random(seed))
        for user, p in book.participants.items():
            if user == "demo-user":
                continue
            assert Decimal("9800") <= equity(book, user) <= Decimal("10200")
            assert p.cash >= 0
            assert set(p.positions) <= set(START_PRICES)
            for qty in p.positions.values():
                assert qty >= 0
                assert qty == qty.quantize(Decimal("1e-8"))


def test_no_binary_floats_in_seeded_state() -> None:
    book = LeaderboardBook("demo")
    seed_demo(book, random.Random(3))
    for p in book.participants.values():
        assert isinstance(p.cash, Decimal)
        assert all(isinstance(q, Decimal) for q in p.positions.values())


def test_same_seed_gives_the_same_state() -> None:
    first, second = LeaderboardBook("demo"), LeaderboardBook("demo")
    seed_demo(first, random.Random(5))
    seed_demo(second, random.Random(5))
    assert first.participants == second.participants


def test_scripted_bot_split_between_the_two_symbols() -> None:
    # equity 10000.00, 50 % invested, half of it in BTC: 2500 USDT BTC + 2500 USDT ETH
    script = [1_000_000, 50, 50] * 30
    book = LeaderboardBook("demo")
    rng = ScriptedRandom(script)
    seed_demo(book, rng)
    bot = book.participants["bot-01"]
    assert rng.bounds[:3] == [(980_000, 1_020_000), (0, 100), (0, 100)]
    assert bot.positions["BTCUSDT"] == Decimal("0.02577319")  # 2500 / 97000 rounded down
    assert bot.positions["ETHUSDT"] == Decimal("0.71428571")  # 2500 / 3500 rounded down
    expected_cash = Decimal("10000") - Decimal("0.02577319") * 97000 - Decimal("0.71428571") * 3500
    assert bot.cash == expected_cash
    assert equity(book, "bot-01") == Decimal("10000")


def test_scripted_zero_investment_keeps_everything_in_cash() -> None:
    book = LeaderboardBook("demo")
    seed_demo(book, ScriptedRandom([980_000, 0, 40] * 30))
    bot = book.participants["bot-01"]
    assert bot.cash == Decimal("9800")
    assert all(q == 0 for q in bot.positions.values())


def test_scripted_full_investment_in_one_symbol() -> None:
    book = LeaderboardBook("demo")
    seed_demo(book, ScriptedRandom([1_020_000, 100, 100] * 30))
    bot = book.participants["bot-01"]
    expected = (Decimal("10200") / 97000).quantize(Decimal("1e-8"), rounding=ROUND_DOWN)
    assert bot.positions["BTCUSDT"] == expected
    assert bot.positions.get("ETHUSDT", Decimal(0)) == 0
    assert Decimal(0) <= bot.cash < Decimal("0.01")
