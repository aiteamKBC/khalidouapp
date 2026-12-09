"""Import privately compiled source packages as DRAFTS. Never publishes content.

Dry-run is the default. --apply requires an existing authorized admin access token
in KHALIDUO_HCI_IMPORT_TOKEN and an explicit Khaliduo API base URL. No credentials
are saved; redirects are refused. Output contains codes/counts/status only.
"""

import argparse
import json
import os
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Client:
    def __init__(self, base, token):
        parsed = urlsplit(base)
        local = parsed.hostname in {"localhost", "127.0.0.1", "::1"}
        if (
            parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.path.rstrip("/") != "/api/v1"
            or (
                not local
                and (
                    parsed.scheme != "https"
                    or parsed.hostname != "api.khaliduoapp.kentbusinesscollege.net"
                )
            )
            or parsed.scheme not in {"http", "https"}
        ):
            raise ValueError(
                "Choose the explicit existing Khaliduo HTTPS API or an authorized local fixture API."
            )
        self.base, self.token = base.rstrip("/"), token
        self.opener = build_opener(NoRedirect())

    def call(self, method, path, payload=None):
        request = Request(
            self.base + "/hci" + path,
            data=json.dumps(payload, ensure_ascii=False).encode("utf-8")
            if payload is not None
            else None,
            headers={
                "Authorization": "Bearer " + self.token,
                "Content-Type": "application/json",
            },
            method=method,
        )
        try:
            with self.opener.open(request, timeout=30) as response:
                result = json.loads(response.read(5 * 1024 * 1024))
                return result["data"], result.get("meta", {})
        except HTTPError as error:
            # Never print submitted keys, response payloads or bearer credentials.
            raise RuntimeError(
                f"Import request failed with HTTP {error.code}; inspect the scoped server error privately."
            ) from None

    def pages(self, path):
        for page in range(1, 101):
            rows, meta = self.call(
                "GET",
                path
                + ("&" if "?" in path else "?")
                + urlencode({"page": page, "page_size": 100}),
            )
            yield from rows
            if page >= meta["total_pages"]:
                return
        raise RuntimeError("The bounded import inventory exceeded 100 pages.")


def existing_source(client: Client, instrument_id: str, source_hash: str) -> bool:
    # Version lists deliberately omit source bodies/metadata. Read explicit
    # metadata only, with a bounded history walk; never download assessor keys.
    for index, summary in enumerate(
        client.pages(f"/content/instruments/{instrument_id}/versions")
    ):
        if index >= 100:
            raise ValueError(
                "This instrument exceeds the 100-version import lookup budget; review its source history manually."
            )
        version, _ = client.call("GET", f"/content/versions/{summary['id']}")
        if version["source"]["sha256"] == source_hash:
            return True
    return False


def run(directory: Path, base: str | None, apply: bool):
    packages = []
    for path in sorted(directory.glob("*.json")):
        if path.name == "inventory.json":
            continue
        package = json.loads(path.read_text(encoding="utf-8"))
        restricted = json.loads(
            (directory / "restricted-assessor" / path.name).read_text(encoding="utf-8")
        )
        packages.append((package, restricted))
    if not apply:
        return {
            "apply": False,
            "instruments": len(packages),
            "items": sum(len(p["draft"]["items"]) for p, _ in packages),
            "published": 0,
        }
    token = os.environ.get("KHALIDUO_HCI_IMPORT_TOKEN", "")
    if not base or not token:
        raise ValueError(
            "--apply requires --api and the private KHALIDUO_HCI_IMPORT_TOKEN environment variable."
        )
    client = Client(base, token)
    context, _ = client.call("GET", "/context")
    if (
        not {"hci.content.manage", "hci.assessor.manage"}
        <= set(context["capabilities"])
        or context["data_scope"] != "company"
    ):
        raise ValueError(
            "The current account lacks the minimum source-import capabilities/company scope."
        )
    imported = existing = 0
    for package, restricted in packages:
        instrument = package["instrument"]
        parents = [
            row
            for row in client.pages(
                "/content/instruments?" + urlencode({"search": instrument["code"]})
            )
            if row["code"] == instrument["code"]
        ]
        if parents:
            parent = parents[0]
            if any(
                parent[key] != instrument[key] for key in ("module", "classification")
            ):
                raise ValueError(
                    "An existing source code has a different module/privacy classification."
                )
        else:
            parent, _ = client.call("POST", "/content/instruments", instrument)
        if existing_source(client, parent["id"], package["draft"]["source"]["sha256"]):
            # Preserve manual edits and incomplete uploads; never silently replace an existing source.
            existing += 1
            continue
        version, _ = client.call(
            "POST", f"/content/instruments/{parent['id']}/versions", package["draft"]
        )
        review, _ = client.call(
            "PUT",
            f"/content/versions/{version['id']}/assessor?expected_revision={version['revision']}",
            restricted["assessor"],
        )
        client.call(
            "PUT",
            f"/versions/{version['id']}/scoring",
            {**restricted["scoring"], "expected_revision": review["revision"]},
        )
        imported += 1
    return {
        "apply": True,
        "imported_drafts": imported,
        "existing_preserved": existing,
        "published": 0,
        "review": "Inspect each source, language, stimulus, form and governance state before publication.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--api")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    try:
        print(json.dumps(run(args.directory, args.api, args.apply)))
    except (ValueError, RuntimeError):
        print(
            "Draft import stopped. Existing content was not overwritten; inspect the private operation context.",
            file=sys.stderr,
        )
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
