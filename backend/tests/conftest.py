import os


# Tests must never use production Graph/SMTP credentials from backend-api/.env.
os.environ["APP_ENV"] = "testing"
os.environ["GRAPH_TENANT_ID"] = ""
os.environ["GRAPH_CLIENT_ID"] = ""
os.environ["GRAPH_CLIENT_SECRET"] = ""
os.environ["GRAPH_SENDER"] = ""
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""

# A bounded PR run and a larger nightly exploration share the same tests.
from hypothesis import settings  # noqa: E402

settings.register_profile("quick", max_examples=25, stateful_step_count=30, deadline=None, print_blob=True)
settings.register_profile("nightly", max_examples=200, stateful_step_count=80, deadline=None, print_blob=True)
settings.load_profile(os.environ.get("KHALIDUO_TEST_PROFILE", "quick"))


import pytest  # noqa: E402
from anyio.from_thread import start_blocking_portal  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def one_event_loop_for_the_test_client():
    """By itself the test client starts an event loop for every request. On Windows each of those
    opens a pair of local sockets, and now and then one never connects: the test then waits for ever.
    One loop for the whole process asks for one pair. ``with TestClient(app)`` still uses its own."""
    with start_blocking_portal() as portal:
        TestClient.portal = portal
        yield
        TestClient.portal = None
