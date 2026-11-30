"""Enforce inward dependencies in the active backend and web application."""

import ast
import importlib.util
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PURE_STDLIB = {
    "__future__",
    "collections",
    "dataclasses",
    "datetime",
    "decimal",
    "enum",
    "fractions",
    "functools",
    "itertools",
    "math",
    "operator",
    "re",
    "statistics",
    "typing",
    "uuid",
    "zoneinfo",
}


def imported_modules(tree: ast.AST, package: str):
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield node.lineno, alias.name
        elif isinstance(node, ast.ImportFrom):
            module = node.module or ""
            if node.level:
                module = importlib.util.resolve_name("." * node.level + module, package)
            yield node.lineno, module
            for alias in node.names:
                if alias.name != "*":
                    yield node.lineno, f"{module}.{alias.name}"
        elif (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id == "__import__"
        ) or (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "import_module"
        ):
            # Dynamic imports can evade a static dependency graph.
            yield node.lineno, "<dynamic-import>"


def backend_violations(app: Path) -> list[str]:
    violations = set()
    for path in sorted(app.rglob("*.py")):
        relative = path.relative_to(app)
        layer = relative.parts[0]
        if layer not in {"domain", "application", "services", "models", "database"}:
            continue
        parts = list(relative.with_suffix("").parts)
        package = ".".join(["app", *parts[:-1]])
        tree = ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
        for line, module in imported_modules(tree, package):
            root = module.split(".")[0]
            forbidden = False
            if layer in {"domain", "application"}:
                inward = (
                    module == "app.domain" or module.startswith("app.domain.")
                ) or (
                    layer == "application"
                    and (
                        module == "app.application"
                        or module.startswith("app.application.")
                    )
                )
                # `from app.domain import ...` produces the parent import too.
                forbidden = not (inward or module == "app" or root in PURE_STDLIB)
            elif layer == "services":
                forbidden = root in {"fastapi", "starlette"} or module.startswith(
                    ("app.api", "app.main")
                )
            else:
                forbidden = module.startswith(
                    (
                        "app.api",
                        "app.main",
                        "app.services",
                        "app.application",
                        "app.schemas",
                    )
                )
            if forbidden:
                violations.add(
                    f"app/{relative.as_posix()}:{line}: {layer} cannot import {module}"
                )
    return sorted(violations)


def main() -> int:
    violations = backend_violations(ROOT / "backend/app")
    if violations:
        print("\n".join(violations))
        return 1
    print("Backend architecture boundaries passed.", flush=True)
    node = shutil.which("node")
    if node is None:
        raise RuntimeError("Node is required to validate frontend architecture")
    return subprocess.run(
        [node, str(ROOT / "frontend/admin-dashboard/scripts/check-architecture.mjs")],
        cwd=ROOT,
        check=False,
    ).returncode


if __name__ == "__main__":
    raise SystemExit(main())
