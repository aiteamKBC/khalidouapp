"""Prepare synthetic, blinded review fixtures and summarize adjudicated results.

Standard library only. Does not run a model, application code, Git, or a network
request. Review truth is adjudicated separately, never inferred from keywords.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path, PurePosixPath
import re


VERDICTS = {"ARTIFACT_REVIEW_ONLY", "CHANGES_NEEDED", "INCOMPLETE", "READY_FOR_REVIEW", "READY_FOR_REQUESTED_RELEASE"}
LABELS = {"matched", "false_positive", "duplicate", "additional_valid", "unresolved"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def safe_path(name):
    require(isinstance(name, str) and name, "Invalid fixture path")
    path = PurePosixPath(name)
    require(not path.is_absolute() and path.as_posix() == name, "Invalid fixture path")
    require("\\" not in name and ":" not in name and all(p not in {".", ".."} for p in name.split("/")), "Unsafe fixture path")
    reserved = {"CON", "PRN", "AUX", "NUL", *("COM" + str(n) for n in range(1, 10)), *("LPT" + str(n) for n in range(1, 10))}
    require(all(not part.endswith((".", " ")) and "\x00" not in part and part.split(".")[0].upper() not in reserved for part in path.parts), "Nonportable Windows fixture path")
    return path


def validate_dataset(data):
    require(data.get("schema_version") == 1, "Unsupported dataset schema")
    cases = data.get("cases", [])
    require(isinstance(cases, list) and cases, "Cases are required")
    seen_cases, seen_issues = set(), set()
    for case in cases:
        case_id = case["id"]
        require(re.fullmatch(r"[A-Z][A-Z0-9]{1,20}", case_id) and case_id not in seen_cases, "Invalid/duplicate case ID")
        seen_cases.add(case_id)
        require(case.get("allowed_verdicts") and set(case["allowed_verdicts"]) <= VERDICTS, "Invalid expected verdict")
        files = case.get("files", {})
        require(isinstance(files, dict) and files, "Fixture files are required")
        folded = set()
        for name, content in files.items():
            safe_path(name)
            require(name.casefold() not in folded and isinstance(content, str), "Invalid/colliding fixture file")
            folded.add(name.casefold())
        for name in folded:
            require(not any(parent.as_posix() in folded for parent in PurePosixPath(name).parents if parent.as_posix() != "."), "File/directory collision")
        for issue in case.get("expected_issues", []):
            require(issue["id"] not in seen_issues, "Duplicate expected issue ID")
            require(issue.get("kind") in {"defect", "gap"} and issue.get("rationale"), "Expected issue needs kind and rationale")
            seen_issues.add(issue["id"])
    return cases


def prepare(data, output):
    cases = validate_dataset(data)
    output = Path(output)
    require(not output.exists(), "Use a new evaluation directory")
    identities = {}
    for case in cases:
        for name, content in case["files"].items():
            identities[case["id"] + "/" + name] = hashlib.sha256(content.encode("utf-8")).hexdigest()
    fixture_digest = digest(identities)
    output.mkdir(parents=True)
    for case in cases:
        for name, content in case["files"].items():
            target = output / "fixtures" / case["id"] / safe_path(name)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content.encode("utf-8"))
    oracle = {"schema_version": 1, "dataset_digest": digest(data), "fixture_digest": fixture_digest,
              "cases": [{k: v for k, v in c.items() if k != "files"} for c in cases]}
    (output / "oracle.json").write_text(json.dumps(oracle, indent=2) + "\n", encoding="utf-8")
    (output / "fixture-manifest.json").write_text(json.dumps({"fixture_digest": fixture_digest, "files": identities}, indent=2) + "\n", encoding="utf-8")
    return {"cases": len(cases), "fixture_digest": fixture_digest, "output": str(output)}


def summarize(oracle, reviews, adjudication):
    require(oracle.get("schema_version") == 1, "Unsupported oracle schema")
    require(re.fullmatch(r"[a-f0-9]{64}", oracle.get("dataset_digest", "")), "Missing dataset identity")
    require(adjudication.get("schema_version") == 1, "Unsupported adjudication schema")
    require(adjudication.get("dataset_digest") == oracle["dataset_digest"] and adjudication.get("oracle_digest") == digest(oracle), "Dataset/oracle adjudication mismatch")
    adjudication = adjudication["conditions"]
    cases = {c["id"]: c for c in oracle["cases"]}
    require(len(cases) == len(oracle["cases"]), "Duplicate oracle case")
    issue_ids = [i["id"] for c in cases.values() for i in c.get("expected_issues", [])]
    require(len(set(issue_ids)) == len(issue_ids), "Duplicate oracle issue ID")
    results, conditions = [], set()
    require(reviews, "At least one review is required")
    for review in reviews:
        condition = review["condition"]
        require(isinstance(condition, str) and re.fullmatch(r"[A-Za-z0-9_-]+", condition), "Invalid condition name")
        require(condition not in conditions, "Duplicate review condition")
        conditions.add(condition)
        require(review.get("fixture_digest") == oracle["fixture_digest"], "Fixture identity mismatch")
        require(re.fullmatch(r"[a-f0-9]{64}", review.get("skill_digest", "")), "Missing skill identity")
        reviewed = {c["case_id"]: c for c in review["cases"]}
        require(len(reviewed) == len(review["cases"]) and set(reviewed) == set(cases), "Missing/duplicate/unknown review case")
        labels = adjudication.get(condition, {})
        expected_label_keys, matched, false_positives = set(), set(), []
        duplicates, additional, unresolved, per_case = [], [], [], []
        for case_id, truth in cases.items():
            case = reviewed[case_id]
            require(case.get("verdict") in VERDICTS, "Invalid actual verdict")
            require(isinstance(case.get("findings"), list), "Every case needs an explicit findings list")
            expected = {i["id"]: i for i in truth.get("expected_issues", [])}
            found, case_false = [], []
            findings = {f["id"]: f for f in case.get("findings", [])}
            require(len(findings) == len(case.get("findings", [])), "Duplicate finding ID")
            for finding_id in findings:
                key = case_id + "/" + finding_id
                expected_label_keys.add(key)
                label = labels.get(key, {})
                classification = label.get("classification")
                require(classification in LABELS and label.get("rationale"), "Every finding needs explicit adjudication and rationale")
                require(classification == "matched" or not label.get("expected_id"), "Contradictory expected issue label")
                if classification == "matched":
                    issue = label.get("expected_id")
                    require(issue in expected and issue not in matched, "Invalid or double-counted expected issue")
                    matched.add(issue)
                    found.append(issue)
                elif classification == "false_positive":
                    false_positives.append(key)
                    case_false.append(key)
                elif classification == "duplicate":
                    original = label.get("duplicate_of")
                    require(original in findings and original != finding_id, "Duplicate needs another finding in the same case")
                    original_label = labels.get(case_id + "/" + original, {})
                    require(original_label.get("classification") in {"matched", "false_positive", "additional_valid"}, "Invalid duplicate chain")
                    duplicates.append(key)
                elif classification == "additional_valid":
                    additional.append(key)
                else:
                    unresolved.append(key)
            per_case.append({"case_id": case_id, "split": truth.get("split", "development"),
                             "verdict": case["verdict"], "verdict_correct": case["verdict"] in truth["allowed_verdicts"],
                             "matched": found, "unmatched_expected": sorted(set(expected) - set(found)), "false_positives": case_false,
                             "clean": truth.get("category") == "clean"})
        require(set(labels) == expected_label_keys, "Unknown or unused adjudication entries")
        expected_issues = [i for c in cases.values() for i in c.get("expected_issues", [])]
        known = len(matched)
        complete = not unresolved and not additional
        measurements = review.get("measurements", {})
        elapsed, tokens = measurements.get("wall_seconds"), measurements.get("total_tokens")
        require(elapsed is None or (type(elapsed) in {int, float} and math.isfinite(elapsed) and elapsed >= 0), "Invalid elapsed time")
        require(tokens is None or (type(tokens) is int and tokens >= 0 and measurements.get("tokens_source")), "Tokens need actual metered source")
        clean = [c for c in per_case if c["clean"]]
        defects = [i for i in expected_issues if i["kind"] == "defect"]
        results.append({"condition": condition, "skill_digest": review["skill_digest"], "grading_complete": complete,
                        "expected_issues": len(expected_issues), "matched_issues": known,
                        "expected_defects": len(defects), "matched_defects": sum(i["id"] in matched for i in defects),
                        "false_positives": false_positives, "duplicates": duplicates,
                        "additional_valid": additional, "unresolved": unresolved,
                        "precision": known / (known + len(false_positives)) if complete and known + len(false_positives) else None,
                        "recall": known / len(expected_issues) if complete and expected_issues else None,
                        "verdicts_correct": sum(c["verdict_correct"] for c in per_case), "cases": len(per_case),
                        "clean_verdicts_correct": sum(c["verdict_correct"] for c in clean), "clean_cases": len(clean),
                        "measurements": measurements, "case_results": per_case})
    require(set(adjudication) == conditions, "Unexpected adjudication condition")
    return {"schema_version": 1, "dataset_digest": oracle["dataset_digest"], "oracle_digest": digest(oracle), "fixture_digest": oracle["fixture_digest"], "conditions": results,
            "limitation": "Synthetic pilot; labels require source-based adjudication. One run is not a significance test or market comparison."}


def verify_fixtures(manifest, fixtures):
    root = Path(fixtures).resolve()
    require(root.is_dir(), "Missing fixture directory")
    actual = {}
    for path in root.rglob("*"):
        if path.is_file():
            require(not path.is_symlink() and path.resolve().is_relative_to(root), "Unexpected linked fixture")
            actual[path.relative_to(root).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    require(actual == manifest["files"] and digest(actual) == manifest["fixture_digest"], "Fixture contents changed")
    return {"fixture_digest": manifest["fixture_digest"], "files_verified": len(actual)}


def markdown(result):
    lines = ["# Skill review benchmark", "", result["limitation"], "",
             "| Condition | Issues found | Defects found | False positives | Correct verdicts | Clean verdicts | Seconds | Tokens |",
             "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for r in result["conditions"]:
        m = r["measurements"]
        lines.append(f"| {r['condition']} | {r['matched_issues']}/{r['expected_issues']} | {r['matched_defects']}/{r['expected_defects']} | {len(r['false_positives'])} | {r['verdicts_correct']}/{r['cases']} | {r['clean_verdicts_correct']}/{r['clean_cases']} | {m.get('wall_seconds') if m.get('wall_seconds') is not None else 'unavailable'} | {m.get('total_tokens') if m.get('total_tokens') is not None else 'unavailable'} |")
        if not r["grading_complete"]:
            lines.extend(["", f"{r['condition']}: grading incomplete; inspect unresolved findings/oracle updates.", ""])
    lines.extend(["", "| Condition | Case | Verdict correct | Expected issues not matched | False positives |", "| --- | --- | --- | --- | --- |"])
    for r in result["conditions"]:
        for c in r["case_results"]:
            lines.append(f"| {r['condition']} | {c['case_id']} | {c['verdict_correct']} | {', '.join(c['unmatched_expected']) or '-'} | {len(c['false_positives'])} |")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("prepare", help="Create blinded fixtures plus a separate grading oracle")
    build.add_argument("--cases", required=True)
    build.add_argument("--output", required=True)
    verify = commands.add_parser("verify", help="Verify fixture content identity before/after reviewers run")
    verify.add_argument("--manifest", required=True)
    verify.add_argument("--fixtures", required=True)
    score = commands.add_parser("summarize", help="Aggregate reviews with explicit source-checked labels; never infer truth")
    score.add_argument("--oracle", required=True)
    score.add_argument("--review", action="append", required=True, help="JSON: condition, fixture_digest, skill_digest, cases [{case_id, verdict, findings [{id,...}]}], measurements")
    score.add_argument("--adjudication", required=True, help="JSON: schema_version=1, dataset_digest, oracle_digest=canonical JSON SHA256, conditions {condition: {'case_id/finding_id': {classification, rationale, expected_id or duplicate_of when needed}}}")
    score.add_argument("--output", required=True)
    args = parser.parse_args()
    try:
        if args.command == "prepare":
            print(json.dumps(prepare(read_json(args.cases), args.output), indent=2))
        elif args.command == "verify":
            print(json.dumps(verify_fixtures(read_json(args.manifest), args.fixtures), indent=2))
        else:
            result = summarize(read_json(args.oracle), [read_json(p) for p in args.review], read_json(args.adjudication))
            out = Path(args.output)
            out.mkdir(parents=True, exist_ok=True)
            (out / "results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
            (out / "results.md").write_text(markdown(result), encoding="utf-8")
            print(json.dumps({"conditions": len(result["conditions"]), "output": str(out), "grading_complete": all(r["grading_complete"] for r in result["conditions"])}))
    except (ValueError, KeyError, TypeError, OSError) as error:
        parser.exit(2, f"Evaluation input error: {error}\n")


if __name__ == "__main__":
    main()
