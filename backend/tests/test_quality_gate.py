import importlib.util
import json
import subprocess
from pathlib import Path

import pytest


@pytest.fixture()
def gate(tmp_path):
    source = Path(__file__).resolve().parents[2] / "scripts/quality_report.py"
    spec = importlib.util.spec_from_file_location("quality_gate_under_test", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.ROOT = tmp_path
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    (tmp_path / "app.py").write_bytes(b"print('tested')\r\n")
    subprocess.run(["git", "-C", str(tmp_path), "add", "app.py"], check=True)
    # The report lives outside the source tree it describes.
    report = tmp_path.parent / f"{tmp_path.name}.json"
    data = {"status": "passed", "suite": "all", "source_fingerprint": module.fingerprint(),
            "steps": [{"name": name, "status": "passed"} for name in
                      ["protected-rules", "e2e-harness", "architecture", "backend-static", "backend", "desktop", "desktop-lint", "dashboard-types", "dashboard", "web-asset-build", "postgres-contract", "playwright", "load", "stack-stop", "process-lifecycle", "business-contracts", "task-delivery-enable", "task-delivery-browser", "task-delivery-contracts", "auction-houses-on", "auction-houses-on-browser", "auction-houses-off", "auction-houses-off-browser", "auction-houses-contracts"]]}
    import xml.etree.ElementTree as ET
    documents = {}
    for _, filename, prefix, minimum in module.CONTRACTS:
        document = documents.setdefault(filename, ET.Element("testsuites"))
        for number in range(minimum):
            ET.SubElement(document, "testcase", name=f"{prefix}[{number}]")
    for filename, document in documents.items():
        ET.ElementTree(document).write(tmp_path.parent / filename)
    report.write_text(json.dumps(data), encoding="utf-8")
    return module, tmp_path, report, data


def test_deployment_accepts_complete_report_with_equivalent_text_line_endings(gate):
    module, root, report, _ = gate
    (root / "app.py").write_bytes(b"print('tested')\n")
    assert module.validate(report)["status"] == "passed"


def test_deployment_rejects_source_changed_since_test(gate):
    module, root, report, _ = gate
    (root / "app.py").write_text("print('untested change')\n")
    with pytest.raises(ValueError, match="Source changed"):
        module.validate(report)


@pytest.mark.parametrize("missing", ["protected-rules", "e2e-harness", "architecture", "load", "playwright", "backend-static", "backend", "dashboard-types", "web-asset-build", "postgres-contract", "process-lifecycle", "task-delivery-enable", "task-delivery-browser", "task-delivery-contracts", "auction-houses-on", "auction-houses-on-browser", "auction-houses-off", "auction-houses-off-browser", "auction-houses-contracts"])
def test_deployment_rejects_partial_quality_reports(gate, missing):
    module, _, report, data = gate
    data["steps"] = [step for step in data["steps"] if step["name"] != missing]
    report.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(ValueError, match="complete passing"):
        module.validate(report)


@pytest.mark.parametrize("problem", ["skipped", "failure", "error", "missing"])
@pytest.mark.parametrize("filename", ["backend.xml", "task-delivery-browser.xml", "auction-houses-on-browser.xml", "auction-houses-off-browser.xml"])
def test_deployment_requires_executed_business_scenarios_even_when_stages_are_green(gate, problem, filename):
    import xml.etree.ElementTree as ET
    module, _, report, _ = gate
    document = ET.parse(report.parent / filename)
    case = next(document.getroot().iter("testcase"))
    if problem == "missing": document.getroot().remove(case)
    else: ET.SubElement(case, problem)
    document.write(report.parent / filename)
    with pytest.raises(ValueError, match="Business contract"):
        module.validate(report)


def test_deferred_admin_hci_is_explicit_and_never_counted_as_passed(gate):
    module, _, report, _ = gate
    coverage = module.business_contracts(report.parent)
    deferred = [entry for entry in coverage if entry.get("status") == "deferred"]
    assert len(deferred) == 13
    assert {entry[0] for entry in module.DEFERRED_HCI_ADMIN_CONTRACTS} == {entry["id"] for entry in deferred}
    assert all("passed_variants" not in entry and entry["reason"] for entry in deferred)
    assert any(entry["id"] == "hr-only-admin-entry" and entry["passed_variants"] >= 6 for entry in coverage)


@pytest.mark.parametrize("problem", [None, "skipped", "missing"])
def test_integration_gate_requires_executed_points_without_other_suite_documents(gate, problem):
    import xml.etree.ElementTree as ET
    module, root, report, _ = gate
    folder = root / "points-only"
    folder.mkdir()
    document = ET.parse(report.parent / "task-delivery-browser.xml")
    case = next(document.getroot().iter("testcase"))
    if problem == "missing":
        document.getroot().remove(case)
    elif problem:
        ET.SubElement(case, problem)
    document.write(folder / "task-delivery-browser.xml")
    if problem:
        with pytest.raises(ValueError, match="Business contract task-points"):
            module.business_contracts(folder, filenames={"task-delivery-browser.xml"})
    else:
        coverage = module.business_contracts(folder, filenames={"task-delivery-browser.xml"})
        assert len(coverage) >= 7
        assert all(row["id"].startswith("task-points-") and row["passed_variants"] == 1 for row in coverage)


@pytest.mark.parametrize("problem", ["skipped", "failure", "error", "missing"])
def test_hr_only_entry_contract_still_requires_all_executed_routes(gate, problem):
    import xml.etree.ElementTree as ET
    module, _, report, _ = gate
    document = ET.parse(report.parent / "hci-browser.xml")
    case = next(case for case in document.getroot().iter("testcase") if case.get("name", "").startswith("HR-only admin entry redirects"))
    if problem == "missing":
        document.getroot().remove(case)
    else:
        ET.SubElement(case, problem)
    document.write(report.parent / "hci-browser.xml")
    with pytest.raises(ValueError, match="Business contract hr-only-admin-entry"):
        module.validate(report)
