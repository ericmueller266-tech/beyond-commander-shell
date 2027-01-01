#!/usr/bin/env python3
"""翻译准确性测试的打分和汇总。

  python eval/score.py comet  --results DIR --system hymt-after   # 一个系统的 COMET-22（自动指标，需要 unbabel-comet）
  python eval/score.py report --results DIR --out eval/report      # 规则检查 + chrF++ + 汇总表 + 人工盲评表

所有分数都是自动指标：规则检查（客观可核对）、chrF++ 和 COMET-22（与参考译文比较）。
参考译文由 AI 起草、没有经过人工校对；人工评分要等独立双语评审填盲评表，这里不生成、不估计人工分。
"""
import argparse, glob, json, os, random, re, statistics, sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
HAN = re.compile(r"[㐀-䶿一-鿿豈-﫿]")
LATIN_WORD = re.compile(r"[A-Za-zÀ-ɏ]+")
EN_SW = set("""the a an and or but is are was were be been to of in on at for with this that it i you he she we they my your
his her our their not do does did have has had will would can could should what how why when where who me him them its i'm
it's don't can't i'll you're""".split())
ES_SW = set("""el la los las un una unos unas y o pero es son era fue ser estar está están estoy de del al en con por para que no se
lo le les me te mi mis tu tus su sus nos muy más ya qué cómo cuándo dónde quién yo tú él ella este esta eso esto hay""".split())
EXTRA = re.compile(
    r"(^|\n)\s*(translation|translated text|note|notes|explanation|here is|here's|traducción|nota|注|说明|翻译|译文)\s*[:：]"
    r"|<think>|</?source>|</?translation>|【背景|\[background information\]|\[source text\]|【待翻译文本】|背景对话|earlier messages",
    re.I,
)
GROUPS = {"英语（中英互译）": {("zh-CN", "en"), ("en", "zh-CN")}, "西班牙语（中西互译）": {("zh-CN", "es"), ("es", "zh-CN")},
          "英西互译": {("en", "es"), ("es", "en")}}
DIR_NAME = {("zh-CN", "en"): "中→英", ("en", "zh-CN"): "英→中", ("zh-CN", "es"): "中→西", ("es", "zh-CN"): "西→中",
            ("en", "es"): "英→西", ("es", "en"): "西→英"}
CAT_NAME = {"single": "单句", "long": "复杂长句", "colloquial": "口语习惯表达", "ambiguity": "多义歧义（带上下文）",
            "numbers": "数字日期单位专名"}
CHANNEL_NAME = {"hymt": "腾讯混元 Hy-MT2 1.8B（本地）", "edge": "微软翻译（免费）", "google": "谷歌翻译（免费）"}
VERSION_NAME = {"before": "优化前", "after": "优化后", "auto": "优化后（不告诉原文语言）", "repeat": "优化后（再跑一遍）"}


def load_items():
    with open(os.path.join(HERE, "testset", "items.jsonl"), encoding="utf-8") as f:
        return {x["id"]: x for x in (json.loads(l) for l in f if l.strip())}


def load_results(results, pattern="**/*.jsonl"):
    systems = defaultdict(dict)
    for path in sorted(glob.glob(os.path.join(results, pattern), recursive=True)):
        if os.path.basename(path).startswith(("comet-", "scores")):
            continue
        with open(path, encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    r = json.loads(line)
                    system = r["channel"] + "-" + r["version"]
                    if r["id"] in systems[system]:
                        raise ValueError(f"重复评测结果 {system}/{r['id']}，请只传入同一轮的分片。文件 {path}")
                    if r.get("ok") is False or not (r.get("out") or "").strip():
                        r["out"] = ""
                    systems[system][r["id"]] = r
    return systems


def load_comet(results, pattern="**/comet-*.json"):
    scores = {}
    for path in sorted(glob.glob(os.path.join(results, pattern), recursive=True)):
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        if d["system"] in scores:
            raise ValueError(f"重复 COMET 系统 {d['system']}，请只传入同一轮的评分。文件 {path}")
        scores[d["system"]] = d["scores"]
    return scores


def load_summaries(results):
    out = defaultdict(list)
    for path in glob.glob(os.path.join(results, "**", "*.summary.json"), recursive=True):
        with open(path, encoding="utf-8") as f:
            s = json.load(f)
        out[s["channel"] + "-" + s["version"]].append(s)
    return out


# ===== 数字：把 1,250 / 1.250 / 1 250 / 3,5 / 3.5 都换算成数值再比 =====
NUM_SPACED = re.compile(r"(?<![\d.,])\d{1,3}(?:[   ]\d{3})+(?![\d])")
NUM = re.compile(r"\d+(?:[.,]\d+)*")


def norm_num(tok):
    t = tok.replace(" ", "").replace(" ", "").replace(" ", "")
    if "," in t and "." in t:
        dec = "," if t.rfind(",") > t.rfind(".") else "."
        t = t.replace("." if dec == "," else ",", "").replace(dec, ".")
    elif "," in t or "." in t:
        sep = "," if "," in t else "."
        parts = t.split(sep)
        if len(parts) > 2 or (len(parts) == 2 and len(parts[1]) == 3 and parts[0] not in ("0", "")):
            t = t.replace(sep, "")
        else:
            t = t.replace(sep, ".")
    try:
        return float(t)
    except ValueError:
        return None


def numbers_in(text):
    vals = []
    rest = text
    for m in NUM_SPACED.finditer(text):
        v = norm_num(m.group(0))
        if v is not None:
            vals.append(v)
    rest = NUM_SPACED.sub(" ", text)
    for m in NUM.finditer(rest):
        v = norm_num(m.group(0))
        if v is not None:
            vals.append(v)
    return vals


def lang_guess(text):
    han = len(HAN.findall(text))
    words = [w.lower() for w in LATIN_WORD.findall(text)]
    if han and han * 0.6 >= len(words):
        return "zh-CN"
    en = sum(w in EN_SW for w in words)
    es = sum(w in ES_SW for w in words) + (1 if re.search(r"[ñáéíóúü¿¡]", text, re.I) else 0)
    if en == es:
        return "?"
    return "en" if en > es else "es"


def contains_term(text, term):
    # 缩写可以紧跟数字。bottle 中的 l 以及毫升、千升等不同单位不能算作升。
    if term in ("L", "liter", "litre", "litro"):
        plural = "" if term == "L" else "s?"
        return bool(re.search(r"(?<![^\W\d_])" + re.escape(term) + plural + r"(?!\w)", text, re.I))
    if term == "升":
        return bool(re.search(r"(?<![毫微纳厘分百千兆])升", text))
    return term.lower() in text.lower()


def rule_checks(item, rec):
    out = (rec or {}).get("out") or ""
    ok = bool(out.strip())
    res = {"ok": ok, "lang": False, "checks": None, "complete": False, "clean": False, "flags": []}
    if not ok:
        res["flags"].append("失败：" + ((rec or {}).get("error") or "没有结果"))
        return res
    tgt = item["tgt"]
    g = lang_guess(out)
    has_han = bool(HAN.search(out))
    res["lang"] = g == "zh-CN" if tgt == "zh-CN" else (not has_han and g in (tgt, "?"))
    if not res["lang"]:
        res["flags"].append("译文语言不对（" + g + "）")
    if item.get("checks"):
        passed = True
        for c in item["checks"]:
            if "num" in c:
                good = any(abs(v - c["num"]) < 1e-9 for v in numbers_in(out))
            elif "same" in c:
                good = c["same"] in out
            else:
                key = "zh" if tgt == "zh-CN" else tgt
                good = any(contains_term(out, a) for a in c["text"].get(key, []))
            if not good:
                passed = False
                res["flags"].append("没保留：" + json.dumps(c, ensure_ascii=False))
        res["checks"] = passed
    ref = item["ref"]
    ratio = len(out) / max(1, len(ref))
    short = len(ref) >= 12 and ratio < 0.5
    long_ = len(ref) >= 12 and ratio > 2.0
    truncated = (rec or {}).get("finish") == "length"
    extra = bool(EXTRA.search(out)) and not EXTRA.search(item["text"])
    if short:
        res["flags"].append("可能漏译（长度只有参考译文的 %d%%）" % round(ratio * 100))
    if truncated:
        res["flags"].append("输出被截断")
    if long_:
        res["flags"].append("可能多出内容（长度是参考译文的 %d%%）" % round(ratio * 100))
    if extra:
        res["flags"].append("夹带了解释、标签或思考过程")
    res["complete"] = not short and not truncated
    res["clean"] = not long_ and not extra
    return res


def pct(n, d):
    return round(100.0 * n / d, 1) if d else None


def cmd_comet(a):
    from comet import download_model, load_from_checkpoint

    items = load_items()
    sysrecs = load_results(a.results).get(a.system, {})
    ids = [i for i in items if i in sysrecs]
    out_path = os.path.join(a.results, "comet-%s.json" % a.system)
    if not ids:
        # 这个系统没有结果（例如测试任务失败）：写一个空结果，报告里会显示“没有跑”
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump({"model": "Unbabel/wmt22-comet-da", "system": a.system, "scores": {}}, f)
        print(a.system, "no results")
        return
    model = load_from_checkpoint(download_model("Unbabel/wmt22-comet-da"))
    data = [{"src": items[i]["text"], "mt": sysrecs[i].get("out") or "", "ref": items[i]["ref"]} for i in ids]
    pred = model.predict(data, batch_size=16, gpus=0, progress_bar=False)
    scores = {i: (round(float(s), 4) if (sysrecs[i].get("out") or "").strip() else 0.0) for i, s in zip(ids, pred.scores)}
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump({"model": "Unbabel/wmt22-comet-da", "system": a.system, "scores": scores}, f)
    print(a.system, "COMET mean", round(statistics.mean(scores.values()), 4))


def cmd_report(a):
    from sacrebleu.metrics import CHRF

    items = load_items()
    systems = load_results(a.results)
    summaries = load_summaries(a.results)
    comet = load_comet(a.results)
    os.makedirs(a.out, exist_ok=True)
    chrf = CHRF(word_order=2)
    rows = []
    for sysname, recs in sorted(systems.items()):
        # 只算真正跑过的题（试跑只跑几道；某个分片任务中途失败时，没跑到的题不算“翻译失败”，在覆盖率里单独写出来）
        for iid, item in items.items():
            rec = recs.get(iid)
            if rec is None:
                continue
            rc = rule_checks(item, rec)
            out = (rec or {}).get("out") or ""
            seg_chrf = chrf.sentence_score(out, [item["ref"]]).score if out else 0.0
            rows.append({"system": sysname, "id": iid, "cat": item["cat"], "src": item["src"], "tgt": item["tgt"],
                         "out": out, "ms": (rec or {}).get("ms"), "tries": (rec or {}).get("tries"),
                         "cpuMs": (rec or {}).get("cpuMs"), "usage": (rec or {}).get("usage"),
                         "chrf": round(seg_chrf, 2), "comet": comet.get(sysname, {}).get(iid), **rc})
    with open(os.path.join(a.out, "scores.jsonl"), "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    def agg(rs):
        n = len(rs)
        if not n:
            return None
        okrs = [r for r in rs if r["ok"]]
        lat = sorted(r["ms"] for r in okrs if r["ms"] is not None and r.get("tries") == 1)
        hyps = [r["out"] for r in rs]
        refs = [items[r["id"]]["ref"] for r in rs]
        com = [r["comet"] for r in rs if r["comet"] is not None]
        com_ok = [r["comet"] for r in okrs if r["comet"] is not None]
        num = [r for r in rs if r["checks"] is not None]
        return {
            "n": n,
            "success": pct(len(okrs), n),
            "lang": pct(sum(r["lang"] for r in rs), n),
            "complete": pct(sum(r["complete"] for r in rs), n),
            "clean": pct(sum(r["clean"] for r in rs), n),
            "numbers": pct(sum(r["checks"] for r in num), len(num)) if num else None,
            # 两种口径：没翻成的记 0 分（整体能用程度）/ 只算翻成的（译文本身的质量）
            "chrf": round(chrf.corpus_score(hyps, [refs]).score, 2),
            "chrfOk": round(chrf.corpus_score([r["out"] for r in okrs], [[items[r["id"]]["ref"] for r in okrs]]).score, 2) if okrs else None,
            "comet": round(statistics.mean(com), 4) if len(com) == n else None,
            "cometOk": round(statistics.mean(com_ok), 4) if okrs and len(com_ok) == len(okrs) else None,
            "latMedian": round(statistics.median(lat)) if lat else None,
            "latP90": lat[min(len(lat) - 1, int(len(lat) * 0.9))] if lat else None,
            "cpuMsMean": round(statistics.mean([r["cpuMs"] for r in rs if r["cpuMs"] is not None])) if any(r["cpuMs"] is not None for r in rs) else None,
            "promptTokens": sum((r["usage"] or {}).get("prompt_tokens", 0) for r in rs),
            "completionTokens": sum((r["usage"] or {}).get("completion_tokens", 0) for r in rs),
        }

    summary = {"systems": {}, "testItems": len(items), "paired": {}}
    by_sys = defaultdict(list)
    for r in rows:
        by_sys[r["system"]].append(r)
    for sysname, rs in by_sys.items():
        s = {"all": agg(rs), "groups": {}, "directions": {}, "categories": {}}
        for gname, dirs in GROUPS.items():
            s["groups"][gname] = agg([r for r in rs if (r["src"], r["tgt"]) in dirs])
        for d, dname in DIR_NAME.items():
            s["directions"][dname] = agg([r for r in rs if (r["src"], r["tgt"]) == d])
        for c, cname in CAT_NAME.items():
            s["categories"][cname] = agg([r for r in rs if r["cat"] == c])
        s["coverage"] = {"ran": len(rs), "planned": len(items)}
        hwm = [x.get("proc", {}).get("end", {}) or {} for x in summaries.get(sysname, [])]
        s["peakRssMb"] = round(max((h.get("hwmKb") or 0) for h in hwm) / 1024) if hwm and any(h.get("hwmKb") for h in hwm) else None
        summary["systems"][sysname] = s
    # 优化前后逐题对比：同一个渠道，只比两边都跑过的同一批题；数一数每道题变好、变差、一样各多少
    def paired(rb, ra):
        common = sorted(set(rb) & set(ra))
        if not common:
            return None
        out = {"n": len(common)}
        for metric in ("chrf", "comet"):
            pairs = [(rb[i][metric], ra[i][metric]) for i in common if rb[i][metric] is not None and ra[i][metric] is not None]
            # 配对表共用一个样本数，分数缺失时不以子集冒充全量。
            if len(pairs) != len(common):
                continue
            eps = 0.5 if metric == "chrf" else 0.005
            out[metric] = {"better": sum(1 for b, x in pairs if x - b > eps), "worse": sum(1 for b, x in pairs if b - x > eps),
                           "same": sum(1 for b, x in pairs if abs(x - b) <= eps),
                           "meanDiff": round(statistics.mean(x - b for b, x in pairs), 4 if metric == "comet" else 2)}
        out["success"] = {"before": sum(rb[i]["ok"] for i in common), "after": sum(ra[i]["ok"] for i in common)}
        return out
    idx = {k: {r["id"]: r for r in v} for k, v in by_sys.items()}
    for ch in CHANNEL_NAME:
        for ver in ("after", "auto"):
            b, x = idx.get(ch + "-before"), idx.get(ch + "-" + ver)
            if b and x:
                summary["paired"][ch + ":before→" + ver] = paired(b, x)
    # 噪声水平：同样的代码跑两遍的差别（混元随机采样）
    if idx.get("hymt-after") and idx.get("hymt-repeat"):
        summary["paired"]["hymt:after→repeat"] = paired(idx["hymt-after"], idx["hymt-repeat"])
    with open(os.path.join(a.out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=1)

    # 人工盲评表：每道题把各系统的译文打乱顺序、换成编号，评审看不到是哪个渠道、哪个版本
    rnd = random.Random(20261125)
    sysnames = sorted(by_sys)
    key = {}
    with open(os.path.join(a.out, "human-review-sheet.csv"), "w", encoding="utf-8-sig") as f:
        f.write("题号,方向,类型,原文,上下文,参考译文(AI起草仅供参考),译文编号,译文,原意准确性(0-40),内容完整性(0-20),语法正确性(0-15),自然流畅度(0-15),术语及数字准确性(0-10),备注\n")
        esc = lambda s: '"' + str(s or "").replace('"', '""') + '"'
        for iid, item in items.items():
            if not any(iid in systems.get(n, {}) for n in sysnames):
                continue
            # 没翻出来的不放进盲评表（这些直接按 0 分算，报告里单独写失败率），评审只看真正的译文
            order = [n for n in sysnames if (systems.get(n, {}).get(iid, {}).get("out") or "").strip()]
            rnd.shuffle(order)
            for k, sname in enumerate(order):
                code = "%s-%s" % (iid, chr(65 + k))
                key[code] = sname
                out = systems[sname][iid]["out"]
                f.write(",".join(esc(x) for x in [iid, DIR_NAME[(item["src"], item["tgt"])], CAT_NAME[item["cat"]], item["text"],
                                                   " / ".join(item["ctx"]), item["ref"], code, out, "", "", "", "", "", ""]) + "\n")
    with open(os.path.join(a.out, "human-review-key.json"), "w", encoding="utf-8") as f:
        json.dump(key, f, ensure_ascii=False)
    print(json.dumps({k: v["all"] for k, v in summary["systems"].items()}, ensure_ascii=False, indent=1))


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("comet")
    c.add_argument("--results", required=True)
    c.add_argument("--system", required=True)
    r = sub.add_parser("report")
    r.add_argument("--results", required=True)
    r.add_argument("--out", required=True)
    a = p.parse_args()
    {"comet": cmd_comet, "report": cmd_report}[a.cmd](a)


if __name__ == "__main__":
    main()
