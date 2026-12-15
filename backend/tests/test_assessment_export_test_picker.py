# ruff: noqa: F811  (pytest fixtures imported from other test modules)
"""Spec 018: the export's test picker finds tests beyond the bank's first page.

The bank list is paged (25 a page). The picker asks the server with the
typed title or code (``state=published&search=…``), so a test on a later
page is still found. This creates more published tests than one page.
"""

from test_assessment_bank import bank_api, publish, ready_test  # noqa: F401
from test_hci_foundation import data, hci_api  # noqa: F401

COUNT = 27  # more than one page of 25


def test_search_finds_a_published_test_beyond_the_first_page(bank_api):
    b = bank_api
    for n in range(1, COUNT + 1):
        test = ready_test(b, "hr", f"PICK-{n:02d}")
        assert publish(b, test, "hr").status_code == 200

    first = b.call("GET", "/bank?state=published&page=1", "hr").json()
    assert first["meta"]["total"] >= COUNT
    assert len(first["data"]) == 25  # one page is not every test
    listed = {row["code"] for row in first["data"]}
    missing = {f"PICK-{n:02d}" for n in range(1, COUNT + 1)} - listed
    assert missing, "every test fitted on one page; raise COUNT"

    for code in sorted(missing):
        found = b.call("GET", f"/bank?state=published&search={code}", "hr").json()["data"]
        assert [row["code"] for row in found] == [code]
