"""Exercise real HTTP admission without touching a database or employee facts."""

import asyncio

import httpx
import pytest
from fastapi import Request

from app.core.config import settings
from app.main import create_app
from app.services.agent_ingestion import AgentIngestionAdmission


def test_tracking_burst_outlasting_quarter_second_does_not_force_retry():
    async def scenario():
        slots = AgentIngestionAdmission(1)
        assert await slots.acquire("tracking")
        waiter = asyncio.create_task(slots.acquire("tracking"))
        await asyncio.sleep(0.35)
        slots.release("tracking")
        assert await asyncio.wait_for(waiter, 1)
        slots.release("tracking")

    asyncio.run(scenario())


def test_upload_wait_is_bounded_cancel_safe_and_does_not_reserve_tracking():
    async def scenario():
        slots = AgentIngestionAdmission(2)
        assert await slots.acquire("media")
        waiting = asyncio.create_task(slots.acquire("media"))
        await asyncio.sleep(0)
        assert not waiting.done()
        assert not await slots.acquire("media")
        assert await slots.acquire("tracking")
        waiting.cancel()
        with pytest.raises(asyncio.CancelledError):
            await waiting
        waiting = asyncio.create_task(slots.acquire("media"))
        await asyncio.sleep(0)
        assert not waiting.done()
        slots.release("media")
        assert await asyncio.wait_for(waiting, 1)
        slots.release("media")
        waiting = asyncio.create_task(slots.acquire("tracking"))
        assert await waiting
        blocked = asyncio.create_task(slots.acquire("media"))
        await asyncio.sleep(0)
        blocked.cancel()
        with pytest.raises(asyncio.CancelledError):
            await blocked
        slots.release("tracking")
        slots.release("tracking")
        assert await slots.acquire("media")
        slots.release("media")

    asyncio.run(scenario())


def admission_app(monkeypatch):
    monkeypatch.setattr(settings, "agent_ingestion_concurrency", 4)
    app = create_app()
    # Keep the real middleware; replace HTTP use cases with controlled barriers.
    # ASGITransport does not start retention/lifespan or a database connection.
    app.router.routes.clear()
    return app


def test_slow_media_cannot_take_all_tracking_capacity(monkeypatch):
    async def scenario():
        app = admission_app(monkeypatch)
        started = asyncio.Event()
        release = asyncio.Event()

        @app.post("/api/v1/agent/screenshots/held/upload")
        async def media():
            started.set()
            await release.wait()
            return {"accepted": True}

        @app.post("/api/v1/agent/sessions/test/heartbeat")
        async def heartbeat():
            return {"accepted": True}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            uploads = [asyncio.create_task(client.post("/api/v1/agent/screenshots/held/upload")) for _ in range(4)]
            try:
                await asyncio.wait_for(started.wait(), 1)
                # All four requests have reached admission before this heartbeat.
                await asyncio.sleep(0.02)
                response = await asyncio.wait_for(client.post("/api/v1/agent/sessions/test/heartbeat"), 1)
                assert response.status_code == 200, "slow media must leave tracking slots available"
                # Uploads over the media budget are rejected promptly and retain
                # the same retry contract; they never wait with a global slot.
                await asyncio.sleep(0.4)
                assert sum(task.done() for task in uploads) == 3
                rejected = [task.result() for task in uploads if task.done()]
                assert all(r.status_code == 429 and r.headers["retry-after"] == "2" for r in rejected)
            finally:
                release.set()
                await asyncio.gather(*uploads)

    asyncio.run(scenario())


def test_brief_tracking_burst_waits_for_a_finishing_request(monkeypatch):
    async def scenario():
        app = admission_app(monkeypatch)
        release = asyncio.Event()
        all_started = asyncio.Event()
        active = 0

        @app.post("/api/v1/agent/sessions/test/events")
        async def event(request: Request):
            nonlocal active
            if request.query_params.get("held"):
                active += 1
                if active == 4:
                    all_started.set()
                await release.wait()
            return {"accepted": True}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            held = [asyncio.create_task(client.post("/api/v1/agent/sessions/test/events?held=1")) for _ in range(4)]
            waiting = None
            try:
                await asyncio.wait_for(all_started.wait(), 1)
                waiting = asyncio.create_task(client.post("/api/v1/agent/sessions/test/events"))
                await asyncio.sleep(0.05)
                release.set()
                assert (await asyncio.wait_for(waiting, 1)).status_code == 200
            finally:
                release.set()
                await asyncio.gather(*held, *([waiting] if waiting else []))

    asyncio.run(scenario())


def test_overload_stays_bounded_and_health_is_not_queued(monkeypatch):
    async def scenario():
        app = admission_app(monkeypatch)
        release = asyncio.Event()
        started = asyncio.Event()
        active = 0

        @app.post("/api/v1/agent/sessions/test/heartbeat")
        @app.post("/api/v1/agent/screenshots/held/upload")
        async def heartbeat():
            nonlocal active
            active += 1
            if active == 4:
                started.set()
            await release.wait()
            active -= 1
            return {"accepted": True}

        @app.get("/api/v1/health")
        async def health():
            return {"status": "ok"}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            held = [asyncio.create_task(client.post("/api/v1/agent/sessions/test/heartbeat")) for _ in range(4)]
            try:
                await asyncio.wait_for(started.wait(), 1)
                overflow = [asyncio.create_task(client.post("/api/v1/agent/sessions/test/heartbeat")) for _ in range(12)]
                assert (await asyncio.wait_for(client.get("/api/v1/health"), 0.5)).status_code == 200
                replies = await asyncio.wait_for(asyncio.gather(*overflow), 1)
                assert all(r.status_code == 429 for r in replies)
                assert all(r.headers["retry-after"] == "2" for r in replies)
                assert active == 4
                # Media has a sub-budget, not extra capacity above the total.
                assert (await asyncio.wait_for(client.post("/api/v1/agent/screenshots/held/upload"), 1)).status_code == 429
                assert active == 4
            finally:
                release.set()
                await asyncio.gather(*held)
            # Timeout/rejection must not leak a permit for the following pass.
            assert (await client.post("/api/v1/agent/sessions/test/heartbeat")).status_code == 200
            assert (await client.post("/api/v1/agent/screenshots/held/upload")).status_code == 200

    asyncio.run(scenario())


def test_partial_upload_disconnect_and_endpoint_failure_release_capacity(monkeypatch):
    async def scenario():
        app = admission_app(monkeypatch)
        body_waiting = asyncio.Event()
        body_release = asyncio.Event()

        @app.post("/api/v1/agent/screenshots/body/upload")
        async def upload(request: Request):
            content = await request.body()
            if content == b"fail":
                raise RuntimeError("test storage failure")
            return {"size": len(content)}

        @app.post("/api/v1/agent/sessions/test/heartbeat")
        async def heartbeat():
            return {"accepted": True}

        async def partial_body():
            yield b"partial multipart body"
            body_waiting.set()
            await body_release.wait()

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test") as client:
            upload_task = asyncio.create_task(client.post("/api/v1/agent/screenshots/body/upload", content=partial_body()))
            try:
                await asyncio.wait_for(body_waiting.wait(), 1)
                assert (await client.post("/api/v1/agent/sessions/test/heartbeat")).status_code == 200
                upload_task.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await upload_task
            finally:
                body_release.set()
                await asyncio.gather(upload_task, return_exceptions=True)
            assert (await client.post("/api/v1/agent/screenshots/body/upload", content=b"fail")).status_code == 500
            assert (await client.post("/api/v1/agent/screenshots/body/upload", content=b"saved")).status_code == 200

    asyncio.run(scenario())


@pytest.mark.parametrize("path", [
    "/api/v1/agent/screenshots/initiate",
    "/api/v1/agent/screenshots/test/complete",
])
def test_small_capture_metadata_keeps_the_full_ingestion_budget(monkeypatch, path):
    async def scenario():
        app = admission_app(monkeypatch)
        all_started = asyncio.Event()
        release = asyncio.Event()
        started = 0

        @app.post(path)
        async def metadata():
            nonlocal started
            started += 1
            if started == 4:
                all_started.set()
            await release.wait()
            return {"accepted": True}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            requests = [asyncio.create_task(client.post(path)) for _ in range(4)]
            try:
                await asyncio.wait_for(all_started.wait(), 1)
            finally:
                release.set()
                responses = await asyncio.gather(*requests)
            assert [r.status_code for r in responses] == [200, 200, 200, 200]

    asyncio.run(scenario())
