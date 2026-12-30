"""Spec 024: pure rules of schedules, audiences and families. Values worked out by hand."""

from datetime import UTC, date, datetime

from app.domain.assessments import audience, families, open_schedule
from app.domain.assessments.schedules import Months, Plan, shared_month, window_in, windows

LONDON = "Europe/London"


def at(*parts):
    return datetime(*parts, tzinfo=UTC)


def test_windows_anchor_on_the_first_month_in_company_time():
    plan = Plan(10, 7, date(2027, 1, 1), 3, date(2027, 7, 1))
    found = windows(plan, at(2027, 1, 17, 9), LONDON, 5)  # January's has just closed
    assert [window.key for window in found] == ["2027-04", "2027-07"]
    assert (found[0].opens, found[0].closes) == (at(2027, 4, 10, 8), at(2027, 4, 17, 8))
    assert windows(plan, at(2027, 1, 17, 8, 59), LONDON)[0].key == "2027-01"
    assert windows(plan, at(2027, 7, 17, 8), LONDON) == []


def test_a_window_that_closes_in_the_next_month_keeps_its_own():
    plan = Plan(28, 10, date(2026, 12, 1), 1)
    window = windows(plan, at(2027, 1, 3), LONDON)[0]
    assert window.key == "2026-12" and window.closes == at(2027, 1, 7, 9)
    assert window.is_open(at(2027, 1, 3)) and not window.is_open(window.closes)


def test_one_month_only():
    plan = Plan(5, 2, date(2027, 2, 1))
    assert [w.key for w in windows(plan, at(2026, 6, 1), LONDON, 3)] == ["2027-02"]
    assert window_in(plan, date(2027, 3, 1), LONDON) is None


def test_shared_months():
    january, march = date(2027, 1, 1), date(2027, 3, 1)
    assert shared_month(Months(january), Months(january)) == january
    assert shared_month(Months(january), Months(march)) is None
    # Once in March against every 2 months from January: January, March.
    assert shared_month(Months(march), Months(january, 2)) == march
    # Odd months against even months never meet.
    assert shared_month(Months(january, 2), Months(date(2027, 2, 1), 2)) is None
    # Every 2 from January and every 3 from February: Feb, May -> May.
    assert shared_month(Months(january, 2), Months(date(2027, 2, 1), 3)) == date(2027, 5, 1)
    # The same, but the first one ends in April.
    assert shared_month(Months(january, 2, date(2027, 4, 1)), Months(date(2027, 2, 1), 3)) is None


def test_the_same_audience_in_another_order_is_the_same():
    one, two = "00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002"

    def teams(*ids):
        return audience.parse(
            {"include": [{"conditions": [{"type": "teams", "team_ids": list(ids)}]}]}
        )

    assert audience.canonical(teams(one, two)) == audience.canonical(teams(two, one))
    assert audience.canonical(teams(one)) != audience.canonical(teams(one, two))
    assert audience.canonical(teams(one)) != audience.canonical(audience.EVERYONE)


def test_checkins_and_wellbeing_are_recognised_by_kind_or_code():
    assert open_schedule.is_wellbeing("WELLBEING") and open_schedule.is_wellbeing("MWB")
    assert open_schedule.is_wellbeing("ANY", "wellbeing")
    assert not open_schedule.is_wellbeing("PSY", "checkin")
    assert open_schedule.is_checkin("WELLBEING") and open_schedule.is_checkin("X", "checkin")


def test_family_rules():
    assert families.ai_locked("TI", "questionnaire") and families.ai_locked("X", "wellbeing")
    assert not families.ai_locked("TI", "exam") and not families.ai_locked("JS", "questionnaire")
    assert families.new_test_family("checkin") == ("person", "checkin")
    assert families.new_test_family("questionnaire") == (None, None)
    assert families.problem("questionnaire", "person", None)
    assert families.problem("questionnaire", "company", "profile")
    assert families.problem("exam", "company", None)
    assert families.problem("questionnaire", "person", "profile") is None
    assert families.problem("questionnaire", None, None) is None
