"""FastAPI edge of the tournament app: validation, identity, rate limit and timers (plan)."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import re
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime
from typing import Annotated

from fastapi import FastAPI, Header, Path, Query, Request, WebSocket
from fastapi.responses import JSONResponse
from starlette.websockets import WebSocketDisconnect

from shared.rate_limiter import TokenBucketLimiter
from tournament.api.auth import authenticate as default_authenticate
from tournament.api.feed import FeedConnection, FeedHub
from tournament.api.periodic import run_periodic
from tournament.api.schemas import (
    IDEMPOTENCY_KEY_PATTERN,
    TOURNAMENT_ID_PATTERN,
    USER_ID_PATTERN,
    ApiError,
    EntryOut,
    ErrorOut,
    LeaderboardOut,
    TradeIn,
    TradeOut,
)
from tournament.config import (
    LEADERBOARD_TICK_S,
    MAX_CLIENT_MESSAGE_BYTES,
    PRICE_TICK_S,
    START_PRICES,
    TOURNAMENTS,
    Settings,
)
from tournament.domain.decimals import format_decimal
from tournament.domain.idempotency import Conflict, IdempotencyStore
from tournament.domain.prices import PriceService, PriceWalk
from tournament.domain.ranking import LeaderboardBook, RankedEntry
from tournament.domain.seeding import seed_demo
from tournament.domain.trading import SYMBOLS, Rejection, execute_trade

Clock = Callable[[], datetime]
Authenticate = Callable[[str | None], str]
Sleep = Callable[[float], Awaitable[None]]
_KEY = re.compile(IDEMPOTENCY_KEY_PATTERN)
_USER_ID = re.compile(USER_ID_PATTERN)
_TOURNAMENT_ID = re.compile(TOURNAMENT_ID_PATTERN)
logger = logging.getLogger("tournament")


def create_app(
    books: Mapping[str, LeaderboardBook],
    prices: PriceService,
    limiter: TokenBucketLimiter,
    idempotency: IdempotencyStore,
    clock: Clock,
    trade_ids: Callable[[], str],
    authenticate: Authenticate,
    sleep: Sleep = asyncio.sleep,
) -> FastAPI:
    hub = FeedHub()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        async def tick_prices() -> None:
            prices.tick()

        async def tick_leaderboards() -> None:
            snapshot = {symbol: prices.current(symbol) for symbol in SYMBOLS}
            for book in books.values():
                book.tick(snapshot)
                await hub.publish(book)

        tasks = [
            asyncio.create_task(run_periodic(PRICE_TICK_S, tick_prices, sleep)),
            asyncio.create_task(run_periodic(LEADERBOARD_TICK_S, tick_leaderboards, sleep)),
        ]
        try:
            yield
        finally:
            hub.shutdown()
            for task in tasks:
                task.cancel()
            for task in tasks:
                with suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(title="Tournament leaderboard", lifespan=lifespan)
    app.state.feed_hub = hub

    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        body = ErrorOut(code=exc.code, detail=exc.detail).model_dump()
        return JSONResponse(status_code=exc.status_code, content=body, headers=exc.headers)

    # No `await` between reading and writing participants, so trades are serialized on the
    # event loop (plan: Request flow, A1). The identity header is read raw so that schema
    # validation (422) runs before authentication (FR-011, research R1).
    @app.post(
        "/tournaments/{tournament_id}/trades",
        status_code=201,
        response_model=TradeOut,
        responses={
            400: {"model": ErrorOut},
            401: {"model": ErrorOut},
            403: {"model": ErrorOut},
            404: {"model": ErrorOut},
            409: {"model": ErrorOut},
            429: {"model": ErrorOut},
        },
    )
    async def post_trade(
        tournament_id: Annotated[str, Path(pattern=TOURNAMENT_ID_PATTERN)],
        body: TradeIn,
        x_user_id: Annotated[str | None, Header()] = None,
        idempotency_key: Annotated[str | None, Header()] = None,
    ) -> JSONResponse:
        user = authenticate(x_user_id)
        decision = limiter.acquire(user, clock())
        if not decision.allowed:
            raise ApiError(
                429,
                "rate_limited",
                "too many trade submissions",
                headers={"Retry-After": str(decision.retry_after_seconds)},
            )
        book = books.get(tournament_id)
        if book is None:
            raise ApiError(404, "tournament_not_found", "no such tournament")
        if body.user_id != user:
            raise ApiError(403, "forbidden", "cannot trade for another user")
        if idempotency_key is None or not _KEY.fullmatch(idempotency_key):
            raise ApiError(
                400, "idempotency_key_required", "a valid Idempotency-Key header is required"
            )
        scope = (tournament_id, user)
        fingerprint = (body.symbol, body.side, body.qty_decimal().normalize())
        known = idempotency.lookup(scope, idempotency_key, fingerprint)
        if isinstance(known, Conflict):
            raise ApiError(409, "idempotency_conflict", "key already used for a different trade")
        if known is not None:
            return JSONResponse(status_code=known.status, content=known.body)
        price = prices.current(body.symbol) if body.symbol in SYMBOLS else None
        result = execute_trade(
            book.participants.get(user), body.symbol, body.side, body.qty_decimal(), price
        )
        if isinstance(result, Rejection):
            status = 400
            content = ErrorOut(code=result.code, detail=result.detail).model_dump()
        else:
            book.participants[user] = result.participant
            status = 201
            content = TradeOut(
                trade_id=trade_ids(),
                symbol=result.symbol,
                side=result.side,
                qty=format_decimal(result.qty),
                price=format_decimal(result.price),
                cash=format_decimal(result.cash),
                position=format_decimal(result.position),
            ).model_dump()
        idempotency.store(scope, idempotency_key, fingerprint, status, content)
        return JSONResponse(status_code=status, content=content)

    # Reads come from the ranking cached on the last tick and never recompute (ADR-0001).
    @app.get(
        "/tournaments/{tournament_id}/leaderboard",
        response_model=LeaderboardOut,
        responses={401: {"model": ErrorOut}, 404: {"model": ErrorOut}},
    )
    async def get_leaderboard(
        tournament_id: Annotated[str, Path(pattern=TOURNAMENT_ID_PATTERN)],
        limit: Annotated[int, Query(ge=1, le=100)] = 20,
        x_user_id: Annotated[str | None, Header()] = None,
    ) -> LeaderboardOut:
        user = None if x_user_id is None else authenticate(x_user_id)
        book = books.get(tournament_id)
        if book is None:
            raise ApiError(404, "tournament_not_found", "no such tournament")
        standing = None if user is None else book.standing(user)
        return LeaderboardOut(
            seq=book.seq,
            entries=[_entry_out(entry) for entry in book.top(limit)],
            standing=None if standing is None else _entry_out(standing),
        )

    # Refusals happen before accept (HTTP 403). Check and reserve have no `await` between them,
    # so the connection cap is exact (research R7).
    @app.websocket("/tournaments/{tournament_id}/ws")
    async def feed(websocket: WebSocket, tournament_id: str, user_id: str | None = None) -> None:
        book = books.get(tournament_id) if _TOURNAMENT_ID.fullmatch(tournament_id) else None
        if book is None or (user_id is not None and _USER_ID.fullmatch(user_id) is None):
            await websocket.close(code=1008)
            return
        conn = FeedConnection(tournament_id, user_id)
        if not hub.register(conn):
            await websocket.close(code=1008)
            return
        tasks: list[asyncio.Task[None]] = []
        try:
            await websocket.accept()
            await websocket.send_text(json.dumps(hub.snapshot(conn, book)))
            # Whichever ends first (client gone, 1009, hub shutdown) ends the connection.
            tasks = [
                asyncio.create_task(_send_updates(websocket, conn)),
                asyncio.create_task(_receive_until_closed(websocket)),
            ]
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            hub.unregister(conn)
            for task in tasks:
                task.cancel()
            for task in tasks:
                with suppress(asyncio.CancelledError):
                    await task

    return app


async def _send_updates(websocket: WebSocket, conn: FeedConnection) -> None:
    """Drain the size-1 slot; ends when the hub shuts down (the socket is then closed, 1001)."""
    try:
        while (message := await conn.slot.get()) is not None:
            await websocket.send_text(json.dumps(message))
        await websocket.close(code=1001)
    except (WebSocketDisconnect, RuntimeError):
        # The client went away mid-send; the receive loop sees the disconnect and cleans up.
        logger.info("feed connection closed while sending")


async def _receive_until_closed(websocket: WebSocket) -> None:
    """Client messages are not expected: log and ignore; over 4 KiB close with 1009 (D22)."""
    while True:
        message = await websocket.receive()
        if message["type"] == "websocket.disconnect":
            return
        text = message.get("text")
        size = len(text.encode()) if text is not None else len(message.get("bytes") or b"")
        if size > MAX_CLIENT_MESSAGE_BYTES:
            await websocket.close(code=1009)
            return
        logger.info("ignored client message of %d bytes", size)


def _entry_out(entry: RankedEntry) -> EntryOut:
    return EntryOut(rank=entry.rank, user_id=entry.user_id, pnl_pct=entry.pnl_pct)


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _new_trade_id() -> str:
    return str(uuid.uuid4())


# Invalid settings fail here, at import, i.e. at startup (FR-003).
def build_default_app(env: Mapping[str, str]) -> FastAPI:
    settings = Settings.from_env(env)
    books = {tournament_id: LeaderboardBook(tournament_id) for tournament_id in TOURNAMENTS}
    prices = PriceWalk(START_PRICES, random.Random())
    if settings.seed_demo:
        # Seed and rank at once, so the first read is already populated (FR-036).
        seed_demo(books["demo"], random.Random())
        books["demo"].tick({symbol: prices.current(symbol) for symbol in SYMBOLS})
    return create_app(
        books=books,
        prices=prices,
        limiter=TokenBucketLimiter(
            settings.rate_limit_capacity, settings.rate_limit_refill_per_second
        ),
        idempotency=IdempotencyStore(),
        clock=_utc_now,
        trade_ids=_new_trade_id,
        authenticate=default_authenticate,
    )


app = build_default_app(os.environ)
