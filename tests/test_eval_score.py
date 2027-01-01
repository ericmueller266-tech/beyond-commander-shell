"""Offline report regressions. No translation requests, model downloads or historical outputs."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "eval"))
import score
import variants


class EvaluationTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.out = self.root / "report"
        self.first = "S001-zh-en"
        self.second = "S001-es-zh"

    def write(self, name, *records):
        path = self.root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text("".join(json.dumps(r) + "\n" for r in records), encoding="utf-8")

    def row(self, key, ms=10, out="translation", version="v-q4t07"):
        return dict(channel="hymt", version=version, id=key, ms=ms, tries=1, ok=bool(out), out=out)

    def report(self, tool):
        def corpus(hyps, refs, word_order):
            self.assertTrue(hyps)
            self.assertEqual(len(hyps), len(refs[0]))
            self.assertEqual(word_order, 2)
            return SimpleNamespace(score=42)

        class Chrf:
            def __init__(self, word_order):
                self.word_order = word_order

            def sentence_score(self, hyp, refs):
                return SimpleNamespace(score=42)

            def corpus_score(self, hyps, refs):
                return corpus(hyps, refs, self.word_order)

        modules = {"sacrebleu": SimpleNamespace(corpus_chrf=corpus),
                   "sacrebleu.metrics": SimpleNamespace(CHRF=Chrf)}
        args = [tool.__file__] + (["report"] if tool is score else [])
        args += ["--results", str(self.root), "--out", str(self.out)]
        with patch.dict(sys.modules, modules), patch.object(sys, "argv", args), redirect_stdout(io.StringIO()):
            tool.main()
        return json.loads((self.out / "summary.json").read_text(encoding="utf-8"))

    def test_rejects_mixed_shards(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first))
        self.write("hymt-v-q4t07-1.jsonl", self.row(self.first, out="different"))
        for tool in (score, variants):
            with self.subTest(tool=tool.__name__), self.assertRaises(ValueError):
                self.report(tool)

    def test_rejects_duplicate_comet_system(self):
        for suffix in ("a", "b"):
            self.write(f"comet-hymt-v-{suffix}.json", {"system": "hymt-v-q4t07", "scores": {}})
        for tool in (score, variants):
            with self.subTest(tool=tool.__name__), self.assertRaises(ValueError):
                self.report(tool)

    def test_case_sensitive_literal(self):
        item = next(it for key, it in score.load_items().items() if key.startswith("N033-"))
        literal = item["checks"][0]["same"]
        self.assertTrue(score.rule_checks(item, {"out": item["ref"]})["checks"])
        changed = item["ref"].replace(literal, literal.swapcase())
        self.assertFalse(score.rule_checks(item, {"out": changed})["checks"])

    def test_liter_unit_is_not_part_of_bottle(self):
        item = next(it for key, it in score.load_items().items() if key.startswith("N012-") and it["tgt"] == "en")
        for unit in ("L", " l", "-liter", " litres"):
            self.assertTrue(score.rule_checks(item, {"out": f"1.5{unit} per bottle, 12 bottles"})["checks"])
        for unit in ("", " mL", " lb", " milliliters", " kilolitres"):
            self.assertFalse(score.rule_checks(item, {"out": f"1.5{unit} per bottle, 12 bottles"})["checks"])

        for key, item in score.load_items().items():
            if not key.startswith("N012-"):
                continue
            self.assertTrue(score.rule_checks(item, {"out": item["ref"]})["checks"])
            changed = item["ref"].replace("升", "毫升").replace("liter", "milliliter").replace("litro", "mililitro")
            self.assertFalse(score.rule_checks(item, {"out": changed})["checks"])

    def test_variant_report_discloses_missing_systems(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first))
        report = self.report(variants)
        missing = ["hymt-v-q8t07", "hymt-v-q4t02", "hymt-v-q8t02"]
        self.assertEqual(report.get("missing_systems"), missing)
        for name in missing:
            self.assertIn(name, (self.out / "REPORT.md").read_text(encoding="utf-8"))
            self.write(name + "-0.jsonl", self.row(self.first, version=name[5:]))
        self.assertEqual(self.report(variants)["missing_systems"], [])

    def test_variant_latency_and_memory(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first), self.row(self.second, 30))
        row, = self.report(variants)["rows"]
        self.assertEqual(row["ms_median"], 20)
        self.assertIsNone(row["rss_mb_max"])

    def test_incomplete_scores_do_not_change_denominator(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first), self.row(self.second))
        self.write("comet-hymt-v-q4t07.json", {"system": "hymt-v-q4t07", "scores": {self.first: 0.8}})
        row, = self.report(variants)["rows"]
        self.assertIsNone(row["comet"])
        self.assertIsNone(row["per_cat"]["single"])

    def test_unscored_pair_not_counted_as_complete(self):
        for version in ("before", "after"):
            system = "hymt-" + version
            self.write(f"{system}-0.jsonl", self.row(self.first, version=version), self.row(self.second, version=version))
            scores = {self.first: 0.8}
            if version == "before":
                scores[self.second] = 0.9
            self.write(f"comet-{system}.json", {"system": system, "scores": scores})
        pair = self.report(score)["paired"]["hymt:before→after"]
        self.assertEqual(pair["n"], 2)
        self.assertEqual(pair["chrf"]["same"], 2)
        self.assertNotIn("comet", pair)

    def test_no_common_samples(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first))
        self.write("hymt-v-q8t07-0.jsonl", self.row(self.second, version="v-q8t07"))
        report = self.report(variants)
        self.assertEqual(report["common_items"], 0)
        self.assertEqual([r["chrf"] for r in report["rows"]], [None, None])

    def test_empty_and_failed_samples(self):
        self.write("hymt-v-q4t07-0.jsonl", self.row(self.first, out=""), self.row(self.second, out="  "))
        row, = self.report(variants)["rows"]
        self.assertEqual(row["ok"], 0)
        self.assertIsNone(row["ms_median"])
        summary = self.report(score)["systems"]["hymt-v-q4t07"]["all"]
        self.assertEqual(summary["success"], 0)
        self.assertIsNone(summary["latMedian"])
        self.assertEqual(json.loads((self.out / "human-review-key.json").read_text()), {})

    def test_rejected_output_is_not_a_translation(self):
        self.write("hymt-v-q4t07-0.jsonl", dict(self.row(self.first), ok=False, error="rejected"))
        row, = self.report(variants)["rows"]
        self.assertEqual(row["ok"], 0)
        self.assertEqual(self.report(score)["systems"]["hymt-v-q4t07"]["all"]["success"], 0)

    def test_complete_scores_include_zero_and_valid_memory(self):
        self.write("hymt-v-q4t07-0.jsonl", dict(self.row(self.first), rssKb=2048), self.row(self.second, out=""))
        self.write("comet-hymt-v-q4t07.json", {"system": "hymt-v-q4t07", "scores": {self.first: 0.8, self.second: 0}})
        row, = self.report(variants)["rows"]
        self.assertEqual((row["comet"], row["per_cat"]["single"], row["rss_mb_max"]), (0.4, 0.4, 2))
        summary = self.report(score)["systems"]["hymt-v-q4t07"]["all"]
        self.assertEqual((summary["success"], summary["comet"], summary["cometOk"]), (50, 0.4, 0.8))


if __name__ == "__main__":
    unittest.main()
