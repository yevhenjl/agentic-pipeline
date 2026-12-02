from datetime import timedelta

from challenges.domain.rate_limiter import RateDecision, TokenBucketLimiter


def test_new_key_starts_with_a_full_bucket(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=3, refill_per_second=1)
    assert [limiter.acquire("k", fixed_now).allowed for _ in range(3)] == [True, True, True]


def test_empty_bucket_denies_with_retry_after(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=2, refill_per_second=1)
    limiter.acquire("k", fixed_now)
    limiter.acquire("k", fixed_now)
    assert limiter.acquire("k", fixed_now) == RateDecision(allowed=False, retry_after_seconds=1)


def test_bucket_refills_over_time(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_second=2)
    assert limiter.acquire("k", fixed_now).allowed
    assert not limiter.acquire("k", fixed_now).allowed
    assert limiter.acquire("k", fixed_now + timedelta(seconds=0.5)).allowed


def test_refill_is_capped_at_capacity(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=2, refill_per_second=10)
    later = fixed_now + timedelta(hours=1)
    results = [limiter.acquire("k", later).allowed for _ in range(3)]
    assert results == [True, True, False]


def test_keys_have_independent_buckets(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_second=1)
    assert limiter.acquire("a", fixed_now).allowed
    assert limiter.acquire("b", fixed_now).allowed
    assert not limiter.acquire("a", fixed_now).allowed


def test_retry_after_is_rounded_up_to_whole_seconds(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_second=0.4)
    limiter.acquire("k", fixed_now)
    # One token needs 2.5 s at 0.4 tokens/s; Retry-After must not under-promise.
    assert limiter.acquire("k", fixed_now).retry_after_seconds == 3


def test_denied_attempt_does_not_consume_partial_tokens(fixed_now) -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_second=1)
    limiter.acquire("k", fixed_now)
    limiter.acquire("k", fixed_now + timedelta(seconds=0.5))
    assert limiter.acquire("k", fixed_now + timedelta(seconds=1)).allowed
