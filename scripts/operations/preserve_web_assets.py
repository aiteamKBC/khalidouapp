"""Keep two prior generations of immutable web assets before swapping a build."""

import argparse
import hashlib
import json
import os
import re
import shutil
from pathlib import Path, PurePosixPath

MANIFEST = "asset-generations.json"


def _asset_path(output: Path, name: str) -> Path:
    relative = PurePosixPath(name)
    if (
        relative.is_absolute()
        or "\\" in name
        or ".." in relative.parts
        or len(relative.parts) < 2
        or relative.parts[0] != "assets"
        or str(relative) != name
    ):
        raise ValueError("Invalid retained asset path")
    root = output / "public"
    target = root.joinpath(*relative.parts)
    if not target.resolve().is_relative_to(root.resolve()):
        raise ValueError("Retained asset escaped its public directory")
    if any(
        path.is_symlink() for path in [target, *target.parents] if path != output.parent
    ):
        raise ValueError("Retained assets cannot use symbolic links")
    return target


def _digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def _inventory(output: Path) -> dict:
    assets = {}
    for path in sorted((output / "public/assets").rglob("*")):
        if path.is_dir():
            continue
        name = path.relative_to(output / "public").as_posix()
        path = _asset_path(output, name)
        assets[name] = {"sha256": _digest(path), "bytes": path.stat().st_size}
    return {"assets": assets}


def _generations(output: Path) -> list[dict]:
    manifest = output / MANIFEST
    if not manifest.exists():
        return [_inventory(output)]
    data = json.loads(manifest.read_text(encoding="utf-8"))
    if data.get("version") != 1 or not isinstance(data.get("generations"), list):
        raise ValueError("Invalid asset generation manifest")
    generations = data["generations"]
    if not 1 <= len(generations) <= 3:
        raise ValueError("Invalid retained generation count")
    for generation in generations:
        for name, entry in generation["assets"].items():
            _asset_path(output, name)
            if not re.fullmatch(r"[a-f0-9]{64}", entry["sha256"]) or entry["bytes"] < 0:
                raise ValueError("Invalid retained asset digest")
    return generations


def preserve_web_assets(current_output: Path, next_output: Path) -> dict:
    if (
        current_output.name != ".output"
        or not next_output.name.startswith(".output.next-")
        or current_output.parent.resolve() != next_output.parent.resolve()
        or current_output.is_symlink()
        or next_output.is_symlink()
    ):
        raise ValueError("Build outputs must share the application's own directory")
    if not next_output.is_dir():
        raise ValueError("The next build must exist before retaining assets")
    newest = _inventory(next_output)
    retained = []
    legacy_bootstrap = False
    if current_output.is_dir():
        retained = [(current_output, item) for item in _generations(current_output)[:2]]
        # Bootstrap the prior deployed generation once. Later manifests already
        # record each build's own inventory, so retention cannot grow recursively.
        if not (current_output / MANIFEST).exists():
            rollbacks = [
                path
                for path in current_output.parent.glob(".output.rollback-*")
                if path.is_dir() and not path.is_symlink()
            ]
            if rollbacks:
                previous = max(rollbacks, key=lambda path: path.stat().st_mtime_ns)
                retained.append((previous, _inventory(previous)))
                legacy_bootstrap = True
        retained = retained[:2]
    copied = 0
    copied_bytes = 0
    for source_output, generation in retained:
        for name, expected in generation["assets"].items():
            source = _asset_path(source_output, name)
            if (
                source.stat().st_size != expected["bytes"]
                or _digest(source) != expected["sha256"]
            ):
                raise ValueError("A retained immutable asset changed")
            target = _asset_path(next_output, name)
            if target.exists():
                if (
                    target.stat().st_size != expected["bytes"]
                    or _digest(target) != expected["sha256"]
                ):
                    raise ValueError("A retained asset conflicts with the new build")
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with source.open("rb") as reader, target.open("xb") as writer:
                shutil.copyfileobj(reader, writer)
                writer.flush()
                os.fsync(writer.fileno())
            copied += 1
            copied_bytes += expected["bytes"]
    manifest = {"version": 1, "generations": [newest, *[item for _, item in retained]]}
    with (next_output / MANIFEST).open("x", encoding="utf-8") as handle:
        json.dump(manifest, handle)
        handle.flush()
        os.fsync(handle.fileno())
    return {
        "status": "passed",
        "generations": len(manifest["generations"]),
        "copied_files": copied,
        "copied_bytes": copied_bytes,
        "legacy_bootstrap": legacy_bootstrap,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--current-output", type=Path, required=True)
    parser.add_argument("--next-output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(preserve_web_assets(args.current_output, args.next_output)))
