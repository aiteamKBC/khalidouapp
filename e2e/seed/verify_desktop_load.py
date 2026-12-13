"""Check every source-wired desktop observation against isolated persisted facts."""
import json
import sys
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.engine import make_url

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from e2e_port_config import port_layout

from app.core.config import settings
from app.database.session import get_sessionmaker
from app.models import ActivityEvent, WorkSession


def main():
    url = make_url(settings.database_url)
    if (url.host, url.port, url.database) != ("127.0.0.1", port_layout()["db"], "khaliduo_e2e"):
        raise SystemExit("Desktop load verification requires the isolated local database")
    source = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    expected = {row["id"]: row for row in source["records"]}
    missing = len(expected)
    mismatch = shortfall = 0
    latency = []
    latest = {}
    with get_sessionmaker()() as db:
        for start in range(0, len(expected), 500):
            keys = list(expected)[start:start + 500]
            for row in db.scalars(select(ActivityEvent).where(
                ActivityEvent.company_id == UUID(source["company_id"]),
                ActivityEvent.idempotency_key.in_(keys),
            )):
                item = expected[row.idempotency_key]
                missing -= 1
                at = datetime.fromisoformat(item["timestamp"])
                stored_at = row.event_timestamp.replace(tzinfo=UTC) if row.event_timestamp.tzinfo is None else row.event_timestamp
                received = row.created_at.replace(tzinfo=UTC) if row.created_at.tzinfo is None else row.created_at
                mismatch += int(str(row.session_id) != item["session_id"] or str(row.device_id) != item["device_id"]
                                or row.event_type != item["event_type"] or stored_at != at)
                mismatch += int(any(row.payload.get(key) != value for key, value in item["evidence"].items()))
                if item["event_type"] == "heartbeat":
                    mismatch += int(row.payload.get("active_seconds") != item["active_seconds"])
                    latest[row.session_id] = max(latest.get(row.session_id, 0), item["active_seconds"])
                latency.append(max(0, (received - datetime.fromisoformat(item["observed_at"])).total_seconds() * 1000))
        for session_id, active in source.get("required_counters", {}).items():
            key = UUID(session_id)
            latest[key] = max(latest.get(key, 0), active)
        for session_id, active in latest.items():
            session = db.get(WorkSession, session_id)
            shortfall += int(session is None or session.active_seconds < active)
    latency.sort()
    def percentile(fraction):
        import math
        return latency[min(len(latency) - 1, math.ceil(len(latency) * fraction) - 1)] if latency else None
    print(json.dumps({"expected": len(expected), "missing": missing, "scope_or_payload_mismatch": mismatch,
                      "counter_shortfall": shortfall, "observed_to_persisted_p95_ms": percentile(.95),
                      "observed_to_persisted_p99_ms": percentile(.99)}))


if __name__ == "__main__":
    main()
