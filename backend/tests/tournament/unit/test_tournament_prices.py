import random
from decimal import Decimal

from tournament.domain.prices import PriceWalk

START = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}


class ScriptedRandom(random.Random):
    """Returns the scripted integers from randint, in order, and records the bounds asked for."""

    def __init__(self, values: list[int]) -> None:
        super().__init__(0)
        self.values = list(values)
        self.bounds: list[tuple[int, int]] = []

    def randint(self, a: int, b: int) -> int:
        self.bounds.append((a, b))
        return self.values.pop(0)


def test_prices_start_at_the_configured_values() -> None:
    walk = PriceWalk(START, random.Random(1))
    assert walk.current("BTCUSDT") == Decimal("97000")
    assert walk.current("ETHUSDT") == Decimal("3500")


def test_tick_moves_up_by_at_most_0_02_percent() -> None:
    rng = ScriptedRandom([2000, 2000])
    walk = PriceWalk(START, rng)
    walk.tick()
    assert walk.current("BTCUSDT") == Decimal("97019.40")
    assert walk.current("ETHUSDT") == Decimal("3500.70")
    assert rng.bounds == [(-2000, 2000), (-2000, 2000)]


def test_tick_moves_down_by_at_most_0_02_percent() -> None:
    walk = PriceWalk(START, ScriptedRandom([-2000, -2000]))
    walk.tick()
    assert walk.current("BTCUSDT") == Decimal("96980.60")
    assert walk.current("ETHUSDT") == Decimal("3499.30")


def test_zero_move_keeps_the_price() -> None:
    walk = PriceWalk(START, ScriptedRandom([0, 0]))
    walk.tick()
    assert walk.current("BTCUSDT") == Decimal("97000")


def test_rounding_to_cents_is_half_even() -> None:
    # 50000 * (1 + k / 1e7): k=1 gives the tie 50000.005 -> .00, k=3 the tie 50000.015 -> .02
    walk = PriceWalk({"X": Decimal("50000")}, ScriptedRandom([1]))
    walk.tick()
    assert walk.current("X") == Decimal("50000.00")
    walk = PriceWalk({"X": Decimal("50000")}, ScriptedRandom([3]))
    walk.tick()
    assert walk.current("X") == Decimal("50000.02")


def test_price_is_a_decimal_with_two_places() -> None:
    walk = PriceWalk(START, random.Random(3))
    for _ in range(50):
        walk.tick()
    price = walk.current("BTCUSDT")
    assert isinstance(price, Decimal)
    assert price == price.quantize(Decimal("0.01"))


def test_every_step_stays_within_bounds_over_many_ticks() -> None:
    walk = PriceWalk(START, random.Random(7))
    previous = walk.current("BTCUSDT")
    for _ in range(500):
        walk.tick()
        current = walk.current("BTCUSDT")
        assert abs(current - previous) <= previous * Decimal("0.0002") + Decimal("0.005")
        previous = current


def test_same_seed_gives_the_same_series() -> None:
    first = PriceWalk(START, random.Random(42))
    second = PriceWalk(START, random.Random(42))
    for _ in range(20):
        first.tick()
        second.tick()
    assert first.current("BTCUSDT") == second.current("BTCUSDT")
    assert first.current("ETHUSDT") == second.current("ETHUSDT")


def test_different_seeds_diverge() -> None:
    first = PriceWalk(START, random.Random(1))
    second = PriceWalk(START, random.Random(2))
    for _ in range(20):
        first.tick()
        second.tick()
    assert first.current("BTCUSDT") != second.current("BTCUSDT")
