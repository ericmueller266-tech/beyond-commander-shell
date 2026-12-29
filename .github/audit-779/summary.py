"""Summarize only verified numeric samples and fixed build identifiers."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile
import io
import time
import csv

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
for file in ('installer.txt', 'crm.txt', 'startup.txt', 'clock-results.txt', 'window.txt', 'import.txt', 'google.txt'):
    src, = Path('inputs').glob('*/'+file)
    (out/file).write_bytes(src.read_bytes())
for name in ('scan.log','burst.log'):
    (out/name).write_bytes((Path('inputs/history-collection')/name).read_bytes())
assert (out/'crm.txt').read_text().splitlines()==['baseline kept=0 exit=79','candidate kept=1 exit=0']
assert (out/'import.txt').read_text().splitlines()==[
    f'import {version} {kind} {kept},incoming' for version,kept in [('779','first'),('candidate','concurrent')]
    for kind in ('phrases','terms')]
google=(out/'google.txt').read_text().splitlines()
assert any('Google externalCovered=False minimizedUsable=True topmost=False owned=False taskbar=True' in line for line in google)
assert 'PASS workspace replies across reload' in google
assert '::notice title=Window::Workspace oldAccepted=False currentAccepted=True' in google
for text in ('independent taskbar window','WebView2 isolation'):
    assert sum(line.startswith('PASS Google mini '+text) for line in google)==1
windows=(out/'window.txt').read_text().splitlines()
assert windows.count('resource declined first=False second=False dialogs=2')==1
assert windows.count('PASS resource decline never grants another open')==1
assert windows.count('PASS concurrent tab close keeps the last page and retries rejected commands')==1
assert windows.count('tab close attempts=1 firstHeld=True')==1
for route in ('monitor','direct','dock','park','reveal','rapid','theme'):
    for completed in ('True','False'):
        mode=f'download={completed} route={route}'
        assert windows.count('PASS responsive workspace through paused browser '+mode)==1
        duration,=[int(m[1]) for row in windows if (m:=re.fullmatch(
            'background tick '+mode+r' elapsed=(\d+) watchdog=False foreground=True',row))]
        assert duration<1000
for state,visible in [('hidden',0),('reopen',1)]:
    assert windows.count(f'window state {state} visible={visible} owner=1 foreground=1 own=1')==8
assert len((out/'installer.txt').read_text().splitlines())==2
startup=(out/'startup.txt').read_text().splitlines()
assert sorted(startup)==sorted([f'startup form {mode} {state} 0' for mode in ('host','extension') for state in ('visible','hidden')]
                                +[f'startup retry {mode} submitted once' for mode in ('host','extension')])
assert '# fail 0' in (out/'clock-results.txt').read_text().splitlines()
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
                assert size not in rows
                rows[size] = row
            if line.startswith('SAMPLES '):
                detail.append(json.loads(line[8:]))
            if line.startswith('RESOURCES '):
                _,idx,sample = line.split(' ',2)
                trends.append(dict(stage=stage,round=int(idx),**json.loads(sample)))
        if stage != 'nightly':
            assert list(rows) == [1,5,10,20,25,30,50] == [s['pages'] for s in detail]
            for sample in detail:
                frame_count=sum(map(len,sample['scrollFrame']))
                assert rows[sample['pages']]['latency'].get('scrollFrame',{}).get('n',0)==frame_count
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
        for key in ('ready','click','select','insert','read'):
            for k in ('n','mean','median','p95','max','over500'):
                a,b=[v.get('parts',{}).get(key,{}).get(k) for v in (before,after)]
                delta=round(b-a,2) if None not in (a,b) else 'NA'
                table.append(f'{stage}\t{n}\tfill.{key}.{k}\t{a}\t{b}\t{delta}')
for n in levels['ab']['779']:
    pairs=[levels[stage][name][n] for stage in ('ab','ba') for name in ('779','candidate')]
    if n in (30,50) and all('parts' in r for r in pairs):
        for k in ('mean','p95'):
            print('::notice title=Fill::',n,'input',k,*[part+'='+'/'.join(str(r['parts'][part][k]) for r in pairs)
                  for part in ('ready','click','select','insert','read')])
    print('::notice title=Comparison::',n,'pages',*[k+'='+'/'.join(str(r.get(k)) for r in pairs) for k in
          ('startupMs','readyMs','actionsMs','fillP95Ms','sendP95Ms','longTasks','heapMiB','retainedMiB','rssMiB')])
(out/'performance.tsv').write_text('\n'.join(table)+'\n')

def api(route):
    return subprocess.check_output(['gh','api',f'repos/{repo}/actions/'+route])

runs = json.loads(api('workflows/build.yml/runs?head_sha='+head+'&event=push'))['workflow_runs']
current, = [r for r in runs if r['head_branch']=='codex/full-audit-779' and r['head_sha']==head]
rid=str(current['id'])
# The Windows packaging job can still be queued behind an earlier independent run.
for _ in range(30):
    if current['status']=='completed':
        break
    time.sleep(90)
    current=json.loads(api('runs/'+rid))
    assert current['head_sha']==head
jobs=json.loads(api('runs/'+rid+'/jobs?per_page=100'))['jobs']
status={j['name']:j['conclusion'] for j in jobs}
steps=['任务\t结论\t链接\t步骤\t执行结果']
for j in jobs:
    assert j['head_sha']==head
    for step in j['steps']:
        steps.append('\t'.join([j['name'],j['conclusion'] or 'pending',j['html_url'],step['name'],step['conclusion'] or 'pending']))
(out/'steps.tsv').write_text('\n'.join(steps)+'\n')
print('::notice title=Build::',rid,current['status'],current['conclusion'])
# Some assertions run in Chromium rather than Node, or belong to Windows-only suites.
# Keep the subsequent success message separate from V8 coverage.
receipts={
    '749-C2':'PASS chat-local original, modified translation, undo, deletion and successful dispatch',
    '761-S3':'PASS standalone lock, search and button-only popup web.whatsapp.com/',
    '761-S7':'PASS Signal failed draft and next text, quote or attachment isolated, view-once retained',
    '761-S8':'PASS Signal Web normal send and forward preserve files and protect captions',
    '761-D05':'PASS environment ownership, nested duplicate keys, shared library shape and backup fallback',
    '761-D06':'PASS legacy extension CRM migration merges follow-ups and rejects damaged sources',
    '761-D12':'PASS Signal follow-up rejects damaged rows, duplicate IDs and bad baselines',
    '761-B1':'PASS bridge diff: reject corrupted contact',
    '761-B2':'PASS bridge diff: reject damaged note',
    'R02':'PASS concurrent preferences invalidate pack import and undo without blocking customer edits',
    'R09':'PASS Signal delayed file stays with its draft through editing and is sent once with its caption',
    'R10':'PASS Signal delayed file stays with its draft through editing and is sent once with its caption',
    '769-S1':'PASS account names and directories isolated on read, write and recovery',
    '769-S2':'PASS nested profile survives account cleanup without retirement',
    '769-D4':'PASS backup rotation rejects redirected backup roots',
}
marks=set()
if current['status']=='completed':
    z=zipfile.ZipFile(io.BytesIO(api('runs/'+rid+'/logs')))
    files=set()
    for member in z.namelist():
        if not member.endswith('.txt'): continue
        for line in z.read(member).decode('utf-8','replace').splitlines():
            files.update(re.findall(r'\+ node (tests/[a-zA-Z0-9_./-]+\.cjs)',line))
            for anchor in (*receipts.values(),'Panel sync intact=True retry=True',
                           'Fixture diagnostic text protected=True','Fixture address change protected=True',
                           'Fixture duplicate identifier protected=True','CRM review invalid bytes preview false imports 0',
                           'PASS isolated damaged CRM window baselines','PASS extension enumeration, disabled state',
                           'PASS CRM stale decisions, draft protection and duplicate file fields',
                           'PASS ambiguous pack rejected before preview, clean re-selection allowed',
                           'PASS accepted paste times out','PASS native browser download','PASS live composer candidates',
                           'PASS composer font fallback timeout','startup retry extension submitted once',
                            'PASS prepared voice receipts','startup retry host submitted once',
                           'PASS shared transcript uses only the recording page for automatic translation',
                           'PASS home reduced motion and restored normal effects',
                           'Splash visibility dark 2 [ true, true, true ]',
                           'Splash visibility light 2 [ true, true, true ]',
                           'PASS Google mini independent taskbar window','PASS Google mini WebView2 isolation',
                           'PASS workspace replies across reload','PASS Telegram Web k','PASS Telegram Web a',
                           'PASS ambiguous contact and note snapshots','PASS recovered account list',
                           'PASS prepared panel excludes retained bridge data','PASS bridge diff: every step',
                           'PASS separate account numbers and web ports','PASS prepared panel rejects duplicate cdpPort recovery',
                           'PASS prepared panel rejects duplicate webPort recovery','PASS account delete: 6/6',
                           'PASS signal import','PASS native startup without Node or web',
                           'PASS responsive workspace through paused browser','PASS WhatsApp empty drawer',
                           'PASS concurrent tab close keeps the last page and retries rejected commands',
                           'PASS resource decline never grants another open',
                           'PASS imports retain concurrent replies and terms without restoring removed rows'):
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

records=['工作流\t运行链接\t提交\t尝试\t开始(UTC)\t状态\t结论']
for page in range(1,6):
    prior=json.loads(api('runs?branch=codex%2Ffull-audit-779&event=push&per_page=100&page='+str(page)))['workflow_runs']
    for item in prior:
        assert item['head_branch']=='codex/full-audit-779'
        records.append('\t'.join([item['name'],item['html_url'],item['head_sha'],str(item['run_attempt']),
                                  item['created_at'],item['status'],item['conclusion'] or 'pending']))
    if len(prior)<100: break
(out/'attempts.tsv').write_text('\n'.join(records)+'\n')
refs=['产物\t保留至 UTC\t链接\tGitHub 摘要']
ranges={}
for run_id in [rid,run]:
    for art in json.loads(api('runs/'+run_id+'/artifacts?per_page=100'))['artifacts']:
        link=f"https://github.com/{repo}/actions/runs/{run_id}/artifacts/{art['id']}"
        refs.append('\t'.join([art['name'],art['expires_at'],link,art.get('digest') or '']))
        if run_id!=rid or not re.fullmatch('candidate-provenance|ranges-(workspace|translation|whatsapp|regression|sites)',art['name']): continue
        body=api(f"artifacts/{art['id']}/zip")
        if art.get('digest'): assert 'sha256:'+hashlib.sha256(body).hexdigest()==art['digest']
        with zipfile.ZipFile(io.BytesIO(body)) as pack:
            if art['name']=='candidate-provenance':
                for filename in ('build-provenance.txt','installer-sha256.txt','stage-manifest.txt'):
                    (out/filename).write_bytes(pack.read(filename))
                provenance=(out/'build-provenance.txt').read_text(encoding='utf-8-sig').splitlines()
                assert 'source='+head in provenance and 'payload=13767995f1a9b1014e68a8ae7278143052b73b11' in provenance
                staged=(out/'stage-manifest.txt').read_text(encoding='utf-8-sig').splitlines()
                total=sum(int(row.split('\t')[0]) for row in staged)
                assert 'stageBytes='+str(total) in provenance
                print('::notice title=Staged files::',len(staged),total,*(row for row in provenance if row.startswith('installer')))
                continue
            tsv=pack.read(art['name']+'.tsv')
        (out/(art['name']+'.tsv')).write_bytes(tsv)
        for line in tsv.decode().splitlines():
            if not line: continue
            key,level,path,suite,count=line.split('\t')
            ranges.setdefault(key,[]).append((suite,int(count),status.get('e2e ('+suite+')')))
(out/'artifacts.tsv').write_text('\n'.join(refs)+'\n')
with (out/'history-current.tsv').open() as f:
    rows=list(csv.reader(f,delimiter='\t'))
with (out/'history-execution.tsv').open('w') as f:
    writer=csv.writer(f,delimiter='\t',lineterminator='\n')
    writer.writerow([*rows[0],'V8测试区间与套件','提交定位','复审限制','同次构建日志中观察到的后续成功标记'])
    for row in rows[1:]:
        key=row[0]
        proof=' | '.join(f'{s} max={n} job={r}' for s,n,r in ranges.get(key,[])) or '缺少唯一执行区间'
        link=f"https://github.com/{repo}/blob/{head}/{row[5]}"
        if row[7]: link+='#L'+row[7].split(',')[0]
        marker=receipts.get(key,'')
        writer.writerow([*row,proof,link,'区间与后续标记不等于单行跟踪，须结合断言及步骤结果核对',marker if marker in marks else ''])
    print('::notice title=History receipts::',*[key for key,marker in receipts.items() if marker in marks])
for level in ['P0','all']:
    group=[row for row in rows[1:] if level=='all' or row[1]==level]
    observed=[row[0] for row in group if any(n>0 and r=='success' for _,n,r in ranges.get(row[0],()))]
    print('::notice title=Paths::history',level,'total',len(group),'observed',len(observed),'outside',*[row[0] for row in group if row[0] not in observed][:55])
print('::notice title=Trace::',len(rows)-1,'registry rows',len(ranges),'unique anchors observed incl. added cases')
