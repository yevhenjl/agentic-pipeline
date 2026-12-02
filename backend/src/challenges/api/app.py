"""FastAPI edge: identity, validation and time live here; domain logic stays in the engine."""

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse

from challenges.api.deps import get_current_user
from challenges.api.schemas import ApiError, ChallengeOut, ErrorOut
from challenges.config import RULES, Settings
from challenges.domain.engine import ChallengeEngine
from challenges.domain.rules import parse_rules

Clock = Callable[[], datetime]


def create_app(engine: ChallengeEngine, clock: Clock, settings: Settings) -> FastAPI:
    app = FastAPI(title="Challenges engine")

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        body = ErrorOut(code=exc.code, detail=exc.detail).model_dump()
        return JSONResponse(status_code=exc.status_code, content=body, headers=exc.headers)

    # Handlers are `async def` with no await between reading and writing engine state,
    # so mutations are serialized on the event loop (plan: Request flow).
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


# Invalid RULES fail here, at import, i.e. at startup (FR-002).
app = create_app(ChallengeEngine(parse_rules(RULES)), _utc_now, Settings())
