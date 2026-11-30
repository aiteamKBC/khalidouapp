import importlib.util
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import HTTPError
from urllib.request import urlopen

import pytest

source = Path(__file__).resolve().parents[2] / "scripts/operations/preserve_web_assets.py"
spec = importlib.util.spec_from_file_location("preserve_web_assets", source)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
preserve = module.preserve_web_assets


def build(root, name, assets):
    output = root / name
    for name, contents in assets.items():
        path = output / "public/assets" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(contents)
    return output


def test_previous_lazy_route_and_its_dependency_survive_deployment_over_http(tmp_path):
    current = build(
        tmp_path,
        ".output",
        {"report-old.js": b"import './shared-old.js'", "shared-old.js": b"export const v=1"},
    )
    staged = build(tmp_path, ".output.next-new", {"report-new.js": b"export const v=2"})

    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(QuietHandler, directory=str(staged / "public"))
    ) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}/assets/"
        try:
            with pytest.raises(HTTPError) as missing:
                urlopen(base + "report-old.js")
            assert missing.value.code == 404
            result = preserve(current, staged)
            assert result["copied_files"] == 2
            for name in ["report-old.js", "shared-old.js"]:
                with urlopen(base + name) as response:
                    assert response.status == 200
                    assert response.read() == (current / "public/assets" / name).read_bytes()
        finally:
            server.shutdown()
            thread.join(timeout=5)


def test_web_asset_generations_stay_bounded_across_repeated_releases(tmp_path):
    current = build(tmp_path, ".output", {"v0.js": b"0"})
    for version in range(1, 5):
        staged = build(
            tmp_path, f".output.next-{version}", {f"v{version}.js": str(version).encode()}
        )
        result = preserve(current, staged)
        assert result["generations"] <= 3
        current.rename(tmp_path / f".output.rollback-{version}")
        staged.rename(current)
    assert {p.name for p in (current / "public/assets").iterdir()} == {"v2.js", "v3.js", "v4.js"}
    assert len(json.loads((current / module.MANIFEST).read_text())["generations"]) == 3


def test_first_retention_release_bootstraps_current_and_last_rollback(tmp_path):
    current = build(tmp_path, ".output", {"current.js": b"current"})
    build(tmp_path, ".output.rollback-old", {"previous.js": b"previous"})
    staged = build(tmp_path, ".output.next-new", {"new.js": b"new"})
    result = preserve(current, staged)
    assert result["legacy_bootstrap"] is True and result["generations"] == 3
    assert (staged / "public/assets/previous.js").read_bytes() == b"previous"


def test_retained_asset_conflicts_never_overwrite_the_new_build(tmp_path):
    current = build(tmp_path, ".output", {"same.js": b"old"})
    staged = build(tmp_path, ".output.next-new", {"same.js": b"new"})
    with pytest.raises(ValueError, match="conflicts"):
        preserve(current, staged)
    assert (staged / "public/assets/same.js").read_bytes() == b"new"
    assert not (staged / module.MANIFEST).exists()


def test_retained_asset_manifest_cannot_copy_outside_public_assets(tmp_path):
    current = build(tmp_path, ".output", {"old.js": b"old"})
    staged = build(tmp_path, ".output.next-new", {"new.js": b"new"})
    (current / module.MANIFEST).write_text(
        json.dumps(
            {
                "version": 1,
                "generations": [{"assets": {"../private.env": {"sha256": "0" * 64, "bytes": 0}}}],
            }
        )
    )
    with pytest.raises(ValueError, match="Invalid retained asset path"):
        preserve(current, staged)
    assert not (staged / "private.env").exists()
