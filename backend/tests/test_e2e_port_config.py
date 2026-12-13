"""Independent fixture boundaries for simultaneous workspaces."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("fixture_ports", ROOT / "scripts/e2e_port_config.py")
ports = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ports)


@pytest.mark.parametrize("offset,db,api", [("0", 55432, 8010), ("1000", 56432, 9010), ("5000", 60432, 13010)])
def test_python_and_javascript_fixture_ports_match_known_isolated_endpoints(offset, db, api):
    expected = ports.port_layout(offset)
    assert expected["db"] == db and expected["api"] == api
    script = "import {portLayout} from './e2e/lib/port-layout.mjs'; console.log(JSON.stringify(portLayout(process.argv[1])))"
    actual = json.loads(subprocess.check_output([shutil.which("node"), "--input-type=module", "-e", script, offset], cwd=ROOT, text=True))
    assert all(actual[key] == value for key, value in expected.items())


@pytest.mark.parametrize("value", ["-1", "5001", "0.5", "NaN", "", "1;stop"])
def test_python_fixture_port_offset_rejects_invalid_or_executable_values(value):
    with pytest.raises(ValueError, match="0 to 5000"):
        ports.port_layout(value)
