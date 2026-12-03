import asyncio
import logging

import pytest

from tournament.api.periodic import run_periodic

pytestmark = pytest.mark.anyio


class StopLoop(BaseException):
    pass


async def test_run_periodic_sleeps_then_acts_each_round() -> None:
    events: list[str] = []

    async def sleep(period: float) -> None:
        events.append(f"sleep {period}")
        if events.count("act") == 2:
            raise StopLoop

    async def action() -> None:
        events.append("act")

    with pytest.raises(StopLoop):
        await run_periodic(0.1, action, sleep)
    assert events == ["sleep 0.1", "act", "sleep 0.1", "act", "sleep 0.1"]


async def test_run_periodic_logs_a_failing_action_and_continues(
    caplog: pytest.LogCaptureFixture,
) -> None:
    calls = 0

    async def sleep(period: float) -> None:
        if calls == 3:
            raise StopLoop

    async def action() -> None:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("tick failed")

    with caplog.at_level(logging.ERROR, logger="tournament"), pytest.raises(StopLoop):
        await run_periodic(0.1, action, sleep)
    assert calls == 3
    assert any("tick failed" in (r.exc_text or "") for r in caplog.records)


async def test_run_periodic_does_not_swallow_cancellation() -> None:
    async def sleep(period: float) -> None:
        await asyncio.Event().wait()

    async def action() -> None:
        return None

    task = asyncio.create_task(run_periodic(0.1, action, sleep))
    await asyncio.sleep(0)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
