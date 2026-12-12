"""Historical display work must leave synchronous workers for recording facts."""

import asyncio
import threading

import httpx
import pytest
from anyio.to_thread import current_default_thread_limiter
from fastapi import Depends, Request

from app.core.config import settings
from app.main import create_app
from app.services.agent_ingestion import is_expensive_agent_read


@pytest.mark.parametrize("path,method,expected", [
    ("/api/v1/agent/summary", "GET", True),
    ("/api/v1/agent/tasks", "get", True),
    ("/api/v1/agent/summary", "POST", False),
    ("/api/v1/agent/tasks", "HEAD", False),
    ("/api/v1/agent/tasks/recent", "GET", True),
    ("/api/v1/agent/time-summary/today", "GET", True),
    ("/api/v1/agent/time-summary/today", "POST", False),
    ("/api/v1/agent/tasks/recent-extra", "GET", False),
    ("/api/v1/agent/time-summary/today-extra", "GET", False),
    ("/api/v1/agent/tasks/task-id", "GET", False),
    ("/api/v1/agent/summary-extra", "GET", False),
    ("/api/v1/agent/config", "GET", False),
    ("/api/v1/agent/projects", "GET", False),
    ("/api/v1/health", "GET", False),
    ("/api/v1/admin/summary", "GET", False),
    ("/api/v1/agent/screenshots/recent", "GET", False),
    ("/api/v1/agent/sessions/id/heartbeat", "POST", False),
])
def test_only_exact_expensive_get_routes_have_a_separate_budget(path, method, expected):
    assert is_expensive_agent_read(path, method) is expected


def read_app(monkeypatch):
    monkeypatch.setattr(settings, "api_thread_pool_size", 6)
    monkeypatch.setattr(settings, "agent_ingestion_concurrency", 4)
    app = create_app()
    # Exercise actual pre-dependency HTTP admission, without retention or a DB.
    app.router.routes.clear()
    return app


def test_slow_sync_reads_leave_workers_for_heartbeats_and_cheap_routes(monkeypatch):
    async def scenario():
        app = read_app(monkeypatch)
        loop = asyncio.get_running_loop()
        release = threading.Event()
        started = asyncio.Event()
        lock = threading.Lock()
        active = peak = 0
        dependency_calls = 0
        limiter = current_default_thread_limiter()
        original_tokens = limiter.total_tokens
        limiter.total_tokens = 6

        def authentication_dependency():
            nonlocal dependency_calls
            with lock:
                dependency_calls += 1
            return True

        @app.get("/api/v1/agent/summary")
        @app.get("/api/v1/agent/tasks")
        def historical_read(_authenticated: bool = Depends(authentication_dependency)):
            nonlocal active, peak
            with lock:
                active += 1
                peak = max(peak, active)
                if active == 2:
                    loop.call_soon_threadsafe(started.set)
            try:
                assert release.wait(timeout=5), "test barrier was not released"
                return {"ready": True}
            finally:
                with lock:
                    active -= 1

        @app.post("/api/v1/agent/sessions/test/heartbeat")
        def heartbeat():
            return {"accepted": True}

        @app.get("/api/v1/agent/config")
        @app.get("/api/v1/agent/projects")
        @app.get("/api/v1/health")
        @app.get("/api/v1/admin/summary")
        def cheap_read():
            return {"ready": True}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            held = [asyncio.create_task(client.get(path)) for path in
                    ("/api/v1/agent/summary", "/api/v1/agent/tasks")]
            overflow = []
            try:
                await asyncio.wait_for(started.wait(), 1)
                overflow = [asyncio.create_task(client.get("/api/v1/agent/tasks")) for _ in range(10)]
                # 20 real synchronous checkpoints complete while the historical
                # reads continue holding both display permits and worker threads.
                for _ in range(5):
                    replies = await asyncio.wait_for(asyncio.gather(*[
                        client.post("/api/v1/agent/sessions/test/heartbeat") for _ in range(4)
                    ]), 1)
                    assert all(response.status_code == 200 for response in replies)
                for path in ("/api/v1/agent/config", "/api/v1/agent/projects", "/api/v1/health", "/api/v1/admin/summary"):
                    assert (await asyncio.wait_for(client.get(path), 0.5)).status_code == 200
                replies = await asyncio.wait_for(asyncio.gather(*overflow), 1)
                assert all(response.status_code == 429 for response in replies)
                assert all(response.json()["error"]["code"] == "AGENT_READ_BUSY" for response in replies)
                assert all(response.headers["retry-after"] == "2" for response in replies)
                assert peak == active == 2
                assert dependency_calls == 2, "rejected reads must not enter synchronous authentication"
                body_read = False

                async def body():
                    nonlocal body_read
                    body_read = True
                    yield b"unused GET body"

                assert (await client.request("GET", "/api/v1/agent/summary", content=body())).status_code == 429
                assert body_read is False, "read admission must run before request body consumption"
            finally:
                release.set()
                await asyncio.gather(*held, *overflow, return_exceptions=True)
                limiter.total_tokens = original_tokens
            assert (await client.get("/api/v1/agent/tasks")).status_code == 200

    asyncio.run(scenario())


def test_read_waiters_are_bounded_and_cancelled_requests_release_all_permits(monkeypatch):
    async def scenario():
        app = read_app(monkeypatch)
        release = asyncio.Event()
        started = asyncio.Event()
        active = 0

        @app.get("/api/v1/agent/summary")
        @app.get("/api/v1/agent/tasks")
        async def historical_read(request: Request):
            nonlocal active
            if request.query_params.get("fail"):
                raise RuntimeError("synthetic read failure")
            if request.query_params.get("held"):
                active += 1
                if active == 2:
                    started.set()
                try:
                    await release.wait()
                finally:
                    active -= 1
            return {"ready": True}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as client:
            assert (await client.get("/api/v1/agent/tasks?fail=1")).status_code == 500
            held = [asyncio.create_task(client.get("/api/v1/agent/tasks?held=1")) for _ in range(2)]
            waiters = []
            try:
                await asyncio.wait_for(started.wait(), 1)
                waiters = [asyncio.create_task(client.get("/api/v1/agent/summary")) for _ in range(2)]
                await asyncio.sleep(0.02)
                # Only one capacity-sized group can wait, regardless of demand.
                assert (await client.get("/api/v1/agent/summary")).status_code == 429
                waiters[0].cancel()
                with pytest.raises(asyncio.CancelledError):
                    await waiters[0]
                replacement = asyncio.create_task(client.get("/api/v1/agent/summary"))
                waiters.append(replacement)
                await asyncio.sleep(0.02)
                assert not replacement.done(), "a cancelled waiter must free its waiting position"
                # Cancelling admitted work must also release its active permit.
                held[0].cancel()
                with pytest.raises(asyncio.CancelledError):
                    await held[0]
                assert (await asyncio.wait_for(waiters[1], 1)).status_code == 200
                assert (await asyncio.wait_for(replacement, 1)).status_code == 200
                assert (await client.get("/api/v1/agent/tasks")).status_code == 200
            finally:
                release.set()
                await asyncio.gather(*held, *waiters, return_exceptions=True)
            assert (await client.get("/api/v1/agent/summary")).status_code == 200

    asyncio.run(scenario())
