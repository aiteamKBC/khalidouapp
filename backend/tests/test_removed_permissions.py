"""M8: rights to the old projects may still be saved for somebody. They must do no harm."""

import pytest

from test_team_authorization import team_client  # noqa: F401
from test_tracking_settings_permissions import headers_for

GONE = [
    "projects.view", "projects.manage", "tasks.auctions.manage", "tasks.quality.review",
    "tasks.rewards.approve",
]  # fmt: skip


def test_the_catalogue_no_longer_offers_them(team_client):  # noqa: F811
    client, data = team_client
    catalogue = client.get("/api/v1/users/permissions/catalog", headers=data["general_headers"])
    assert catalogue.status_code == 200, catalogue.text
    assert not set(GONE) & {item["key"] for item in catalogue.json()["data"]["permissions"]}


@pytest.mark.parametrize("key", GONE)
def test_a_saved_right_is_ignored_and_the_others_still_work(team_client, key):  # noqa: F811
    client, data = team_client
    headers = headers_for(data, [key, "settings.view"])
    assert client.get("/api/v1/settings/tracking", headers=headers).status_code == 200
    me = client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200, me.text
    assert key not in me.text
