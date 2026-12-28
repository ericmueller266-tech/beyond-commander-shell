"""Summarize only verified numeric samples and fixed build identifiers."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile
import io

repo = os.environ['GITHUB_REPOSITORY']
head = os.environ['GITHUB_SHA']
run = os.environ['GITHUB_RUN_ID']
out = Path('handoff')
out.mkdir()
audit, = Path('inputs').glob('audit-779-*')
assert (audit/'resume.txt').read_text().splitlines()[1:3] == [head,run]
for line in (audit/'SHA256SUMS').read_text().splitlines():
    digest, filename = line.split('  ', 1)
    assert Path(filename).name == filename
    body = (audit/filename).read_bytes()
    assert hashlib.sha256(body).hexdigest() == digest
    (out/filename).write_bytes(body)
for file in ('installer.txt', 'crm.txt'):
    src, = Path('inputs').glob('*/'+file)
    (out/file).write_bytes(src.read_bytes())
levels = {}
trends = []
for stage in ('nightly','weekly','ab','ba'):
    paths = list(Path('inputs').glob('replay-*-'+stage+'/**/run.log'))
    assert len(paths) == (2 if stage in ('ab','ba') else 1)
    values = levels[stage] = {}
    for path in paths:
        lines = path.read_text().splitlines()
        meta = json.loads(lines[0])
        name = '779' if meta['inject'].startswith('comparison/') else 'candidate'
        assert name not in values
        assert lines[-1] == 'PASS '+meta['level']+' '+meta['day']
        rows = values[name] = {}
        starts = {}
        detail = []
        for line in lines[1:]:
            if line.startswith('STARTUP '):
                _,count,ms = line.split()
                starts[int(count)] = int(ms)
            if line.startswith('LOAD '):
                row = json.loads(line[5:])
                size = row['pages']
                row['startupMs'] = starts[size]
                rows[size] = row
            if line.startswith('SAMPLES '):
                detail.append(json.loads(line[8:]))
            if line.startswith('RESOURCES '):
                _,idx,sample = line.split(' ',2)
                trends.append(dict(stage=stage,round=int(idx),**json.loads(sample)))
        if stage != 'nightly':
            assert list(rows) == [1,5,10,20,25,30,50] == [s['pages'] for s in detail]
        (out/f'{stage}-{name}.json').write_text(json.dumps(dict(meta=meta,metrics=rows,raw=detail),indent=2))
(out/'resources.json').write_text(json.dumps(trends,indent=2))
table=['顺序\t页数\t指标\t779\t候选\t候选减779']
for stage in ('ab','ba'):
    for n,before in levels[stage]['779'].items():
        after=levels[stage]['candidate'][n]
        for metric in ('startupMs','readyMs','actionsMs','processes','cpuMs','rssMiB','taskMs','layouts','longTasks','heapMiB','retainedMiB','nodes','listeners'):
            a,b=before.get(metric),after.get(metric)
            delta=round(b-a,2) if None not in (a,b) else 'NA'
            table.append(f'{stage}\t{n}\t{metric}\t{a}\t{b}\t{delta}')
        for key in ('fill','send','switch','scrollFrame'):
            for k in ('n','mean','median','p95','max','over500'):
                a,b=[v['latency'].get(key,{}).get(k) for v in (before,after)]
                delta=round(b-a,2) if None not in (a,b) else 'NA'
                table.append(f'{stage}\t{n}\t{key}.{k}\t{a}\t{b}\t{delta}')
        print('::notice title=Comparison::',stage,n,'pages',*[f'{k}={before.get(k)}/{after.get(k)}' for k in
              ('actionsMs','fillP95Ms','sendP95Ms','longTasks','heapMiB','retainedMiB','rssMiB')])
(out/'performance.tsv').write_text('\n'.join(table)+'\n')

def api(route):
    return subprocess.check_output(['gh','api',f'repos/{repo}/actions/'+route])

runs = json.loads(api('workflows/build.yml/runs?head_sha='+head+'&event=push'))['workflow_runs']
current, = [r for r in runs if r['head_branch']=='codex/full-audit-779' and r['head_sha']==head]
rid=str(current['id'])
jobs=json.loads(api('runs/'+rid+'/jobs?per_page=100'))['jobs']
status={j['name']:j['conclusion'] for j in jobs}
steps=['任务\t结论\t链接\t步骤\t执行结果']
for j in jobs:
    assert j['head_sha']==head
    for step in j['steps']:
        steps.append('\t'.join([j['name'],j['conclusion'] or 'pending',j['html_url'],step['name'],step['conclusion'] or 'pending']))
(out/'steps.tsv').write_text('\n'.join(steps)+'\n')
print('::notice title=Build::',rid,current['status'],current['conclusion'])
if current['status']=='completed':
    z=zipfile.ZipFile(io.BytesIO(api('runs/'+rid+'/logs')))
    files=set()
    marks=set()
    for member in z.namelist():
        if not member.endswith('.txt'): continue
        for line in z.read(member).decode('utf-8','replace').splitlines():
            files.update(re.findall(r'\+ node (tests/[a-zA-Z0-9_./-]+\.cjs)',line))
            for anchor in ('PASS isolated damaged CRM window baselines','PASS extension enumeration, disabled state',
                           'PASS accepted paste times out','PASS native browser download','PASS live composer candidates'):
                if anchor in line and '::notice' not in line and 'anchor' not in line:
                    marks.add(anchor)
    (out/'invocations.txt').write_text('\n'.join(sorted(files|marks))+'\n')
    for m in sorted(marks): print('::notice title=Confirmed assertion::',m)
with (out/'resume.txt').open('a') as f:
    f.write(f'Build https://github.com/{repo}/actions/runs/{rid}\n')
    f.write(f'Audit https://github.com/{repo}/actions/runs/{run}\n')
    f.write('AB 为正式版先测，BA 为候选先测。毫秒和 MiB，RSS 为进程求和，含共享页重复。NA 表示无样本。\n')
    f.write('核对各步骤和未读区间。静态引用和命令调用不能证明每个分支均走到。禁止据此直接合并。\n')
    f.write(json.dumps(status)+'\n')
