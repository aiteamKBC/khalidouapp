"""Fail visibly if a frozen tracking, privacy or release file changes. No auto-rebaseline option."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / ".github/protected-rules.json"


def digest(path):
    # Git may check out CRLF on Windows and LF in Linux CI.
    return hashlib.sha256(Path(path).read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def matched(path, rule):
    from pathlib import PurePosixPath
    candidate = PurePosixPath(path)
    return any(candidate.match(pattern) or (pattern.endswith("/**") and
               path.startswith(pattern[:-3] + "/")) for pattern in rule["paths"])


def warning(rule, path, detail):
    return (f"BLOCKED [{rule['id']}] {path}: {detail}\n"
            f"التعديل متوقف لأنه يمس قاعدة محمية. {rule['risk_ar']}\n"
            "راجع docs/protected-rules.md. لا تعدّل البصمات أو تتجاوز الاختبارات لتمرير التغيير.")


def violations(root, manifest, paths=None):
    root = Path(root).resolve()
    rules = manifest["rules"]
    if paths is not None:
        issues = []
        for path in paths:
            candidate = Path(path)
            candidate = candidate if candidate.is_absolute() else root / candidate
            try:
                relative = candidate.resolve().relative_to(root).as_posix()
            except ValueError:
                issues.append(f"BLOCKED: proposed path is outside this repository: {path}")
                continue
            for rule in rules:
                if matched(relative, rule):
                    issues.append(warning(rule, relative, "protected path: review before editing"))
        return issues
    issues = []
    baseline = manifest["files"]
    for relative, expected in baseline.items():
        file = root / relative
        rule = next(rule for rule in rules if rule["id"] == expected["rule"])
        if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(root):
            issues.append(warning(rule, relative, "missing, moved or symbolic-link file"))
        elif digest(file) != expected["sha256"]:
            issues.append(warning(rule, relative, "contents differ from the reviewed baseline"))
    # Additions to protected trees must be reviewed too; moving a policy into a
    # new file must not silently evade the existing-file hash checks.
    for rule in rules:
        for pattern in rule["paths"]:
            scan = pattern + "/*" if pattern.endswith("/**") else pattern
            for file in root.glob(scan):
                if file.is_file() and file.suffix not in {".pyc", ".pyo"} and "__pycache__" not in file.parts:
                    relative = file.relative_to(root).as_posix()
                    if relative not in baseline and relative != ".github/protected-rules.json":
                        issues.append(warning(rule, relative, "new file in a protected area"))
    return sorted(set(issues))


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--paths", nargs="+", help="preflight proposed paths before editing")
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_text(encoding="utf8"))
    issues = violations(ROOT, manifest, args.paths)
    if issues:
        print("\n\n".join(issues))
        return 1
    print("Protected rules passed: reviewed tracking, privacy and release files are unchanged.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
