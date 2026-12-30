from app.api.v1.employee_portal import period_summary


def test_period_summary_uses_one_point_per_active_hour() -> None:
    summary = period_summary(
        [
            {
                "active_seconds": 3600,
                "idle_seconds": 600,
                "adjustment_seconds": 900,
                "deducted_seconds": 300,
                "screenshot_count": 4,
            },
            {
                "active_seconds": 1800,
                "idle_seconds": 0,
                "adjustment_seconds": 0,
                "deducted_seconds": 0,
                "screenshot_count": 2,
            },
        ],
        {"pending": 1200, "rejected": 600},
    )

    assert summary["active_seconds"] == 5400
    assert summary["points"] == 1.5
    assert summary["tracked_active_seconds"] == 4500
    assert summary["manual_approved_seconds"] == 900
    assert summary["manual_pending_seconds"] == 1200
    assert summary["manual_rejected_seconds"] == 600
    assert summary["deducted_seconds"] == 300
    assert summary["screenshot_count"] == 6


def test_period_summary_reports_paid_rest_separately_from_work_and_manual():
    summary = period_summary([{
        "active_seconds": 3600, "adjustment_seconds": 900, "idle_seconds": 300,
        "screenshot_count": 0, "paid_break_seconds": 1800, "paid_rest_seconds": 1500,
    }])
    assert summary["active_seconds"] == 3600
    assert summary["tracked_active_seconds"] == 2700
    assert summary["paid_rest_seconds"] == 1500
    assert summary["paid_break_seconds"] == 1800
    assert summary["points"] == 1
