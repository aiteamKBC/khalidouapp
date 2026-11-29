import importlib.util
from pathlib import Path

import pytest

source = Path(__file__).resolve().parents[2] / "scripts/operations/observe_release_shift.py"
spec = importlib.util.spec_from_file_location("release_observer_under_test", source)
observer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(observer)


@pytest.mark.parametrize("eligible,complete,failures,expected", [
    (56, 56, False, "completed_passed"),
    (56, 1, False, "completed_needs_review"),
    (56, 55, False, "completed_needs_review"),
    (56, 56, True, "completed_needs_review"),
    (0, 0, False, "completed_needs_review"),
])
def test_release_shift_cannot_pass_from_one_employee_or_unresolved_evidence(eligible, complete, failures, expected):
    assert observer.observation_status(final=True, before_shift=False, failures=failures,
        eligible=eligible, complete=complete) == expected


def test_live_release_evidence_conflict_gets_attention_before_the_shift_ends():
    assert observer.observation_status(final=False, before_shift=False, failures=True,
        eligible=56, complete=0) == "attention_required"
