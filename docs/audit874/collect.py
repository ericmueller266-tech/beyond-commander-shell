"""Generate traceable review artifacts on GitHub. Never infer review from a green test."""
import csv
import json
import os
import re
import statistics as stats
import subprocess as sp
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import quote

assert os.environ['GITHUB_ACTIONS'] == 'true'
base, head, repo, run = [os.environ[k] for k in ('BASE', 'GITHUB_SHA', 'GITHUB_REPOSITORY', 'GITHUB_RUN_ID')]
url = 'https://github.com/' + repo
out = Path('archive')
out.mkdir(exist_ok=True)
docs = Path('docs/audit874')
gaps = []


def save(name, data):
    p = out / name
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, bytes):
        p.write_bytes(data)
    else:
        p.write_text(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')


def table(name, fields, rows):
    with (out / name).open('w', newline='', encoding='utf-8-sig') as f:
        w = csv.writer(f)
        w.writerow(fields.split())
        for row in rows:
            w.writerow(["'" + x if isinstance(x, str) and x.lstrip().startswith(('=', '+', '-', '@')) else x for x in row])


def git(*args):
    return sp.check_output(['git', *args])


def api(endpoint, raw=False):
    for i in range(3):
        try:
            data = sp.check_output(['gh', 'api', '--allow-escape-sequences', f'repos/{repo}/'+endpoint], timeout=75)
            return data if raw else json.loads(data)
        except (sp.CalledProcessError, sp.TimeoutExpired, ValueError):
            if i < 2:
                time.sleep(3+i)
    gaps.append(endpoint)
    return None


def tree(rev):
    result = {}
    for s in git('ls-tree', '-rlz', rev).decode().split('\0'):
        if not s:
            continue
        info, path = s.split('\t', 1)
        mode, kind, oid, size = info.split()
        result[path] = [oid, size]
    return result


def category(path):
    suffix = Path(path).suffix.lower()
    if path.startswith(('tests/fixtures/fflate.js', 'frontend/ui/fast-average-color', 'frontend/fonts/Pictographs')):
        return '第三方字体或依赖及声明'
    if suffix in ('.png','.jpg','.woff2','.ico','.bin','.webm','.webp','.zip','.mp3','.wav','.exe','.dll'):
        return '二进制资源'
    if (path.startswith(('docs/audit749/','docs/audit755/')) and suffix=='.csv') or path.startswith(('eval/results/', 'frontend/fonts/notification-emoji.idx')) or path.endswith(('.generated.cs','.g.cs')):
        return '生成数据或历史测量'
    if path.startswith('docs/') or suffix in ('.md', '.txt', '.csv'):
        return '文档与记录'
    if path.startswith('tests/'):
        return '用例或夹具'
    if path.startswith(('tools/', '.github/')):
        return '工具与流水线'
    if suffix in ('.json','.xml','.manifest','.csproj','.targets') or path.startswith('.'):
        return '清单与配置'
    return '业务或评估源码'


def inventory():
    old, new = tree(base), tree(head)
    paths = set(old) | set(new)
    evidence, historical = defaultdict(list), defaultdict(list)
    ids = [line.split('\t')[0] for line in Path('tests/fixtures/regressions.tsv').read_text().splitlines()[1:]]
    for f in sorted(docs.glob('*.md')):
        for number, line in enumerate(f.read_text().splitlines(), 1):
            if not line.startswith('|'):
                continue
            cells = line.strip('|').split('|')
            if len(cells) < 2:
                continue
            ref = f'{f}:{number}'
            for path in re.findall(r'`([^`]+)`', cells[0]):
                if path in paths:
                    evidence[path].append((ref, ' '.join(cells[1:]).strip()))
            if f.stem in ('bridge','host','send'):
                alias = re.match(r'\s*(SEND|HOST|BR|CRM)-(\d+)\b',cells[0])
                if alias:
                    family={'SEND':'S','HOST':'H','BR':'B','CRM':'C'}[alias[1]]
                    historical['874-'+family+alias[2]].append((ref,' '.join(cells).strip()))
            for item in re.findall(r'(?<![A-Za-z0-9-])(?:\d+-)?[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?![A-Za-z0-9-])', cells[0]):
                if item in ids:
                    historical[item].append((ref, ' '.join(cells[1:]).strip()))
    counts = Counter()
    rows = []
    for p in sorted(paths):
        refs = evidence[p]
        kind = category(p)
        if refs:
            status = '全文有记录' if any(re.match(r'^(全文|全文件)(?:\s|[，。]|$)', v) for _, v in refs) else '分段有记录'
            note = '按记录列出的范围核对，其他段落未确认'
        elif kind.startswith(('二进制','第三方','生成')):
            status, note = '单列资源', '未反编译或逐条重判历史测量，固定版本与文件标识见本表'
        else:
            status, note = '未逐段核实', '缺少逐段阅读证据，不能以清单、引用或自动检查代替'
        counts[status] += 1
        a, b = old.get(p, ['', '']), new.get(p, ['', ''])
        change = '新增' if not a[0] else '移除' if not b[0] else '变更' if a != b else '相同'
        rows.append([p, kind, change, *a, *b, status, note, '\n'.join(k+' '+v for k,v in refs)])
    table('files.csv', '路径 类别 差异 原对象 原字节 候选对象 候选字节 审查记录 范围说明 证据', rows)
    table('open-files.csv', '路径 类别 状态 原因 已读范围',
          ([r[0],r[1],*r[7:]] for r in rows if r[7] != '全文有记录'))
    save('coverage.json', dict(original=len(old), candidate=len(new), union=len(rows), coverage=counts))
    history, texts, verified = [], {}, 0
    for line in Path('tests/fixtures/regressions.tsv').read_text().splitlines()[1:]:
        code, priority, issue, path, anchor = line.split('\t')
        if path not in texts:
            texts[path] = Path(path).read_text().splitlines()
        lines = texts[path]
        found = [i for i,s in enumerate(lines) if anchor!='-' and anchor in s]
        i = found[0] if len(found)==1 else None
        near = []
        if i is not None:
            for j in range(max(0,i-10),min(i+11,len(lines))):
                if j==i or re.search(r'\b(assert|throw|check|expectSent|reject|Assert|Check|Expect)\b',lines[j]):
                    near.append(str(j+1)+' '+lines[j][:450].strip())
        refs = historical[code]
        if refs:
            verified += 1
        history.append([code,priority,issue,path,anchor,len(found),
                        f'{url}/blob/{head}/{quote(path)}'+(f'#L{i+1}' if i is not None else ''),
                        '\n'.join(near), '\n'.join(k+' '+v for k,v in refs) or '未单独确认实现与断言的语义对应',
                        '有人工复核记录，见对应范围' if refs else '无锚点' if anchor=='-' else '只有定位证据，不能据此判定修复'])
    table('history.csv', '编号 等级 问题 测试或源文件 原定位文本 匹配行数 永久链接 邻近检查摘录_仅供定位 实现和断言复核 结果范围', history)
    summary = f'原版 {len(old)}，候选 {len(new)}，并集 {len(rows)}。{dict(counts)}。回归条目 {len(history)}，其中 {verified} 项有专项复核行。'
    print('::notice::'+summary)
    return summary


def audit_tree():
    assert git('rev-parse', 'HEAD').decode().strip() == head
    save('changes.patch', git('diff', '--binary', '--full-index', base, head))
    save('commits.txt', git('log', '--date=iso-strict', '--pretty=format:%H %aI %s%n%b', base+'..'+head))
    save('prior-commits.tsv', git('log', '--pretty=format:%H%x09%aI%x09%s', base))
    for f in docs.glob('*.md'):
        save('reports/'+f.name, f.read_bytes())
    for p in ['tests/fixtures/regressions.tsv','.github/workflows/audit-874.yml','.github/workflows/build.yml','.github/workflows/stability.yml','AGENTS.md']:
        save('source/'+p, Path(p).read_bytes())
    return inventory()

def load_data():
    brief = ['## 双机九档回放', '', 'A 为正式版，B 为候选。每台四对，顺序 AB、BA、BA、AB。表内为各轮 P95 或容量的中位数，保留异常对和失败对。明细见 load.csv。', '']
    load, soak = [], []
    for f in sorted((out/'paired').rglob('measurements.json')):
        data = json.loads(f.read_text())
        if data['head'] != head or data['base'] != base:
            gaps.append(str(f)+' 提交不符')
            continue
        role, mode = data['order'], data['mode']
        machine = str(data.get('machine',data.get('runner')))+' / '+role
        if data.get('errors'):
            brief.append(f"**{machine} {mode} 未通过** "+str(data['errors'])[:800])
        for i, pair in enumerate(data['trials'], 1):
            for side in pair['order']:
                if side not in pair:
                    gaps.append(f'{machine} {mode} 缺少 {i}{side}')
                    continue
                if mode == 'soak':
                    for x in pair[side]['samples']:
                        soak.append(dict(machine=machine,version=side,**x))
                    continue
                for row in pair[side]:
                    r = dict(machine=machine,pair=i,order=pair['order'],version=side)
                    r.update({k:v for k,v in row.items() if isinstance(v,(int,float))})
                    for k,vals in row['tails'].items():
                        r.update({k+'_'+stat:val for stat,val in vals.items()})
                    for k,vals in [('work',row['work']),('closed',row['closed']),('idleStart',row['idle']['start']),('idleEnd',row['idle']['end'])]:
                        r.update({k+'_'+stat:val for stat,val in vals.items() if isinstance(val,(int,float))})
                    r['idleMs'] = row['idle']['ms']
                    r['idleCpuMs'] = r['idleEnd_cpuMs']-r['idleStart_cpuMs']
                    load.append(r)
    for name, rows in [('load',load),('soak',soak)]:
        if rows:
            keys=list(dict.fromkeys(k for row in rows for k in row))
            table(name+'.csv',' '.join(keys),([r.get(k,'') for k in keys] for r in rows))
    if len(load)!=144 or len(soak)!=72:
        gaps.append(f'预期 144 行负载及 72 行长测，本次得到 {len(load)} 和 {len(soak)} 行')
    fields=['fill_p95','send_p95','switch_p95','privateMiB','rssMiB','heapMiB','nodes','longTasks','cpuMs','closed_privateMiB']
    for machine in sorted(set(x['machine'] for x in load)):
        brief.extend(['### '+machine,'','| 页数 | 输入 ms | 发送 ms | 切换 ms | 私有 MiB | RSS MiB | JS MiB | DOM | 长任务 | CPU ms | 关闭后私有 MiB |','|'+ '---|'*11])
        for n in [1,5,10,20,25,30,40,50,60]:
            a,b=([r for r in load if r['machine']==machine and r['pages']==n and r['version']==k] for k in 'AB')
            if not a or not b:
                continue
            def comparison(key):
                return ' → '.join(f"{stats.median(x[key] for x in sample):.2f}" for sample in [a,b])
            line = '| '+str(n)+' | '+' | '.join(comparison(k) for k in fields)+' |'
            brief.append(line)
            if n in (30,50,60):
                print('::notice::'+machine+' '+line)
        brief.append('')
    brief.extend(['## 长测后半程', '', '12 个隔离页面反复使用。每 50 轮记录一次，第 1、834 轮也记录。后半段按第 450 至 834 轮计算，未在过程中强制回收。', ''])
    for machine,version in sorted(set((r['machine'],r['version']) for r in soak)):
        values={r['index']:r for r in soak if r['machine']==machine and r['version']==version}
        if not {450,834}<=values.keys():
            continue
        first,last=[values[k]['privateMiB'] for k in [450,834]]
        growth=100*(last/first-1)
        msg=f'{machine} {version} 私有内存 {first} → {last} MiB，增长 {growth:.2f}%，'+('超过目标' if growth>10 else '在目标内')
        print('::notice::'+msg)
        brief.extend(['### '+msg, '', '| 轮次 | 私有 MiB | 匿名 MiB | RSS MiB | JS MiB | DOM | 监听器 | CPU ms |','|'+'---|'*8])
        for i,x in values.items():
            brief.append('| '+' | '.join(str(x[k]) for k in ['index','privateMiB','anonymousMiB','rssMiB','heapMiB','nodes','listeners','cpuMs'])+' |')
        brief.append('')
    return brief


def logs():
    branch='codex/full-audit-874'
    def runs():
        result=api('actions/runs?per_page=100&branch='+quote(branch,safe='')) or {}
        return result.get('workflow_runs',[])
    seen=runs()
    end=time.monotonic()+80*60
    while True:
        final=[r for r in seen if r['head_sha']==head and r['event'] in ('workflow_dispatch','pull_request')]
        if len(final)>=3 and all(r['status']=='completed' for r in final):
            break
        if time.monotonic()>end:
            gaps.append('最终 PR 或两项稳定性工作流未全部结束，详见 GitHub 实时记录')
            break
        print('等待同提交的 PR、夜测和周测',[(r['id'],r['status']) for r in final],flush=True)
        time.sleep(45)
        seen=runs()
    seen=[r for r in seen if r['head_branch']==branch]
    for key in (53086128526,53090681035):
        record=api(f'actions/runs/{key}')
        if record:
            seen.append(record)
    save('runs.json', [{k:r.get(k) for k in ['id','head_sha','html_url','name','path','event','status','conclusion','run_attempt','created_at','updated_at','display_title']} for r in seen])
    lines=['## 云端工作流', '', '正式构建、正式标签本轮周测和候选验收列在这里。所有开发期复现、工具失败及任务级结果在 jobs.csv，按首次执行和后续尝试分别存放。', '']
    rows=[]
    for r in sorted(seen,key=lambda r:r['id']):
        rid=r['id']
        important=rid in (53086128526,53090681035) or r['head_sha']==head
        for attempt in range(1, r['run_attempt']+1):
            ident=f'{rid}-{attempt}'
            jobs=(api(f'actions/runs/{rid}/attempts/{attempt}/jobs?per_page=100') or {}).get('jobs',[])
            summary=[]
            for j in jobs:
                jid,state=j['id'],j['conclusion'] or j['status']
                if j['status']!='completed' and rid==int(run):
                    continue
                failed=', '.join(step['name'] for step in j['steps'] if step.get('conclusion') in ('failure','timed_out','cancelled'))
                rows.append([rid,attempt,r['head_sha'],r['event'],r['display_title'],j['name'],state,failed,j['html_url'],j['started_at'],j['completed_at']])
                summary.append(j['name']+' '+state)
                if j['status']!='completed' or state in ('skipped','cancelled'):
                    continue
                data=api(f'actions/jobs/{jid}/logs',raw=True)
                if not data:
                    continue
                save(f'logs/{ident}/{jid}.log',data)
                if important:
                    analyze_job(ident,jid,state,data.decode(errors='replace'))
            if important:
                lines.append(f"- [{ident}]({r['html_url']}/attempts/{attempt}) `{r['head_sha'][:10]}` "+"，".join(summary))
                if rid != int(run):
                    print('::notice::'+ident+' '+' / '.join(summary))
        if important and rid!=int(run):
            artifacts=(api(f'actions/runs/{rid}/artifacts?per_page=100') or {}).get('artifacts',[])
            for a in artifacts:
                if a['expired'] or not a['name'].startswith('replay-'):
                    continue
                data=api(f"actions/artifacts/{a['id']}/zip",raw=True)
                if data:
                    save(f"replay/{a['name']}.zip",data)
    table('jobs.csv','工作流 尝试 提交 事件 题名 任务 结论 失败步骤 链接 开始 结束',rows)
    print('::notice::归档任务 '+str(dict(Counter(row[6] for row in rows))))
    return lines


def analyze_job(ident,jid,state,data):
    text = re.sub(r'\x1b\[[0-9;]*m','',data)
    markers=[s for s in text.splitlines() if re.search(r'PASS (?:week|night|round 834 |load |smoke )|RESOURCES (?:450|834) |\b50 (?:sendP95Ms|fillP95Ms|privateMiB|switchP95Ms) |# (?:pass|fail|skipped) \d+|^.{0,33}(?:not ok|AssertionError|Error:|Unhandled exception|##\[error\])',s)]
    seeds=set(re.findall(r'PASS (\d+) \d+ operations 12 independent simulated submissions',text))
    if markers or seeds:
        summary=ident+' job '+str(jid)+' seeds='+str(len(seeds))+' '+' '.join(x[28:260] for x in markers)
        save(f'summaries/{ident}-{jid}.txt',summary)
        print('::notice::'+summary[-1800:].replace('%','%25'))
    if state=='failure':
        lines=text.splitlines()
        needles=r'not ok |AssertionError|TimeoutError|Error:|Exception:|error CS\d+|##\[error\]'
        n=next((i for i,x in enumerate(lines) if re.search(needles,x)),max(0,len(lines)-35))
        cutoff=' '.join(s[28:270] for s in lines[max(0,n-3):n+13])
        print('::notice::'+ident+' '+str(jid)+' '+cutoff[:2000].replace('%','%25'))


def provenance():
    for page in range(1,20):
        pulls=api(f'pulls?state=closed&per_page=100&page={page}') or []
        save(f'history/pr-{page}.json',[{k:r.get(k) for k in ('number','title','body','html_url','merged_at','merge_commit_sha')} for r in pulls])
        if len(pulls)<100:
            break
    for page in range(1,11):
        data=api(f'actions/runs?status=failure&per_page=100&page={page}') or {}
        records=data.get('workflow_runs',[])
        save(f'history/failed-{page}.json',[{k:r.get(k) for k in ('id','name','head_sha','display_title','html_url','created_at','run_attempt')} for r in records])
        if len(records)<100:
            break
    for p in ('releases/tags/build-874','git/ref/tags/build-874'):
        save('history/'+p+'.json',api(p))


if __name__=='__main__':
    summary=audit_tree()
    provenance()
    if '--index' not in sys.argv:
        detail=load_data()
        jobs=logs()
        narrative=['# 出海指挥舱 Build 874 独立审查与实测', '', f'正式标签 `build-874` 对应 `{base}`，候选 `codex/full-audit-874` 对应 `{head}`。', '', summary, '']
        for name in ('control','send','host','bridge','supplement','matrix'):
            path=docs/(name+'.md')
            if path.exists():
                narrative.append(path.read_text())
        narrative.extend(detail+jobs+['','## 归档缺口','',*(gaps or ['本次归档请求未报告错误。独立审查及现场边界见分项记录。'])])
        save('报告.md','\n'.join(narrative))
        save('metrics.md','\n'.join(detail+jobs))
    save('archive-gaps.json',gaps)
    if gaps:
        print('::warning::'+str(gaps[:18]))
