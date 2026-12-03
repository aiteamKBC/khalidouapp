"""Report advisory warnings for sensitive changes without blocking development."""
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
    return (f"WARNING [{rule['id']}] {path}: {detail}\n"
            f"تنبيه استرشادي: {rule['risk_ar']}\n"
            "راجع docs/protected-rules.md لفهم الأثر، ثم تابع المهمة المطلوبة واختبر النتيجة.")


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
                issues.append(f"WARNING: proposed path is outside this repository; not inspected: {path}")
                continue
            for rule in rules:
                if matched(relative, rule):
                    issues.append(warning(rule, relative, "sensitive path: review the impact"))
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
    # Include new files so the advisory covers changes beyond existing hashes.
    for rule in rules:
        for pattern in rule["paths"]:
            scan = pattern + "/*" if pattern.endswith("/**") else pattern
            for file in root.glob(scan):
                if file.is_file() and file.suffix not in {".pyc", ".pyo"} and "__pycache__" not in file.parts:
                    relative = file.relative_to(root).as_posix()
                    if relative not in baseline and relative != ".github/protected-rules.json":
                        issues.append(warning(rule, relative, "new file in a sensitive area"))
    return sorted(set(issues))


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--paths", nargs="+", help="preflight proposed paths before editing")
    args = parser.parse_args()
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf8"))
        issues = violations(ROOT, manifest, args.paths)
    except (OSError, UnicodeError, ValueError, KeyError, TypeError, StopIteration):
        # This historical reference is informational, not a permission gate.
        # Do not print exception contents: an invalid reference may contain data.
        print("WARNING: Sensitive-change comparison unavailable; check .github/protected-rules.json. "
              "No unchanged-files result is available. Continue the requested work and tests.")
        return 0
    if issues:
        print("\n\n".join(issues))
        print(f"\nAdvisory review: {len(issues)} warning(s). These warnings do not block the requested work.")
    else:
        print("Advisory review: no sensitive paths matched." if args.paths is not None else
              "Advisory review: no differences from the historical sensitive-file baseline.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
