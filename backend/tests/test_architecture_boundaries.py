import importlib.util
from pathlib import Path

import pytest

source = Path(__file__).resolve().parents[2] / "scripts/check_architecture.py"
spec = importlib.util.spec_from_file_location("architecture_rules", source)
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)


@pytest.mark.parametrize(
    ("filename", "statement"),
    [
        ("domain/timekeeping/rules.py", "from sqlalchemy import select"),
        ("domain/timekeeping/rules.py", "from ...services import attendance"),
        ("domain/timekeeping/rules.py", "import app.domain_external"),
        ("domain/timekeeping/rules.py", "__import__('app.api.v1.agent')"),
        ("application/use_case.py", "from fastapi import Request"),
        ("services/query.py", "from app.api.v1 import timesheets"),
        ("services/query.py", "from starlette.requests import Request"),
        ("models/employee.py", "from app.services import attendance"),
        ("database/session.py", "from app.api import deps"),
    ],
)
def test_backend_boundary_guard_rejects_outward_dependencies(tmp_path, filename, statement):
    path = tmp_path / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(statement, encoding="utf8")
    assert rules.backend_violations(tmp_path)


def test_backend_boundaries_allow_domain_ports_and_persistence_adapters(tmp_path):
    sources = {
        "domain/rules.py": "from datetime import datetime\nfrom typing import Protocol",
        "application/use_case.py": "from app.domain import rules",
        "services/query.py": "from sqlalchemy import select\nfrom app.domain import rules\nfrom app.application.ports import runtime",
        "models/employee.py": "from sqlalchemy.orm import Mapped",
    }
    for filename, contents in sources.items():
        path = tmp_path / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(contents, encoding="utf8")
    assert rules.backend_violations(tmp_path) == []
