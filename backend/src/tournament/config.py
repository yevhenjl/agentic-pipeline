"""Constants and startup settings of the tournament app (D3, D4, D14)."""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal

ENV_RATE_LIMIT_CAPACITY = "TOURNAMENT_RATE_LIMIT_CAPACITY"
ENV_RATE_LIMIT_REFILL_PER_SECOND = "TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND"
ENV_SEED_DEMO = "TOURNAMENT_SEED_DEMO"

TOURNAMENTS = ("demo",)
START_PRICES = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}
PRICE_TICK_S = 0.1
LEADERBOARD_TICK_S = 0.5
FEED_TOP = 20
MAX_CONNECTIONS = 1000
MAX_CLIENT_MESSAGE_BYTES = 4096

_INTEGER = re.compile(r"[0-9]+")


@dataclass(frozen=True, slots=True)
class Settings:
    rate_limit_capacity: int = 10
    # Tokens are not money, so a float rate is allowed (constitution I).
    rate_limit_refill_per_second: float = 5.0
    seed_demo: bool = False

    @classmethod
    def from_env(cls, env: Mapping[str, str]) -> Settings:
        """Read overrides from the environment; unset variables keep defaults (FR-003).

        Any invalid value raises ValueError naming the variable, so startup fails fast.
        """
        defaults = cls()
        return cls(
            rate_limit_capacity=_read_capacity(env, defaults.rate_limit_capacity),
            rate_limit_refill_per_second=_read_refill(env, defaults.rate_limit_refill_per_second),
            seed_demo=_read_seed(env, defaults.seed_demo),
        )


def _read_capacity(env: Mapping[str, str], default: int) -> int:
    raw = env.get(ENV_RATE_LIMIT_CAPACITY)
    if raw is None:
        return default
    if _INTEGER.fullmatch(raw) is None or int(raw) < 1:
        raise ValueError(f"{ENV_RATE_LIMIT_CAPACITY} must be an integer >= 1, got {raw!r}")
    return int(raw)


def _read_refill(env: Mapping[str, str], default: float) -> float:
    raw = env.get(ENV_RATE_LIMIT_REFILL_PER_SECOND)
    if raw is None:
        return default
    try:
        value = float(raw)
    except ValueError:
        value = math.nan
    if not math.isfinite(value) or value <= 0:
        raise ValueError(
            f"{ENV_RATE_LIMIT_REFILL_PER_SECOND} must be a finite number > 0, got {raw!r}"
        )
    return value


def _read_seed(env: Mapping[str, str], default: bool) -> bool:
    raw = env.get(ENV_SEED_DEMO)
    if raw is None:
        return default
    if raw not in ("0", "1"):
        raise ValueError(f'{ENV_SEED_DEMO} must be "0" or "1", got {raw!r}')
    return raw == "1"
