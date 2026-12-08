"""Operational refresh must work with the API's bounded summary contract."""

import importlib.util
import json
from pathlib import Path

import pytest


def importer():
    path = Path(__file__).resolve().parents[2] / "scripts/operations/import_hci_drafts.py"
    spec = importlib.util.spec_from_file_location("hci_draft_import_contract", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_repeated_import_preserves_matching_draft_with_summary_only_inventory(
    tmp_path, monkeypatch
):
    module = importer()
    (tmp_path / "restricted-assessor").mkdir()
    (tmp_path / "source.json").write_text(
        json.dumps(
            {
                "instrument": {"code": "SRC", "module": "M1", "classification": "identified"},
                "draft": {"source": {"sha256": "a" * 64}, "items": [{"original_id": "SRC01"}]},
            }
        )
    )
    (tmp_path / "restricted-assessor/source.json").write_text("{}")
    reads = []

    class Client:
        def pages(self, path):
            if path.startswith("/content/instruments?"):
                yield {
                    "id": "parent",
                    "code": "SRC",
                    "module": "M1",
                    "classification": "identified",
                }
            else:
                # Real list_versions is a summary, with no source field.
                yield {
                    "id": "existing",
                    "label": "Manual edits preserved",
                    "status": "draft",
                    "revision": 7,
                }

        def call(self, method, path, payload=None):
            assert method == "GET", "A matching existing source must never be overwritten"
            reads.append(path)
            return (
                {
                    "data_scope": "company",
                    "capabilities": ["hci.content.manage", "hci.assessor.manage"],
                }
                if path == "/context"
                else {"source": {"sha256": "a" * 64}}
            ), {}

    monkeypatch.setattr(module, "Client", lambda *args: Client())
    monkeypatch.setenv("KHALIDUO_HCI_IMPORT_TOKEN", "synthetic-test-only")
    result = module.run(tmp_path, "http://127.0.0.1:8010/api/v1", True)
    assert (
        result["existing_preserved"] == 1
        and result["imported_drafts"] == 0
        and result["published"] == 0
    )
    assert reads == ["/context", "/content/versions/existing"]


def test_source_history_lookup_stops_without_mutation_when_budget_is_exceeded():
    module = importer()
    reads = []

    class Client:
        def pages(self, path):
            for index in range(101):
                yield {"id": str(index)}

        def call(self, method, path):
            assert method == "GET"
            reads.append(path)
            return {"source": {"sha256": "b" * 64}}, {}

    with pytest.raises(ValueError, match="100-version"):
        module.existing_source(Client(), "parent", "a" * 64)
    assert len(reads) == 100
