"""Version parsing is bounded per build without caching facts or policy."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.services import activity_timeline


def checkpoints(versions, *, interval=10):
    start = datetime(2026, 12, 7, 10, tzinfo=UTC)
    frames = []
    for second in range(0, len(versions) * 120 + 1, interval):
        phase = min(second // 120, len(versions) - 1)
        within = second - phase * 120
        idle = phase * 30 + min(30, max(0, within - 30))
        frames.append((start + timedelta(seconds=second), {
            "agent_version": versions[phase],
            "status": "idle" if 30 <= within < 60 else "active",
            "active_seconds": second - idle, "idle_seconds": idle,
        }))
    return start, frames


def transitions(start, frames, floor="2.0.11"):
    return activity_timeline._timeline_transitions([], frames, session_id=uuid4(),
        session_started_at=start, freshness_limit=timedelta(minutes=3), trusted_counter_min_version=floor)


def test_repeated_supported_unsupported_and_unknown_versions_have_a_per_build_call_budget(monkeypatch):
    # Each 120-second episode specifies 30s work, 30s idle, 60s work. The known
    # unsupported episode cannot authorize a reconstructed idle transition.
    # Missing/unparseable versions preserve the existing benefit-of-doubt rule;
    # a malformed boolean version normalizes to the same unknown key as None.
    start, frames = checkpoints(["2.0.20", "2.0.9", None, "unknown", False], interval=1)
    calls = Counter()
    original = activity_timeline.agent_version_counters_trusted

    def observe(version, minimum):
        calls[version, minimum] += 1
        return original(version, minimum)

    monkeypatch.setattr(activity_timeline, "agent_version_counters_trusted", observe)
    actual = transitions(start, frames)
    expected = []
    for phase in (0, 2, 3, 4):
        expected.extend([
            (start + timedelta(seconds=phase * 120 + 30), "idle", "activity", False),
            (start + timedelta(seconds=phase * 120 + 60), "worked", "activity", False),
        ])
    assert actual == expected
    expected_keys = {(version, "2.0.11") for version in ("2.0.20", "2.0.9", None, "unknown")}
    expected_keys |= {(version, "2.0.10") for version in ("2.0.20", None, "unknown")}
    assert calls == Counter({key: 1 for key in expected_keys})
    assert len(frames) == 601


@pytest.mark.parametrize("floors", [("2.0.11", "2.0.21"), ("2.0.21", "2.0.11")])
def test_a_new_build_rechecks_a_changed_floor_and_does_not_reuse_a_false_decision(monkeypatch, floors):
    start, frames = checkpoints(["2.0.20"])
    calls = Counter()
    original = activity_timeline.agent_version_counters_trusted

    def observe(version, minimum):
        calls[version, minimum] += 1
        return original(version, minimum)

    monkeypatch.setattr(activity_timeline, "agent_version_counters_trusted", observe)
    expected = [(start + timedelta(seconds=30), "idle", "activity", False),
                (start + timedelta(seconds=60), "worked", "activity", False)]
    for floor in floors:
        assert transitions(start, frames, floor) == (expected if floor == "2.0.11" else [])
    assert calls == Counter({("2.0.20", "2.0.11"): 1, ("2.0.20", "2.0.21"): 1,
                             ("2.0.20", "2.0.10"): 1})


def test_identical_requests_do_not_share_the_version_comparison_cache(monkeypatch):
    start, frames = checkpoints(["2.0.20"])
    calls = Counter()
    original = activity_timeline.agent_version_counters_trusted

    def observe(version, minimum):
        calls[version, minimum] += 1
        return original(version, minimum)

    monkeypatch.setattr(activity_timeline, "agent_version_counters_trusted", observe)
    assert transitions(start, frames) == transitions(start, frames)
    assert calls == Counter({("2.0.20", "2.0.11"): 2, ("2.0.20", "2.0.10"): 2})
