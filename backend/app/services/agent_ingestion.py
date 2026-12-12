"""Bound HTTP admission before body parsing without letting media starve time updates."""

import asyncio
from typing import Literal

IngestionKind = Literal["tracking", "media"]


def is_expensive_agent_read(path: str, method: str) -> bool:
    return method.upper() == "GET" and path in {
        "/api/v1/agent/summary",
        "/api/v1/agent/time-summary/today",
        "/api/v1/agent/tasks",
        "/api/v1/agent/tasks/recent",
    }


def agent_ingestion_kind(path: str, method: str) -> IngestionKind | None:
    if method.upper() != "POST":
        return None
    if path.startswith("/api/v1/agent/screenshots/"):
        # Initiation/completion are small metadata operations. Restrict only
        # the binary body transfer, so concurrent idempotent metadata retries
        # can still use the whole normal ingestion budget.
        return "media" if path.endswith("/upload") else "tracking"
    if path.startswith("/api/v1/agent/sessions/") and path.endswith(
        ("/heartbeat", "/heartbeats/replay", "/events")
    ):
        return "tracking"
    return None


class AgentIngestionAdmission:
    def __init__(self, capacity: int) -> None:
        self._slots = asyncio.Semaphore(capacity)
        # Includes multipart body reception. One slow sender must not occupy
        # every ingestion slot before FastAPI can even authenticate its upload.
        self._media_slots = asyncio.Semaphore(max(1, capacity // 4))
        self._max_waiting = capacity
        self._waiting = 0

    async def acquire(self, kind: IngestionKind) -> bool:
        media = kind == "media"
        if media:
            if self._media_slots.locked():
                return False
            await self._media_slots.acquire()
        acquired = False
        try:
            if self._slots.locked():
                # Absorb a short simultaneous heartbeat burst instead of
                # forcing another HTTP attempt and a two-second retry delay.
                # Bound both wait time and waiter count; overload still gets 429.
                if self._waiting >= self._max_waiting:
                    return False
                self._waiting += 1
                try:
                    await asyncio.wait_for(self._slots.acquire(), timeout=0.25)
                except TimeoutError:
                    return False
                finally:
                    self._waiting -= 1
            else:
                await self._slots.acquire()
            acquired = True
            return True
        finally:
            if media and not acquired:
                self._media_slots.release()

    def release(self, kind: IngestionKind) -> None:
        self._slots.release()
        if kind == "media":
            self._media_slots.release()


class AgentReadAdmission:
    """Keep historical agent reads within their share of the worker budget.

    These permits are independent of tracking admission. Busy display reads
    wait briefly before returning an explicit retry response; they cannot fill
    the synchronous worker pool ahead of new recording facts.
    """

    def __init__(self, capacity: int) -> None:
        self._slots = asyncio.Semaphore(capacity)
        self._max_waiting = capacity
        self._waiting = 0

    async def acquire(self) -> bool:
        if not self._slots.locked():
            await self._slots.acquire()
            return True
        if self._waiting >= self._max_waiting:
            return False
        self._waiting += 1
        try:
            await asyncio.wait_for(self._slots.acquire(), timeout=0.25)
            return True
        except TimeoutError:
            return False
        finally:
            self._waiting -= 1

    def release(self) -> None:
        self._slots.release()
