"""Periodic background work with an injected sleep (research R4)."""

import logging
from collections.abc import Awaitable, Callable

logger = logging.getLogger("tournament")


async def run_periodic(
    period_s: float,
    action: Callable[[], Awaitable[None]],
    sleep: Callable[[float], Awaitable[None]],
) -> None:
    """Sleep, then run `action`, forever. A failing action is logged and the loop goes on."""
    while True:
        await sleep(period_s)
        try:
            await action()
        except Exception:
            logger.exception("periodic action failed")
