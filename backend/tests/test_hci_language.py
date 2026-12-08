from test_hci_foundation import data, hci_api  # noqa: F401
from test_hci_delivery import approved_synthetic_collection, assigned, source  # noqa: F401


def test_language_is_selected_from_the_source_then_frozen_without_translating_other_forms(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    c, a, me = assigned(h, version=source(h, bilingual=True))
    assert data(me("GET", "/" + a["id"]))["available_languages"] == ["en", "ar"]
    started = data(
        me(
            "POST",
            f"/{a['id']}/start",
            json={"expected_revision": 1, "consent": True, "language": "ar"},
        )
    )
    detail = data(me("GET", "/" + a["id"]))
    assert detail["language"] == "ar"
    assert detail["items"][0]["prompt"] == "سؤال تجريبي أصلي Q1"
    assert "prompt_ar" not in detail["items"][0]
    assert (
        me(
            "POST",
            f"/{a['id']}/start",
            json={"expected_revision": started["revision"], "consent": True, "language": "en"},
        ).status_code
        == 409
    )


def test_english_assessment_stimuli_do_not_offer_a_translated_form(
    hci_api, approved_synthetic_collection
):
    h = hci_api
    c, a, me = assigned(h, version=source(h, code="ENG", bilingual=True))
    assert data(me("GET", "/" + a["id"]))["available_languages"] == ["en"]
    assert (
        me(
            "POST",
            f"/{a['id']}/start",
            json={"expected_revision": 1, "consent": True, "language": "ar"},
        ).status_code
        == 422
    )
