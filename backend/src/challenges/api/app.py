"""FastAPI edge: identity, validation and time live here; domain logic stays in the engine."""

import logging
import os
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from challenges.api.deps import get_current_caller, get_current_user
from challenges.api.schemas import (
    ApiError,
    ChallengeOut,
    ErrorOut,
    EventIn,
    EventsResponse,
    RewardOut,
)
from challenges.config import RULES, Settings
from challenges.domain.engine import ChallengeEngine, Outcome
from challenges.domain.rate_limiter import TokenBucketLimiter
from challenges.domain.rules import parse_rules

logger = logging.getLogger("challenges")

Clock = Callable[[], datetime]


def create_app(
    engine: ChallengeEngine, limiter: TokenBucketLimiter, clock: Clock, settings: Settings
) -> FastAPI:
    app = FastAPI(title="Challenges engine")

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        body = ErrorOut(code=exc.code, detail=exc.detail).model_dump()
        return JSONResponse(status_code=exc.status_code, content=body, headers=exc.headers)

    # Handlers are `async def` with no await between reading and writing engine state,
    # so mutations are serialized on the event loop (plan: Request flow).
    @app.post(
        "/events",
        response_model=EventsResponse,
        responses={400: {"model": ErrorOut}, 429: {"model": ErrorOut}},
    )
    async def post_event(
        body: EventIn, caller: Annotated[str, Depends(get_current_caller)]
    ) -> EventsResponse:
        # Order: limiter -> future check -> engine (research R7). Rejections are not remembered.
        now = clock()
        decision = limiter.acquire(caller, now)
        if not decision.allowed:
            raise ApiError(
                429,
                "rate_limited",
                "too many event submissions",
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
        if body.ts > now + settings.future_tolerance:
            raise ApiError(400, "event_in_future", "event time is ahead of server time")
        result = engine.process(body.to_domain())
        if result.outcome is Outcome.IGNORED_TYPE:
            logger.info("ignored event %s of unknown type %r", body.event_id, body.type)
        elif result.outcome is Outcome.DUPLICATE_MISMATCH:
            logger.warning("event %s redelivered with different content; ignored", body.event_id)
        duplicate = result.outcome in (Outcome.DUPLICATE, Outcome.DUPLICATE_MISMATCH)
        return EventsResponse(
            rewards=[RewardOut.from_domain(r) for r in result.rewards], duplicate=duplicate
        )

    @app.get(
        "/users/{user_id}/challenges",
        response_model=list[ChallengeOut],
        responses={401: {"model": ErrorOut}, 403: {"model": ErrorOut}},
    )
    async def get_challenges(
        user_id: str, current_user: Annotated[str, Depends(get_current_user)]
    ) -> list[ChallengeOut]:
        if user_id != current_user:
            raise ApiError(403, "forbidden", "cannot view another user's challenges")
        return [ChallengeOut.from_domain(p) for p in engine.progress(user_id, clock())]

    return app


def _utc_now() -> datetime:
    return datetime.now(UTC)


# Invalid RULES or settings fail here, at import, i.e. at startup (FR-002).
def build_default_app(env: Mapping[str, str]) -> FastAPI:
    settings = Settings.from_env(env)
    limiter = TokenBucketLimiter(
        settings.rate_limit_capacity, settings.rate_limit_refill_per_second
    )
    return create_app(ChallengeEngine(parse_rules(RULES)), limiter, _utc_now, settings)


app = build_default_app(os.environ)
