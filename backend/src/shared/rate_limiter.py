"""Token bucket rate limiter with injected time (D24, research R8).

Tokens and rates are not money, so floats are allowed here (constitution I).
"""

import math
from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True, slots=True)
class RateDecision:
    allowed: bool
    retry_after_seconds: int = 0


@dataclass(slots=True)
class _Bucket:
    tokens: float
    updated_at: datetime


class TokenBucketLimiter:
    def __init__(self, capacity: int, refill_per_second: float) -> None:
        if capacity < 1 or refill_per_second <= 0:
            raise ValueError("capacity must be >= 1 and refill_per_second > 0")
        self._capacity = capacity
        self._refill_per_second = refill_per_second
        self._buckets: dict[str, _Bucket] = {}

    def acquire(self, key: str, now: datetime) -> RateDecision:
        bucket = self._buckets.get(key)
        if bucket is None:
            bucket = self._buckets[key] = _Bucket(float(self._capacity), now)
        elapsed = max(0.0, (now - bucket.updated_at).total_seconds())
        bucket.tokens = min(self._capacity, bucket.tokens + elapsed * self._refill_per_second)
        bucket.updated_at = max(now, bucket.updated_at)
        if bucket.tokens >= 1:
            bucket.tokens -= 1
            return RateDecision(allowed=True)
        wait = math.ceil((1 - bucket.tokens) / self._refill_per_second)
        return RateDecision(allowed=False, retry_after_seconds=max(1, wait))
