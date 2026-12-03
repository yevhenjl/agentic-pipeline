"""Demo seeding: bots and `demo-user` written straight into the book, no trades (FR-036, R14)."""

from __future__ import annotations

import random
from decimal import ROUND_DOWN, Decimal

from tournament.config import START_PRICES
from tournament.domain.ranking import LeaderboardBook
from tournament.domain.trading import Participant

BOT_COUNT = 30
DEMO_USER = "demo-user"
DEMO_USER_CASH = Decimal("9950")
_QTY_STEP = Decimal("1e-8")
_HUNDRED = Decimal(100)


def seed_demo(book: LeaderboardBook, rng: random.Random) -> None:
    """Per bot, three `randint` draws in order: equity, invested share, BTC share (in percent)."""
    btc_price, eth_price = START_PRICES["BTCUSDT"], START_PRICES["ETHUSDT"]
    for number in range(1, BOT_COUNT + 1):
        equity = Decimal(rng.randint(980_000, 1_020_000)) / _HUNDRED
        invested = equity * Decimal(rng.randint(0, 100)) / _HUNDRED
        in_btc = invested * Decimal(rng.randint(0, 100)) / _HUNDRED
        btc_qty = (in_btc / btc_price).quantize(_QTY_STEP, rounding=ROUND_DOWN)
        eth_qty = ((invested - in_btc) / eth_price).quantize(_QTY_STEP, rounding=ROUND_DOWN)
        cash = equity - btc_qty * btc_price - eth_qty * eth_price
        book.participants[f"bot-{number:02d}"] = Participant(
            cash, {"BTCUSDT": btc_qty, "ETHUSDT": eth_qty}
        )
    book.participants[DEMO_USER] = Participant(DEMO_USER_CASH)
