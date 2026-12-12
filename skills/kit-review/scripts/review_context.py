#!/usr/bin/env python3
"""Collect bounded Git review metadata; never run tests or change repository files.

The fingerprint covers selected changed non-secret files plus Git/index identity.
It does not attest the full environment, ignored files, or unchanged dirty files
outside a selected path. Use the project's exact-source release report when required.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys


class ContextError(Exception):
    pass


def git(repo: Path, *args: str, optional: bool = False) -> bytes:
    env = os.environ.copy()
    env["GIT_OPTIONAL_LOCKS"] = "0"
    result = subprocess.run(
        ["git", "-c", "core.fsmonitor=false", "-C", str(repo), *args],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env, check=False,
    )
    if result.returncode and not optional:
        # Do not echo arbitrary Git configuration, remote URLs or command output.
        raise ContextError("Git metadata command failed; verify repository and comparison ref")
    return result.stdout if result.returncode == 0 else b""


def strings(raw: bytes) -> list[str]:
    return [value.decode("utf-8", "surrogateescape") for value in raw.split(b"\0") if value]


def parse_changes(raw: bytes) -> dict[str, str]:
    entries = strings(raw)
    if len(entries) % 2:
        raise ContextError("Unexpected Git name-status result")
    return dict(zip(entries[1::2], entries[::2]))


def selected(path: str, paths: list[str]) -> bool:
    return not paths or any(path == prefix or path.startswith(prefix + "/") for prefix in paths)


def secret_path(path: str) -> bool:
    parts = PurePosixPath(path).parts
    name = parts[-1].lower()
    return (
        any(part.lower() in {".ssh", ".aws", ".azure", ".gnupg"} for part in parts)
        or name == ".env" or name.startswith(".env.") or name in {".envrc", "credentials", "credentials.json", "secrets.json"}
        or name.endswith((".pem", ".pfx", ".p12", ".key", ".jks"))
    )


def normalize_paths(paths: list[str]) -> list[str]:
    result = []
    for value in paths:
        path = PurePosixPath(value.replace("\\", "/"))
        if path.is_absolute() or ".." in path.parts or ":" in value:
            raise ContextError("Review paths must be relative paths inside the repository")
        normalized = path.as_posix().rstrip("/")
        if normalized == ".":
            continue
        result.append(normalized)
    return sorted(set(result))


def digest_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def collect(repo: Path, base: str | None, paths: list[str]) -> dict:
    root_raw = git(repo, "rev-parse", "--show-toplevel").decode().strip()
    root = Path(root_raw).resolve()
    head = git(root, "rev-parse", "--verify", "HEAD").decode().strip()
    scope = normalize_paths(paths)
    base_commit = None
    anchor = "HEAD"
    if base:
        base_commit = git(root, "rev-parse", "--verify", "--end-of-options", base + "^{commit}").decode().strip()
        anchor = git(root, "merge-base", head, base_commit).decode().strip()
    common = ("--name-status", "-z", "--no-renames", "--no-ext-diff", "--no-textconv")
    changes = parse_changes(git(root, "diff", *common, anchor, "--"))
    staged = parse_changes(git(root, "diff", "--cached", *common, "HEAD", "--"))
    unstaged = set(strings(git(root, "diff", "--name-only", "-z", "--no-ext-diff", "--no-textconv", "--")))
    # A staged change may be undone only in the working file. Still review its
    # index variant; a later commit would publish something the tests did not run.
    for path, status in staged.items():
        changes.setdefault(path, status)
    for path in strings(git(root, "ls-files", "--others", "--exclude-standard", "-z")):
        changes.setdefault(path, "??")
    files = []
    for name, status in sorted(changes.items()):
        if not selected(name, scope):
            continue
        row = {"path": name, "status": status, "staged": name in staged, "index_differs_from_worktree": name in unstaged}
        if secret_path(name):
            row["content_state"] = "excluded_sensitive_path"
            files.append(row)
            continue
        path = root / name
        try:
            # Never follow a changed symlink/junction or a parent escaping scope.
            if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
                row["content_state"] = "link_not_followed"
            elif not path.resolve().is_relative_to(root):
                row["content_state"] = "outside_repository_not_read"
            elif path.is_file():
                before = path.stat()
                row.update(content_state="hashed", bytes=before.st_size, sha256=digest_file(path))
                after = path.stat()
                if (before.st_size, before.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
                    row["content_state"] = "changed_during_read"
            else:
                row["content_state"] = "absent_or_non_file"
        except OSError:
            row["content_state"] = "unreadable"
        if name in staged:
            index = strings(git(root, "ls-files", "--stage", "-z", "--", name))
            # Retain object IDs, never index content or absolute paths.
            row["index_objects"] = [entry.partition("\t")[0] for entry in index]
        files.append(row)
    identity = {"head": head, "base_commit": base_commit, "comparison_anchor": anchor, "selected_paths": scope, "files": files}
    canonical = json.dumps(identity, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()
    return {
        **identity,
        "context_fingerprint": hashlib.sha256(canonical).hexdigest(),
        "fingerprint_kind": "selected_changed_non_secret_files_and_git_index",
        "outside_selected_scope_changes": sum(not selected(name, scope) for name in changes),
        "sensitive_paths_excluded": sum(row["content_state"] == "excluded_sensitive_path" for row in files),
        "snapshot_complete_for_selected_non_secret_files": not any(row["content_state"] in {"changed_during_read", "unreadable", "outside_repository_not_read", "link_not_followed"} for row in files),
        "tests_executed": False,
        "readiness_verdict": "not_assessed",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path.cwd())
    parser.add_argument("--base", help="Known branch/ref; compare current work against its merge-base with HEAD")
    parser.add_argument("--path", action="append", default=[], help="Repeat to restrict metadata to a repository-relative file or directory")
    parser.add_argument("--summary", action="store_true", help="Compact first pass: at most 30 paths, no per-file hash expansion")
    args = parser.parse_args()
    try:
        result = collect(args.repo, args.base, args.path)
        if args.summary:
            files = result["files"]
            result = {key: value for key, value in result.items() if key != "files"}
            result.update(
                selected_change_count=len(files),
                listed_files=[{"path": row["path"], "status": row["status"]} for row in files[:30]],
                remaining_file_count=max(0, len(files) - 30),
                complete_file_inventory_in_output=len(files) <= 30,
            )
        print(json.dumps(result, indent=2, ensure_ascii=True))
        return 0
    except (ContextError, OSError) as exc:
        print(json.dumps({"error": str(exc) if isinstance(exc, ContextError) else "Repository metadata unavailable", "tests_executed": False}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
