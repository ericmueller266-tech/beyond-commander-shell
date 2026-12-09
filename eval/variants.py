"""混元不同配置的对比（模型精度 × 采样温度），同一批 700 道题、同一份产品代码。
用法：python eval/variants.py --results DIR --out eval/results/variants-N
需要：DIR 里有 hymt-v-*.jsonl 和 comet-hymt-v-*.json（由 .github/workflows/hymt-variants.yml 生成）。
注意：分数都是自动指标（COMET-22、chrF++），参考译文是 AI 起草的，没有人工校对。"""
import argparse, glob, json, os, statistics
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
NAMES = {"v-q4t07": "Q4_K_M · 温度 0.7（现在）", "v-q8t07": "Q8_0 · 温度 0.7", "v-q4t02": "Q4_K_M · 温度 0.2", "v-q8t02": "Q8_0 · 温度 0.2"}
CATS = {"single": "单句", "long": "复杂长句", "colloquial": "口语习惯", "ambiguity": "多义（带上下文）", "numbers": "数字日期专名"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    import sacrebleu
    with open(os.path.join(HERE, "testset", "items.jsonl"), encoding="utf-8") as f:
        items = {x["id"]: x for x in (json.loads(l) for l in f if l.strip())}
    recs = defaultdict(dict)
    for p in glob.glob(os.path.join(a.results, "hymt-v-*.jsonl")):
        with open(p, encoding="utf-8") as f:
            for l in f:
                if l.strip():
                    r = json.loads(l)
                    recs[r["channel"] + "-" + r["version"]][r["id"]] = r
    comet = {}
    for p in glob.glob(os.path.join(a.results, "comet-hymt-v-*.json")):
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        comet[d["system"]] = d["scores"]
    systems = [s for s in ["hymt-" + k for k in NAMES] if s in recs]
    common = sorted(set.intersection(*[set(recs[s]) for s in systems])) if systems else []
    rows, lines = [], []
    for s in systems:
        rs = [recs[s][i] for i in common]
        ok = sum(r["ok"] for r in rs)
        cs = [comet.get(s, {}).get(i) for i in common]
        cs = [c for c in cs if c is not None]
        chrf = sacrebleu.corpus_chrf([r["out"] for r in rs], [[items[i]["ref"] for i in common]], word_order=2).score
        ms = sorted(r["ms"] for r in rs if r["ok"])
        per = {}
        for c in CATS:
            ids = [i for i in common if items[i]["cat"] == c]
            v = [comet.get(s, {}).get(i) for i in ids]
            v = [x for x in v if x is not None]
            per[c] = round(statistics.mean(v), 4) if v else None
        row = {"system": s, "name": NAMES[s[5:]], "items": len(rs), "ok": ok, "comet": round(statistics.mean(cs), 4) if cs else None,
               "chrf": round(chrf, 2), "ms_median": ms[len(ms) // 2] if ms else None, "ms_p90": ms[int(len(ms) * 0.9)] if ms else None,
               "cpu_ms_mean": round(statistics.mean([r["cpuMs"] for r in rs if r.get("cpuMs") is not None]) or 0) if any(r.get("cpuMs") is not None for r in rs) else None,
               "rss_mb_max": round(max((r.get("rssKb") or 0) for r in rs) / 1024) if rs else None, "per_cat": per}
        rows.append(row)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump({"common_items": len(common), "rows": rows}, f, ensure_ascii=False, indent=1)
    lines.append("# 混元配置对比（自动指标，未经人工校对）\n")
    lines.append("同一批 %d 道题、同一份产品代码；COMET-22 越高越好（0–1），chrF++ 越高越好（0–100）。\n" % len(common))
    lines.append("| 配置 | 翻出来 | COMET | chrF++ | 耗时中位 | 耗时 P90 | 内存峰值 |")
    lines.append("|---|---|---|---|---|---|---|")
    for r in rows:
        lines.append("| %s | %d/%d | %s | %s | %s ms | %s ms | %s MB |" % (r["name"], r["ok"], r["items"], r["comet"], r["chrf"], r["ms_median"], r["ms_p90"], r["rss_mb_max"]))
    lines.append("\n## 分类 COMET\n")
    lines.append("| 配置 | " + " | ".join(CATS.values()) + " |")
    lines.append("|---|" + "---|" * len(CATS))
    for r in rows:
        lines.append("| %s | %s |" % (r["name"], " | ".join(str(r["per_cat"][c]) for c in CATS)))
    with open(os.path.join(a.out, "REPORT.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
