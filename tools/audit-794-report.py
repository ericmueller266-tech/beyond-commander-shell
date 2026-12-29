"""Only numerical fixtures, reviewed file locations and allowlisted CI metadata leave the runner."""
import os, re, json, math, csv, io, zipfile, subprocess, statistics, time, shutil
from pathlib import Path
from collections import Counter
from statistics import median

base, head, repo = [os.environ[k] for k in ('BASE','GITHUB_SHA','GITHUB_REPOSITORY')]
job=int(os.environ['GITHUB_RUN_ID'])
out=Path('report')
out.mkdir(exist_ok=True)
url=f'https://github.com/{repo}/actions/runs/'
def api(key,raw=False):
    v=subprocess.check_output(['gh','api','repos/'+repo+'/'+key])
    return v if raw else json.loads(v)
def save(name,value):
    (out/name).write_text(value,encoding='utf-8')
def table(name,header,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(header)
        writer.writerows(rows)
def pick(values,p):
    return sorted(values)[math.ceil(len(values)*p)-1]
def stats(vals):
    return [len(vals),statistics.mean(vals),median(vals),pick(vals,.95),pick(vals,.99),max(vals)]+[
        v for limit in (300,500,1000) for v in (sum(x>limit for x in vals),sum(x>limit for x in vals)/len(vals))]
def fmt(x):
    return '缺测' if x is None else str(round(x,2))
def md(rows):
    return '\n'.join('| '+' | '.join(str(x) for x in row)+' |' for row in rows)
runs=[]
for i in range(80):
    runs=[r for r in api('actions/runs?head_sha='+head+'&per_page=50')['workflow_runs'] if r['event']=='workflow_dispatch' and r['head_sha']==head]
    if len(runs)>=4 and all(r['status']=='completed' for r in runs):break
    if not runs and i>=2:break
    time.sleep(90)
fixed=[52453966986,52454201496,52454405485,52454575890,52454771495,52455117054,52455557386,52455560498,52455563228,52455566185,52455528214,52455814453,52456010022,52456128572,52456277445,52456446052,52456836112,52457031377,52457227213,52457431547]
runs+=[api('actions/runs/'+str(n)) for n in fixed+[job]]
notes=['# Build 794 云端审查记录','',f'基准 {base}  ',f'候选 {head}  ',
'本报告统计合成页面的本地提交。未触达真实账号、业务服务或用户数据。完整走读和真实现场验证仍有缺口，不能据此批准合并。','',
'## 性能对比','',
'每台机器单独比较。表中是四轮各自统计量的中位数，差值为候选减基准。全量轮次见 pairs.csv，分布与超限比例见 latency.csv。小样本 P99 会落在最大值。RSS 含共享页重复计数，独占成本参考 privateMiB 与 pssMiB。','']
pairrows=[]; latency=[]; detail=[]; lifecycle=[]; timings=[]; tasks=[]; links=[]; results=[]; soak=[]; history=[]; observed=[]; peaks=[]; errors=[]
metrics=['sendP95Ms','fillP95Ms','sendP99','fillP99','sendMax','fillMax','over500','cpuMs','longTasks','switchP95Ms','scrollP95Ms','rssMiB','anonymousMiB','pssMiB','privateMiB','retainedMiB','heapMiB','nodes','listeners','layouts','taskMs','processes','actionsMs','readyMs']
def evaluate(n,z,filename):
    bundle=json.loads(z.read(filename))
    assert bundle['base']==base and bundle['head']==head
    pairs=bundle['pairs']
    assert [p['order'] for p in pairs]==['AB','BA','BA','AB']
    for i,p in enumerate(pairs):
        for role in p['order']:
            logname=next(k for k in z.namelist() if k.endswith(p[role+'Log']))
            lines=z.read(logname).decode().splitlines()
            info=json.loads(lines[0])
            assert info['inject']==('comparison/' if role=='A' else '')+'payload/resources/app/patch/inject'
            assert lines[-1]=='PASS load '+info['day']
            raw=[json.loads(l[8:]) for l in lines if l.startswith('SAMPLES ')]
            assert [s['pages'] for s in raw]==[1,5,10,20,25,30,50]
            for s,row in zip(raw,p[role],strict=True):
                count=s['pages']
                assert row['pages']==count
                ids=[n,i+1,p['order'],role,count]
                for k in ('send','fill','switch','scrollFrame'):
                    vals=s[k] if k!='scrollFrame' else [v for q in s[k] for v in q]
                    if vals:latency.append(ids+[k]+stats(vals))
                    if k in ('send','fill'):
                        row[k+'P99']=pick(vals,.99)
                        row[k+'Max']=max(vals)
                stride=3 if count%3 else (5 if count%5 else 7)
                for j in range(count):
                    t=(j*stride+21)%count
                    f=(j*stride)%count
                    detail.append(ids+[j+1,t+1,t%12,'点击' if j%2 else '回车',s['send'][t],f+1,s['fill'][j]]+[s['fillSteps'][j][k] for k in ('ready','click','select','insert','read')])
                pairrows.append(ids+[row.get(k) for k in metrics])
    notes.extend(['### 运行 '+str(n),'','| 页数 | 指标 | A | B | 差值 | 变化率 |','|---:|---|---:|---:|---:|---:|'])
    for j,count in enumerate([1,5,10,20,25,30,50]):
        summary=[]
        for k in metrics:
            values=[[p[role][j].get(k) for p in pairs] for role in ('A','B')]
            a,b=[median(v) if None not in v else None for v in values]
            d=b-a if a is not None and b is not None else None
            pct=fmt(100*d/a)+'%' if a and d is not None else '—'
            notes.append(md([[count,k,fmt(a),fmt(b),fmt(d),pct]]))
            if k in ('sendP95Ms','fillP95Ms','sendMax','rssMiB','privateMiB','retainedMiB'):
                summary.append([fmt(a),fmt(b)])
        if count>=30: print('::notice::pair',n,count,summary)
    notes.append('')
winrows=[]; bytype=[]; release=[]; logs_by_job={}; testcounts=[]
for run in runs:
    n=run['id']
    results.append([n,run['head_sha'],run['name'],run['conclusion'] or '报告生成中',url+str(n)])
    jobs=api(f'actions/runs/{n}/jobs?per_page=100')['jobs']
    if n not in fixed and n!=job:
        try:
            log=subprocess.check_output(['gh','run','view',str(n),'-R',repo,'--log'],stderr=subprocess.DEVNULL).decode('utf8','replace')
            observed.extend(l for l in log.splitlines() if 'PASS ' in l or 'ok ' in l)
            counts=re.findall(r'# (pass|fail|skipped|cancelled) (\d+)',log)
            print('::notice::run',n,run['conclusion'],Counter(j['conclusion'] for j in jobs),counts[-12:])
            for g in jobs:
                logs_by_job[g['name']]=[line for line in log.splitlines() if line.startswith(g['name']+'\t') and ('PASS ' in line or 'ok ' in line)]
            testcounts.extend([n,kind,int(count)] for kind,count in counts)
            envs=re.findall(r'(?:Runner: |Image: |Comparing )([a-zA-Z0-9. =_-]{5,132})',log)
            save('runner-'+str(n)+'.txt','\n'.join(envs[:25]))
            if run['conclusion']!='success':
                print('::notice::failure positions',n,re.findall(r'(?:[a-z0-9-]+\.cjs:\d+|AssertionError|TimeoutError|HTTP [0-9]{3})',log)[-10:])
        except Exception:errors.append([n,'日志','不可读'])
    for j in jobs:
        for s in j.get('steps',[]):
            title=s['name'] if not s['name'].startswith('Run ') else '命令步骤 '+str(s['number'])
            tasks.append([n,j['name'],j['conclusion'],s['number'],title,s['conclusion'],j['html_url']])
        if n in fixed or j['status']!='completed':continue
        if j['conclusion']!='success':errors.append([n,j['name'],j['conclusion']])
    for a in api(f'actions/runs/{n}/artifacts?per_page=100')['artifacts']:
        name=a['name']
        links.append([n,name,a['expires_at'],a['expired'],url+str(n)+'/artifacts/'+str(a['id'])])
        if n in fixed and n>52455117054:
            if n in [52455557386,52455563228] and name.startswith('replay-'):
                try:
                    prior=zipfile.ZipFile(io.BytesIO(api('actions/artifacts/'+str(a['id'])+'/zip',True)))
                    for entry in prior.namelist():
                        if entry.endswith('pairs.json'):(out/('earlier-'+str(n)+'-pairs.json')).write_bytes(prior.read(entry))
                        if entry.endswith('run.log'):
                            data=[json.loads(l[8:]) for l in prior.read(entry).decode().splitlines() if l.startswith('SAMPLES ')]
                            if data:save('earlier-'+str(n)+'-'+Path(entry).parent.name+'.json',json.dumps(data))
                except Exception as e:errors.append([n,'首轮明细',type(e).__name__])
            continue
        if name not in ['JS-execution','windows-794','source-794','load-794','history-794','replay-proof','recovery-794'] and not name.startswith(('replay-','profile-')):continue
        try:
            z=zipfile.ZipFile(io.BytesIO(api('actions/artifacts/'+str(a['id'])+'/zip',True)))
            for file in z.namelist():
                if file.endswith('/'):continue
                leaf=Path(file).name
                if leaf=='pairs.json':
                    evaluate(n,z,file)
                    (out/(str(n)+'-pairs.json')).write_bytes(z.read(file))
                elif leaf=='run.log':
                    logs=z.read(file).decode().splitlines()
                    info=json.loads(logs[0])
                    raw=[json.loads(l[8:]) for l in logs if l.startswith('SAMPLES ')]
                    if raw:save(str(n)+'-'+Path(file).parent.name+'.json',json.dumps(raw))
                    for l in logs:
                        if l.startswith('RELEASE '):
                            rel=json.loads(l[8:])
                            release.append([n,file]+[rel[k] for k in ('pages','closed','contexts','targets')])
                        if l.startswith('RESOURCES '):
                            _,r,x=l.split(' ',2)
                            soak.append([n,info['level'],int(r)]+[json.loads(x).get(k) for k in ['rssMiB','anonymousMiB','pssMiB','privateMiB','heapMiB','nodes','listeners']])
                    seeds=[l.split()[1] for l in logs if re.search(r'^PASS \d+ \d+ operations 12 independent simulated submissions$',l)]
                    rounds=[l for l in logs if re.search(r'^PASS round \d+ events \d+ elapsedMs \d+$',l)]
                    if info['level']!='load':
                        history.append([n,info['level'],len(seeds),len(rounds),rounds[-1] if rounds else '',len(raw),logs[-1]=='PASS '+info['level']+' '+info['day']])
                        save(str(n)+'-seeds.txt','\n'.join(seeds))
                elif leaf.endswith('.jsonl'):
                    records=[json.loads(line) for line in z.read(file).splitlines()]
                    (out/(str(n)+'-'+leaf)).write_bytes(z.read(file))
                    for r in records:
                        if r['kind'] in ('sample','win'):
                            for ptype in set(p['type'] for p in r['rows']):
                                cohort=[p for p in r['rows'] if p['type']==ptype]
                                values=[p.get('privateBytes') if r['kind']=='win' else (p.get('metrics') or [None]*4)[3] for p in cohort]
                                total=r['sum'][1 if r['kind']=='win' else 3]
                                value=None if None in values else sum(values)
                                bytype.append([n,leaf,r['cycle'],r['phase'],r['n'],ptype,len(cohort),
                                   value/(1048576 if r['kind']=='win' else 1) if value is not None else None,
                                   value/total if total and value is not None else None,sum(p['cpuTime'] for p in cohort)])
                        if r['kind']=='sample':
                            lifecycle.append([n,leaf,r['cycle'],r['phase'],r['n'],len(r['rows']),*r['sum'],r['avail'],r['driver']['rss']/1048576])
                        elif r['kind']=='win':
                            winrows.append([n,leaf,r['cycle'],r['phase'],r['n'],len(r['rows']),*r['sum'],r['commit'],r['avail']])
                        elif r['kind']=='timing':
                            phases=[[p[0],p[2] if p[0]=='verifyDraft' else '',round(p[3]-r['start'],2)] for p in r['phases']]
                            timings.append([n,leaf,r['count'],r['i']+1,r['route'],r['click'],round(r['send'],2),json.dumps(phases)])
                elif leaf in ['regions.csv','numstat.tsv','candidate-tree.txt','status.tsv','candidate.patch','commits.txt','changes.txt','tree.tsv','regression.tsv','history.json','history50.json','runner.txt'] or re.fullmatch(r'[0-9a-f]{40}\.tsv|[1-3]\.txt',leaf):
                    (out/(str(n)+'-'+leaf)).write_bytes(z.read(file))
        except Exception as ex:
            errors.append([n,name,type(ex).__name__])
            print('::warning::Incomplete evidence',n,name,type(ex).__name__,ex.__traceback__.tb_lineno)

ids=['运行','轮次','次序','角色','页数']
table('tests.csv',['运行','类别','计数'],testcounts)
table('pairs.csv',ids+metrics,pairrows)
table('latency.csv',ids+['动作','样本数','均值','中位','P95','P99','最大','超300','比例300','超500','比例500','超1000','比例1000'],latency)
table('events.csv',ids+['遍历序号','提交页号','路由号','入口','提交毫秒','输入页号','输入毫秒','就绪','点击','全选','插入','回读'],detail)
table('runs.csv',['运行','提交','工作流','结果','链接'],results)
table('artifacts.csv',['运行','名称','到期','已过期','链接'],links)
table('steps.csv',['运行','任务','结果','步骤号','步骤','步骤结果','链接'],tasks)
table('recovery.csv',['运行','分组','循环','阶段','页数','进程','RSS','匿名','PSS','私有','可用','驱动RSS'],lifecycle)
table('slow.csv',['运行','分组','页数','页号','路由号','点击','毫秒','阶段与相对时间'],sorted(timings,key=lambda r:-r[6]))
table('soak.csv',['运行','分组','轮','RSS','匿名','PSS','私有','堆','节点','监听'],soak)
table('seeds.csv',['运行','类型','种子数','轮数','结束记录','负载档数','完整'],history)
table('exceptions.csv',['运行','项目','状态'],errors)
print('::notice::weekly/nightly',history)
print('::notice::total',len(pairrows),len(detail),len(lifecycle),len(winrows),len(release),'errors',errors[:6])
for n in set(r[0] for r in lifecycle):
    print('::notice::closed',n,[(r[1],r[2],r[3],r[6:10]) for r in lifecycle if r[0]==n and r[3] in ['empty','idle','closed300000']])

table('windows.csv',['运行','分组','循环','阶段','页数','进程','工作集字节','进程私有字节','句柄','线程','GDI','USER','系统提交字节','可用MiB'],winrows)
def curve(path,title,series):
    series=[(label,[(i,v) for i,v in pairs if v is not None]) for label,pairs in series]
    if not any(points for _,points in series):return
    x=max(i for _,points in series for i,v in points) or 1
    y=max(v for _,points in series for i,v in points) or 1
    shapes=['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 980 454" font-family="sans-serif" font-size="14"><rect width="980" height="454" fill="#fafafa"/>',f'<text x="24" y="34" font-size="19" fill="#193145">{title}</text>']
    for t in range(6):
        yy=386-60*t
        shapes.extend([f'<path d="M86 {yy} H943" stroke="#d5e1e5"/>',f'<text x="16" y="{yy+5}">{round(t*y/5)}</text>'])
    for j,(label,points) in enumerate(series):
        color=['#04665f','#ad4e1d','#3767ba','#7b4990'][j%4]
        poly=' '.join(f'{86+857*i/x:.1f},{386-300*v/y:.1f}' for i,v in points)
        shapes.extend([f'<polyline fill="none" stroke="{color}" stroke-width="2.6" points="{poly}"/>',f'<text x="{90+200*j}" y="64" fill="{color}">{label}</text>'])
        for i,v in points:
            shapes.append(f'<circle cx="{86+857*i/x}" cy="{386-300*v/y}" r="3.5" fill="{color}"><title>{i} · {fmt(v)} MiB</title></circle>')
    for t in range(6):
        shapes.append(f'<text x="{86+857*t/5-6}" y="420">{round(t*x/5)}</text>')
    save(path,''.join(shapes)+'</svg>')
for run_id in set(r[0] for r in soak):
    subset=[r for r in soak if r[0]==run_id]
    curve('soak-'+str(run_id)+'.svg','持续运行 · 横轴为轮次，纵轴为 MiB',[(k,[(r[2],r[i]) for r in subset]) for i,k in enumerate(['RSS','匿名常驻','PSS','私有驻留'],3)])
    if len(subset)>4:print('::notice::soak',run_id,subset[0],subset[len(subset)//2],subset[-1])
net=[]
for src,index,divisor in [(lifecycle,9,1),(winrows,7,1048576)]:
    for run_id,leaf in sorted(set((r[0],r[1]) for r in src)):
        subset=[r for r in src if r[:2]==[run_id,leaf]]
        empty=next((r[index] for r in subset if r[3]=='empty'),None)
        if empty is None:continue
        curves=[]
        for cycle in [1,2]:
            group=[r for r in subset if r[2]==cycle]
            prev,last=0,empty
            for r in group:
                if r[index] is None:continue
                phase=r[3]
                delta=(r[index]-last)/divisor/(r[4]-prev) if phase=='open' and prev!=r[4] else None
                net.append(r[:5]+[r[index]/divisor,(r[index]-empty)/divisor,delta])
                if phase=='open':prev,last=r[4],r[index]
            for tag in ['half','closed']:
                curves.append((str(cycle)+(' 关一半' if tag=='half' else ' 全关'),[(int(r[3][len(tag):])//1000,r[index]/divisor if r[index]!=None else None) for r in group if r[3].startswith(tag)]))
        curve('close-'+str(run_id)+'-'+leaf+'.svg','关闭后 · 横轴为秒，纵轴为'+('私有驻留' if divisor==1 else '私有字节')+'（MiB）',curves)
table('net.csv',['运行','分组','循环','阶段','页数','私有MiB','相对空浏览器净增MiB','分档每新增一页MiB'],net)
table('process.csv',['运行','分组','循环','阶段','页数','进程类别','进程数','私有MiB','私有占比','CPU秒'],bytype)
table('release.csv',['运行','相对日志','页数','已关','遗留上下文','遗留页面'],release)
for runid in sorted(set(r[0] for r in detail)):
    slowest=sorted([r for r in detail if r[0]==runid],key=lambda r:-r[9])
    print('::notice::worst',runid,slowest[0][:10],[(r[1],r[3],r[6],r[9]) for r in slowest if r[9]>500])
for leaf in sorted(set(r[1] for r in timings)):
    worst=max((r for r in timings if r[1]==leaf),key=lambda r:r[6])
    print('::notice::stages',worst[:7],worst[7][:460])
notes.extend(['## 回收、提交与长测','',
'回收明细见 net.csv 和 close 图。Linux 按进程私有常驻计，Windows 记录浏览器私有字节，系统提交还包括运行器其他进程。独立诊断的时点与正式耗时轮次不同。进程类型见 process.csv，时序见 slow.csv。缺失的指标留空。','',
'| 运行 | 分组 | 循环 | 50 页空闲 | 关半 5 分钟 | 全关 5 分钟 | 全关较空载净增 |','|---|---|---|---:|---:|---:|---:|'])
for n,leaf,cycle in sorted(set(tuple(r[:3]) for r in net)):
    subset={r[3]:r for r in net if r[:3]==[n,leaf,cycle]}
    notes.append(md([[n,leaf,cycle]+[fmt(subset.get(k,[None]*7)[idx]) for k,idx in [('idle',5),('half300000',5),('closed300000',5),('closed300000',6)]]]))
notes.extend(['','长测完整性见 seeds.csv、soak.csv 和 soak 图。每次模拟提交以本地合成记录为准，末次交互到真实网络送达未测。慢事件诊断把合成宿主、页面输入和最终按钮阶段放在同一时间轴，slow.csv 用相对毫秒。独立复现记录不与原始慢事件直接拼接。',''])

basefiles=next(out.glob('*-tree.tsv'))
walked={
'frontend/patch/inject/bt-runtime.js.in':'请求取走前撤回，连接恢复、回执与兼容扩展隔离',
'frontend/inject/signal-desktop-guard.js':'观察器生命周期与退出、Quill、媒体和选择器受控路径',
'frontend/adapters/messenger.js':'Lexical 受信写入，主区域、E2EE 及线程路径',
'frontend/adapters/facebook.js':'消息页和非消息页对话弹窗边界、草稿路径',
'frontend/adapters/instagram.js':'两种域名、气泡与居中提示、会话路由',
'frontend/adapters/google-voice.js':'多图缩略图与占位、账号归属、布局释放、离开条件',
'frontend/adapters/snapchat.js':'唯一可用编辑器，无按钮回车排除语义不明和禁用按钮',
'frontend/adapters/textnow.js':'布局恢复、会话 ID 与 hash，广告占位重用',
'frontend/adapters/telegram.js':'两种网页、ProseMirror 选区、群组、引用及保存',
'frontend/adapters/badoo.js':'地区路由、发送按钮、二级编辑器、气泡边界',
'frontend/adapters/signal-desktop.js':'按线程检测卡住状态、媒体身份、选择器和回车入口',
'frontend/adapters/whatsapp.js':'配文图标、绿色对勾、通讯录、侧栏、媒体和计时器归属',
'tests/e2e/composer-render.cjs':'字体降级、缩放、原生边界与布局回归',
'tests/fixtures/regressions.tsv':'逐行读登记条目，定位与执行证据分级列出，尚未逐项人工复现',
'tests/fixtures/safe-editors.cjs':'合成 Lexical 段落、Emoji 模型与粘贴回调',
'tests/e2e/bundle-references.cjs':'8 个入口的语法与未解析变量，不验证删除方法的无引用性',
'tests/patch-inject.cjs':'独立构建、双世界、受限回环、作用域、监听释放',
'tests/release-version.cjs':'显示版本与内部编号、发布说明来源及评测重试桩',
'AGENTS.md':'约束、验证边界、发布门禁',
'.github/workflows/build.yml':'打包依赖、版本、检查顺序、写权限及发布条件',
'.github/workflows/stability.yml':'手动与定时选择、基准、同机配对、留存',
'.github/workflows/hymt-variants.yml':'模型下载和回写分支，未触发',
'.github/workflows/translation-eval.yml':'真实渠道调用及回写，未触发',
'frontend/core/safe-composer.js':'写入时序，草稿、IME、焦点、旧工具栏引用；composer-lifetime',
'frontend/core/send-gate.js':'宿主终验、锁、同次事件、IME 弱引用；send-gate',
'frontend/core/translation-scan.js':'同步缓存失效、可见性和断开行；history-scan-benchmark',
'frontend/core/translation-request.js':'请求归属、取消、缓存与排队；translation-pipeline',
'frontend/core/translation-pipeline.js':'地址恢复、优先级和数字核对',
'frontend/core/write-checks.js':'并行模型确认与延迟、回滚；write-checks',
'frontend/core/ime.js':'组合保护与换行',
'frontend/core/chinese-policy.js':'受保护字符集',
'frontend/core/plain-draft.js':'表情与中英文标点',
'frontend/adapters/registry.json':'域名、路由、桌面端、兼容范围',
'frontend/adapters/pof.js':'可见条目、气泡正文与头像',
'frontend/adapters/caller.js':'路径约束',
'frontend/adapters/match.js':'主机匹配',
'frontend/adapters/draft-context.js':'引用快照、附件和会话复核',
'tools/build-patch-bundle.cjs':'隔离世界、MAIN 私有全局和兼容生成',
'tools/assets/update-notes.txt':'两个发布页共用的八条说明',
'tests/e2e/multi-page.cjs':'分档、页面遍历与提交计时',
'tests/e2e/performance-pairs.cjs':'来源、配对和相对预算',
'tests/e2e/stability-run.cjs':'种子、长测、成功标志和日志验证',
'tests/e2e/inject-host.cjs':'离线模拟宿主和模型复核',
'tests/e2e/history-scan-benchmark.cjs':'缓存失效与嵌套正文等价性',
'tests/e2e/composer-lifetime.cjs':'虚拟列表、孤立行、移除与恢复',
'tests/fixtures/safe-panel.cjs':'真实鼠标键盘输入与协议回读成本',
'tests/send-gate.cjs':'IME 交接和发送许可撤销',
'tests/write-checks.cjs':'延迟回执与过期内容',
'tests/performance-budget.cjs':'退化正反例',
'tests/stability-registry.cjs':'P0 定位与执行证据差异'}
partial={'frontend/patch/contentscript/wbx-translate.js.in':'1-62,1007-1145,1203-1260,2771-2881,3551-3579',
'src/Core/Core.R2_Inject.cs':'1-96,385-511,884-954','tests/e2e/safe-composer.cjs':'1-84,526-839','tests/stability.cjs':'207-309',
'tests/e2e/sites-send-safety.cjs':'1-139'}
ledger=[]
for line in basefiles.read_text().splitlines()[1:]:
    sha,size,lines,f,_=line.split('\t')
    cat='非文本或编码待核对' if lines=='None' else '历史结果' if f.startswith('eval/results/') else '文本'
    status='已读' if f in walked else '部分' if f in partial else '待核'
    ledger.append([base,f,sha,size,lines,cat,status,('1-'+lines if f in walked else partial.get(f,'')),walked.get(f,'')])
table('coverage.csv',['版本','文件','对象','字节','行数','类型','状态','已读区间','核对范围'],ledger)
print('::notice::coverage',Counter(row[6] for row in ledger))
joined='\n'.join(observed)
regions={}
for f in out.glob('*-regions.csv'):
    for key,level,path,entry,hits in list(csv.reader(f.open()))[1:]:
        if int(hits)>0:regions.setdefault(key,[]).append(entry)
workflow=Path('.github/workflows/build.yml').read_text()
def candidates(p):
    links=[]
    for line in workflow.splitlines():
        if p in line and 'node ' in line:links.append(p)
    if p.endswith(('.cjs','.mjs')):
        for source in Path('tests/e2e').glob('*.*js'):
            if source.as_posix() in workflow and source.as_posix()!=p and Path(p).stem in source.read_text():links.append(source.as_posix())
    return ' '.join(sorted(set(links)))
defects=[
['794-M1','P1','网页安全框','关闭会话后没有下一个编辑器','旧工具栏仍有尺寸观察，期望释放','清除断开节点和预览作用域','52454405485','8216c052','tests/e2e/composer-lifetime.cjs'],
['794-M2','P1','输入法','选字完成并卸载编辑器','选字期限后仍有强引用，期望可回收','WeakSet 保留选字窗口和对象身份','52454405485','8216c052','tests/send-gate.cjs'],
['794-M3','P1','网页和 Signal 注入桥','宿主没有取走写入或翻译请求，等到超时或取消再重连','旧队列可取走 32 次过期写入和 16 次取消请求，期望全为 0','按编号撤销未领取项，清除定时器与取消监听。已取走的任务无法追回','52455814453','e20d8f25','tests/e2e/runtime-queue.cjs + tests/stability.cjs'],
['794-M4','P1','Signal 桌面','移走 40 个已观察工具栏','回收后仍保留 40 个，期望 0','弱引用和注销清理，退出仍断开活跃观察','52456277445','355be7a5','tests/e2e/runtime-queue.cjs --desktop'],
['794-P1','P2','安全框','稳定布局重画','重复写入 7 个属性，期望 0','属性变更时才写，复查缩放和字体回退','52455814453','6ba03728','tests/e2e/composer-render.cjs'],
['794-G1','P1','性能核验','删改样本、替换来源或输入分段','旧检查允许仅有汇总的记录，应核对原值','复算分布并核实两棵 Git 检出和路径','52454405485','f193da34','tests/performance-budget.cjs'],
['794-G2','P1','性能核验','单项长尾反复出现或某路由持续慢','单次汇总可能掩盖问题','逐配对看超过 500 次数和各路由均值','代码审查','f193da34','tests/performance-budget.cjs'],
['794-G3','P1','性能核验','长测中后段持续增长或缺样','原先只检查模拟提交轮数','同时核对采样顺序与后段增量','代码审查','f193da34','tests/stability-registry.cjs'],
['794-G4','P1','性能核验','关页后仍有目标或缺页级计数','浏览器整体退出掩盖页面存活','计时后独立核实目标和上下文均释放，逐页复算资源','代码审查','787c53cd','tests/performance-budget.cjs + multi-page.cjs'],
['794-C1','P3','宿主','最终读稿','初步草稿判断随后被重新计算','删除重复判断，保留模型和最终判断','代码审查','6ba03728','tests/launch 发送保护与打包检查'],
['794-R1','待确认','WhatsApp','完整安全框套件多行重试','两次 799 行等待提交超时','单独用例和随后两版整段通过，未确认根因','52455557386 / 52456128572','','tests/e2e/safe-composer.cjs'],
['794-R2','待确认','性能','50 页多路切换','首候选第二台发送 P95 和长任务超预算','保留失败，未放宽门禁。运行器竞争和页面时序仍需区分','52455563228','','tests/e2e/performance-pairs.cjs']]
table('issues.csv',['编号','级别','平台','触发','发现与预期','处理与边界','首次证据','提交前缀','测试'],defects)

mapping=[]
for row in list(csv.reader(open('tests/fixtures/regressions.tsv'),delimiter='\t',quoting=csv.QUOTE_NONE))[1:]:
    key,level,title,path,anchor=row
    content=Path(path).read_text()
    count=content.count(anchor) if anchor!='-' else 0
    line=content[:content.find(anchor)].count('\n')+1 if count else ''
    mapping.append([key,level,title,path,line,count,candidates(path),' '.join(sorted(set(regions.get(key,[])))),'日志文本命中' if count and anchor in joined else '未见同名输出，需复核断言'])
table('historical.csv',['编号','等级','核对项','文件','定位行','出现次数','直接或间接入口线索','独立 V8 区间命中入口','候选运行日志'],mapping)
print('::notice::history',len(mapping),Counter(r[1] for r in mapping),sum(bool(row[-2]) for row in mapping if row[1]=='P0'))
matrix=[]
for site in json.loads(Path('frontend/adapters/registry.json').read_text()):
    key=site['id']
    code=Path('frontend/adapters/'+key+'.js').read_text()
    entry=re.search(r'enterOnly:\s*(true|false)',code)
    suite={'whatsapp':'whatsapp','telegram':'translation','signal-desktop':'translation'}.get(key,'sites')
    entrypoint={'whatsapp':'wa-send-safety + safe-composer','telegram':'telegram','signal-desktop':'signal-desktop + signal-picker-focus','google-voice':'sites-send-safety + gv-layout','badoo':'sites-send-safety + badoo'}.get(key,'sites-send-safety')
    statuses=[row[2] for row in tasks if row[0] not in fixed and row[1]=='e2e ('+suite+')']
    matrix.append([key,','.join(site['matches']),site.get('callerPath',site.get('healthPath','')),entry[1] if entry else '需核对动态规则',
        '不适用' if site.get('desktop') or site.get('legacy')==False else '兼容入口待逐项核对',entrypoint+' · '+suite+' · '+str(statuses[0] if statuses else '无记录')+'，分组结果，未逐动作签收'])
matrix.append(['Signal 网页桥','离线回环','','独立入口','','包内验证按步骤核对'])
table('platforms.csv',['平台','匹配','路径','仅回车','兼容扩展','证据范围'],matrix)
notes.extend(['## 复核范围与风险','',
'来源清单逐项记录在 coverage.csv。已读表示源文件按段读过，尚未完成所有调用方、异常与回退路径的独立复核。历史定位和命中不证明执行，详见 historical.csv。步骤、失败项、平台入口及报告生成时的保留期限分别见 steps.csv、exceptions.csv、platforms.csv、artifacts.csv。',
'',
'### 已定位的风险与修改','',
'1. 794-M1、M2。页面未切换到下一个编辑器时，原工具栏仍被尺寸观察器引用。选字完成对象超出保护期后仍由发送门持有。原始复现 52454405485，新用例检查观察器解除、重挂和独立 GC 回收。保留 100 毫秒选字保护。',
'2. 794-G1 至 G3。旧周测只验证汇总，原先缺少的原始样本、来源、峰值、持续长尾和后段增长检查已补。原有相对门槛及 500 毫秒 P95 上限不变。检测同一路由连续四组超过基准 25% 加 40 毫秒。参考三组纯净 50 页 P95 范围 234.7 至 246 毫秒，路由级阈值仍须更多运行验证。后段匿名增长超过 100 MiB 或起始值的 10% 中较高者且至少四分之三的间隔上升时报警。原周测 450 至 834 轮增长 38 MiB。',
'3. 794-P1。减少相同提示属性重复写入，宿主不再先计算随后会被覆盖的草稿判定。没有跳过正文核验或缩短编辑器稳定期。主机侧提速不能从模拟宿主推导。',
'',
'### 断线与观察器','',
'4. 794-M3。对未被宿主取走的操作，超时或取消后随即从队列撤回。断线合成试验中两种注入包各 32 份过期写入及 16 个已取消请求均由可重放变为零。没有向真实服务写入，已经由宿主取走的工作不能保证撤销。','',
'5. 794-M4。Signal 桌面观察器注册集合保留已卸载工具栏。单独回收诊断由 40 个降到 0 个，仍在使用的目标可观察，停止后不再回调。弱引用不可用时保留原来的退出清理。','',
'6. 794-G4。按每档逐页复算长任务、节点、堆和监听等计数。计时及堆诊断结束后，再核验所有页面、上下文和 CDP 页面目标确实退出。这不保证浏览器进程立即交还全部缓存。','',
'缺陷与证据汇总在 issues.csv。首轮独立负载 52455563228 的发送 P95 从 256.8 到 317.9 毫秒，长任务中位从 11.5 到 25.5，超出原始门槛。首轮工作台在多行确认处两次超时，单独复测和后续两版整套均通过，不能据此抹去前两次失败。早期另有输入均值解析错误、诊断任务缺少构建依赖及单测沿用旧定位文本的问题，均保留原失败运行。','',
'### 历史慢样本与限制','',
'历史运行 52445905979 的源码与正式版 Git 差异为空。635.3 毫秒发生于第 13 页 Messenger 合成 Lexical 编辑器，按步长 3 和偏移 21 还原为第 48 次提交，入口是点击。原始样本无该次分段，无法确认是排队、编辑器、回收还是调度。30 页和 50 页模拟只涉及十二条站点路由，不等于所有站点。驱动长测每轮分别回读两次完整记录，不能将其额外耗时计为产品开销。',
'',
'现场卡死后用户手动重启，无现场数据证明因果。真实服务送达、真实窗口环境、Windows 多开回收、客户资料断电故障与全部兼容回退仍需核查。所有采样均来自云端合成页面。诊断的空载及回收数据单独使用。不得将检查成功推断为系统内存已降低或零误发。',
'',
'### 下版说明建议','',
'多窗口聊天　关闭会话后及时释放旧输入框占用的资源，减少输入提示的重复刷新。','',
'断线恢复　重新连接后不再重复处理尚未取走的过期保存或已取消的翻译。','',
'### 运行记录','','| 运行 | 结果 | 提交 |','|---|---|---|',md([[f'[{n}]({u})',status,sha] for n,sha,_,status,u in results])])
save('审查报告.md','\n'.join(notes))
