"""Reads every figure of hours and pay with one version of the code. Started by ``test_code_change_figures``,
once with the code of before M8 on the Python path and once with today's:

    python code_change_reader.py WORLD ANSWER first|later|start CODE
"""

import json
import pickle
import sys
import time
from pathlib import Path

import app
import old_task_figures as shown
from anyio.from_thread import start_blocking_portal
from sqlalchemy import create_engine
from sqlalchemy.pool import NullPool
from starlette.testclient import TestClient

from app.core.config import settings
from app.main import app as server


def main(world_file, answer_file, step, code):
    # Another copy of the code on the path would make the comparison worthless.
    assert Path(app.__file__).resolve().is_relative_to(Path(code).resolve()), app.__file__
    world = pickle.loads(Path(world_file).read_bytes())  # noqa: S301 - written by the test itself
    if step == "start":
        # As the server starts: its clean-up and reminder jobs run at once.
        with TestClient(server):
            time.sleep(8)
        return
    reader = shown.Reader(create_engine(settings.database_url, poolclass=NullPool), world)
    with start_blocking_portal() as portal:
        TestClient.portal = portal
        if step == "first":
            shown.freeze_previous_run(reader, shown.months(world)[0][0])
            # The first reading stores what the pages calculate on demand.
            shown.figures(reader)
        found = shown.figures(reader)
        TestClient.portal = None
    Path(answer_file).write_text(json.dumps(found), encoding="utf-8")


if __name__ == "__main__":
    main(*sys.argv[1:])
