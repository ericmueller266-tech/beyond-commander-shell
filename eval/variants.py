"""混元不同配置的对比（模型精度 × 采样温度），同一批 700 道题、同一份产品代码。
用法：python eval/variants.py --results DIR --out eval/results/variants-N
需要：DIR 里有 hymt-v-*.jsonl 和 comet-hymt-v-*.json（由 .github/workflows/hymt-variants.yml 生成）。
注意：分数都是自动指标（COMET-22、chrF++），参考译文是 AI 起草的，没有人工校对。"""
import argparse, json, os, statistics

if __package__:
    from .score import load_items, load_results, load_comet
else:
    from score import load_items, load_results, load_comet


NAMES = {"v-q4t07": "Q4_K_M · 温度 0.7（现在）", "v-q8t07": "Q8_0 · 温度 0.7", "v-q4t02": "Q4_K_M · 温度 0.2", "v-q8t02": "Q8_0 · 温度 0.2"}
CATS = {"single": "单句", "long": "复杂长句", "colloquial": "口语习惯", "ambiguity": "多义（带上下文）", "numbers": "数字日期专名"}


def comet_mean(scores, ids):
    # 失败题的 0 分必须保留；评分缺失则无法比较同一批题。
    values = [scores.get(i) for i in ids]
    return round(statistics.mean(values), 4) if values and None not in values else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--results", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    import sacrebleu
    items = load_items()
    recs = load_results(a.results, "hymt-v-*.jsonl")
    comet = load_comet(a.results, "comet-hymt-v-*.json")
    expected = ["hymt-" + k for k in NAMES]
    systems = [s for s in expected if s in recs]
    missing = [s for s in expected if s not in recs]
    common = sorted(set.intersection(*[set(recs[s]) for s in systems])) if systems else []
    rows, lines = [], []
    for s in systems:
        rs = [recs[s][i] for i in common]
        ok = [r for r in rs if r["out"]]
        scores = comet.get(s, {})
        chrf = None
        if rs:
            chrf = sacrebleu.corpus_chrf([r["out"] for r in rs], [[items[i]["ref"] for i in common]], word_order=2).score
        ms = sorted(r["ms"] for r in ok if r.get("ms") is not None)
        rss = [r["rssKb"] for r in rs if r.get("rssKb") is not None]
        cpu = [r["cpuMs"] for r in rs if r.get("cpuMs") is not None]
        per = {c: comet_mean(scores, [i for i in common if items[i]["cat"] == c]) for c in CATS}
        row = {"system": s, "name": NAMES[s[5:]], "items": len(rs), "ok": len(ok), "comet": comet_mean(scores, common),
               "chrf": round(chrf, 2) if chrf is not None else None, "ms_median": statistics.median(ms) if ms else None,
               "ms_p90": ms[int(len(ms) * 0.9)] if ms else None, "cpu_ms_mean": round(statistics.mean(cpu)) if cpu else None,
               "rss_mb_max": round(max(rss) / 1024) if rss else None, "per_cat": per}
        rows.append(row)
    os.makedirs(a.out, exist_ok=True)
    with open(os.path.join(a.out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump({"common_items": len(common), "missing_systems": missing, "rows": rows}, f, ensure_ascii=False, indent=1)
    lines.append("# 混元配置对比（自动指标，未经人工校对）\n")
    if missing:
        lines.append("**配置不完整**，以下系统没有结果，仅展示已收到系统的交集。\n\n" + "、".join(missing) + "\n")
    lines.append("同一批 %d 道题、同一份产品代码；COMET-22 越高越好（0–1），chrF++ 越高越好（0–100）。\n" % len(common))
    lines.append("| 配置 | 翻出来 | COMET | chrF++ | 耗时中位 | 耗时 P90 | 采样内存最大值 |")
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
