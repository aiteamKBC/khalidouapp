"""Observable tests of fixture isolation and honest benchmark aggregation."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from benchmark import digest, markdown, prepare, read_json, summarize, verify_fixtures


def dataset():
    return {"schema_version": 1, "cases": [
        {"id": "T01", "category": "defective", "allowed_verdicts": ["CHANGES_NEEDED"],
         "files": {"requirements.md": "Keep the contract.\n", "source.py": "value = 1\n"},
         "expected_issues": [{"id": "D1", "kind": "defect", "rationale": "ORACLE_ONLY_ONE"},
                             {"id": "D2", "kind": "defect", "rationale": "ORACLE_ONLY_TWO"}]},
        {"id": "T02", "category": "clean", "allowed_verdicts": ["READY_FOR_REVIEW"],
         "files": {"source.py": "value = 2\n"}, "expected_issues": []}]}


def oracle():
    data = dataset()
    return {"schema_version": 1, "dataset_digest": "3" * 64, "fixture_digest": "1" * 64,
            "cases": [{k: v for k, v in c.items() if k != "files"} for c in data["cases"]]}


def review():
    return {"condition": "sample", "fixture_digest": "1" * 64, "skill_digest": "2" * 64,
            "measurements": {"wall_seconds": 2.5, "total_tokens": None},
            "cases": [{"case_id": "T01", "verdict": "CHANGES_NEEDED", "findings": [{"id": "F1"}]},
                      {"case_id": "T02", "verdict": "READY_FOR_REVIEW", "findings": []}]}


def labels():
    return bind({"sample": {"T01/F1": {"classification": "matched", "expected_id": "D1", "rationale": "Source-checked"}}})


def bind(conditions, truth=None):
    truth = oracle() if truth is None else truth
    return {"schema_version": 1, "dataset_digest": truth["dataset_digest"], "oracle_digest": digest(truth), "conditions": conditions}


class BenchmarkTests(unittest.TestCase):
    def test_prepare_separates_oracle_and_is_repeatable(self):
        with tempfile.TemporaryDirectory() as temp:
            one, two = Path(temp) / "one", Path(temp) / "two"
            a, b = prepare(dataset(), one), prepare(dataset(), two)
            self.assertEqual(a["fixture_digest"], b["fixture_digest"])
            self.assertTrue((one / "oracle.json").is_file())
            fixture_contents = "".join(p.read_text() for p in (one / "fixtures").rglob("*") if p.is_file())
            self.assertNotIn("ORACLE_ONLY_", fixture_contents)
            self.assertEqual(verify_fixtures(read_json(one / "fixture-manifest.json"), one / "fixtures")["files_verified"], 3)

    def test_prepare_rejects_unsafe_and_colliding_paths_before_writes(self):
        for name in ["../escape", "/absolute", "C:/file", "a\\b", "a//b", "a/", "./a", "source.py.", "dir /source.py", "NUL.txt", "aux"]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                data, output = dataset(), Path(temp) / "output"
                data["cases"][0]["files"] = {name: "x"}
                with self.assertRaises(ValueError):
                    prepare(data, output)
                self.assertFalse(output.exists())
        with tempfile.TemporaryDirectory() as temp:
            data = dataset()
            data["cases"][0]["files"] = {"file": "x", "file/child": "y"}
            with self.assertRaises(ValueError):
                prepare(data, Path(temp) / "output")

    def test_existing_output_is_preserved(self):
        with tempfile.TemporaryDirectory() as temp:
            sentinel = Path(temp) / "sentinel"
            sentinel.write_text("keep")
            with self.assertRaises(ValueError):
                prepare(dataset(), temp)
            self.assertEqual(sentinel.read_text(), "keep")

    def test_changed_or_extra_fixture_is_detected(self):
        with tempfile.TemporaryDirectory() as temp:
            out = Path(temp) / "run"
            prepare(dataset(), out)
            manifest = read_json(out / "fixture-manifest.json")
            path = out / "fixtures/T02/source.py"
            path.write_text("changed")
            with self.assertRaises(ValueError):
                verify_fixtures(manifest, out / "fixtures")
            path.write_text("value = 2\n")
            (out / "fixtures/new.txt").write_text("extra")
            with self.assertRaises(ValueError):
                verify_fixtures(manifest, out / "fixtures")

    def test_recall_precision_and_clean_verdict_denominators(self):
        run, judgement = review(), labels()
        run["cases"][1]["findings"] = [{"id": "F2"}]
        run["cases"][1]["verdict"] = "CHANGES_NEEDED"
        judgement["conditions"]["sample"]["T02/F2"] = {"classification": "false_positive", "rationale": "Guard makes this safe"}
        result = summarize(oracle(), [run], judgement)["conditions"][0]
        self.assertEqual((result["matched_defects"], result["expected_defects"]), (1, 2))
        self.assertEqual(result["recall"], 0.5)
        self.assertEqual(result["precision"], 0.5)
        self.assertEqual(result["clean_verdicts_correct"], 0)
        self.assertEqual(result["verdicts_correct"], 1)

    def test_duplicate_does_not_inflate_detection(self):
        run, judgement = review(), labels()
        run["cases"][0]["findings"].append({"id": "F2"})
        judgement["conditions"]["sample"]["T01/F2"] = {"classification": "duplicate", "duplicate_of": "F1", "rationale": "Same defect"}
        result = summarize(oracle(), [run], judgement)["conditions"][0]
        self.assertEqual(result["matched_issues"], 1)
        self.assertEqual(len(result["duplicates"]), 1)
        judgement["conditions"]["sample"]["T01/F2"] = {"classification": "matched", "expected_id": "D1", "rationale": "Attempted double count"}
        with self.assertRaises(ValueError):
            summarize(oracle(), [run], judgement)

    def test_missing_cases_and_ungraded_findings_are_not_dropped(self):
        run = review()
        run["cases"].pop()
        with self.assertRaises(ValueError):
            summarize(oracle(), [run], labels())
        with self.assertRaises(ValueError):
            summarize(oracle(), [review()], bind({"sample": {}}))
        judgement = labels()
        judgement["conditions"]["sample"]["T02/unused"] = {"classification": "false_positive", "rationale": "No such finding"}
        with self.assertRaises(ValueError):
            summarize(oracle(), [review()], judgement)

    def test_unresolved_and_extra_valid_findings_keep_grading_incomplete(self):
        for classification in ["unresolved", "additional_valid"]:
            with self.subTest(classification=classification):
                judgement = bind({"sample": {"T01/F1": {"classification": classification, "rationale": "Needs source/oracle follow-up"}}})
                result = summarize(oracle(), [review()], judgement)["conditions"][0]
                self.assertFalse(result["grading_complete"])
                self.assertIsNone(result["recall"])
                self.assertIsNone(result["precision"])

    def test_fixture_mismatch_and_duplicate_conditions_are_rejected(self):
        run = review()
        run["fixture_digest"] = "0" * 64
        with self.assertRaises(ValueError):
            summarize(oracle(), [run], labels())
        with self.assertRaises(ValueError):
            summarize(oracle(), [review(), review()], labels())

    def test_unknown_usage_remains_unknown_and_invalid_measurements_fail(self):
        result = summarize(oracle(), [review()], labels())
        self.assertIsNone(result["conditions"][0]["measurements"]["total_tokens"])
        self.assertIn("unavailable", markdown(result))
        for measurement in [{"total_tokens": 100}, {"total_tokens": True, "tokens_source": "meter"},
                            {"wall_seconds": -1}, {"wall_seconds": float("inf")}]:
            run = review()
            run["measurements"] = measurement
            with self.subTest(measurement=measurement), self.assertRaises(ValueError):
                summarize(oracle(), [run], labels())

    def test_no_issue_denominator_is_not_a_perfect_score(self):
        truth, run = oracle(), review()
        truth["cases"] = truth["cases"][1:]
        run["cases"] = run["cases"][1:]
        result = summarize(truth, [run], bind({"sample": {}}, truth))["conditions"][0]
        self.assertIsNone(result["recall"])
        self.assertIsNone(result["precision"])
        self.assertEqual(result["clean_verdicts_correct"], 1)

    def test_contradictory_labels_and_oracle_ids_are_rejected(self):
        judgement = bind({"sample": {"T01/F1": {"classification": "false_positive", "expected_id": "D1", "rationale": "Contradictory"}}})
        with self.assertRaises(ValueError):
            summarize(oracle(), [review()], judgement)
        truth = oracle()
        truth["cases"][0]["expected_issues"][1]["id"] = "D1"
        with self.assertRaises(ValueError):
            summarize(truth, [review()], bind(labels()["conditions"], truth))

    def test_missing_findings_is_incomplete_input(self):
        run = review()
        del run["cases"][0]["findings"]
        with self.assertRaises(ValueError):
            summarize(oracle(), [run], bind({"sample": {}}))

    def test_changed_dataset_or_oracle_cannot_reuse_grading(self):
        truth = oracle()
        truth["dataset_digest"] = "4" * 64
        with self.assertRaises(ValueError):
            summarize(truth, [review()], labels())
        truth = oracle()
        truth["cases"][0]["expected_issues"][0]["rationale"] = "Changed truth"
        with self.assertRaises(ValueError):
            summarize(truth, [review()], labels())
        result = summarize(oracle(), [review()], labels())
        self.assertEqual(result["dataset_digest"], oracle()["dataset_digest"])
        self.assertEqual(result["oracle_digest"], digest(oracle()))

    def test_extra_bytecode_or_cache_content_is_not_silently_ignored(self):
        for name in ["unexpected.pyc", "__pycache__/arbitrary.txt"]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temp:
                out = Path(temp) / "run"
                prepare(dataset(), out)
                extra = out / "fixtures" / name
                extra.parent.mkdir(parents=True, exist_ok=True)
                extra.write_bytes(b"unexpected")
                with self.assertRaises(ValueError):
                    verify_fixtures(read_json(out / "fixture-manifest.json"), out / "fixtures")


if __name__ == "__main__":
    unittest.main(verbosity=2)
