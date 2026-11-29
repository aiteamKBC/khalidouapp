"""Fail deployment when installed direct runtime requirements do not match."""
from __future__ import annotations

import argparse
import importlib.metadata
import json
from pathlib import Path

from packaging.requirements import Requirement


def requirement_mismatches(path: Path) -> tuple[int, list[dict]]:
    checked = 0
    mismatches = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        requirement = Requirement(line)
        if requirement.marker and not requirement.marker.evaluate():
            continue
        checked += 1
        try:
            installed = importlib.metadata.version(requirement.name)
        except importlib.metadata.PackageNotFoundError:
            installed = None
        if installed is None or not requirement.specifier.contains(installed, prereleases=True):
            mismatches.append({"package": requirement.name, "required": str(requirement.specifier), "installed": installed})
    return checked, mismatches


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--requirements", type=Path, default=Path(__file__).resolve().parents[1] / "requirements.txt")
    parser.add_argument("--bootstrap", type=Path, default=Path(__file__).resolve().parents[1] / "requirements-bootstrap.txt")
    args = parser.parse_args()
    checked, mismatches = requirement_mismatches(args.requirements)
    bootstrap_checked, bootstrap_mismatches = requirement_mismatches(args.bootstrap)
    checked += bootstrap_checked
    mismatches += bootstrap_mismatches
    print(json.dumps({"checked": checked, "mismatches": mismatches, "status": "failed" if mismatches else "passed"}))
    if mismatches:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
