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
fixed=[52453966986,52454201496,52454405485,52454575890,52454771495,52455117054,52455557386,52455560498,52455563228,52455566185,52455528214,52455814453,52456010022,52456128572,52456277445,52456446052,52456836112,52457031377,52457227213,52457431547,52458038183,52458041731,52458045371,52458048768,52458015410,52537300427,52537861516,52538158723,52538515152,52539182104,52539444370,52539767907,52539963686,52540157899,52540445913,52540481141,52540486262,52540492286,52540496719,52541141409,52541404596,52541594884,52541946673,52542130735,52542690246,52543184862,52544139989,52544594136,52544755573,52545073440,52545429385,52545464839,52545470981,52545476666,52545483320,52547197107,52547512818,52548082049,52548515573,52548985240,52549059887,52549280642,52549536258,52550111825,52550150930,52550157237,52550163325,52550169721,52550767620,52551122116,52552362324,52552399356,52552406225,52552412753,52552418348,52555504978,52556144368,52556363609,52556624374]
runs+=[api('actions/runs/'+str(n)) for n in fixed+[job]]
notes=['# Build 794 云端审查记录','',f'基准 {base}  ',f'候选 {head}  ',
'本报告统计合成页面的本地提交。未触达真实账号、业务服务或用户数据。完整走读和真实现场验证仍有缺口，不能据此批准合并。','',
'基准树 c8e9274b5354f619479bc02b1f8e80ff580d859e。两份正式安装包均为 72,553,194 字节，SHA-256 为 5ed1e5fd929d34ebd8cb4c8a8075aa719e12b2e1718ec0665428b08d0795ce29。原版更新说明共八条。外部资源 13767995f1a9b1014e68a8ae7278143052b73b11。仅在开发分支操作。', '',
'## 性能对比','','软件环境按各次记录区分。浏览器测试使用 Playwright 1.49.1、Lexical 0.28.0、Quill 2.0.3、ProseMirror view 1.41.3，构建声明 SDK 8.0.408、WebView2 1.0.2903.40。工作流配置与回放补丁同包，实际运行器以 runner 文件为准。','',
'每台机器单独比较。表中是四轮各自统计量的中位数，差值为候选减基准。全量轮次见 pairs.csv，分布与超限比例见 latency.csv。小样本 P99 会落在最大值。RSS 含共享页重复计数，独占成本参考 privateMiB 与 pssMiB。','']
pairrows=[]; latency=[]; detail=[]; lifecycle=[]; timings=[]; tasks=[]; links=[]; results=[]; soak=[]; history=[]; observed=[]; errors=[]; dispatch_runs=set(r["id"] for r in runs if r["id"] not in fixed+[job])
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
                row['switchP95Ms']=pick(s['switch'],.95)
                row['scrollP95Ms']=pick([v for samples in s['scrollFrame'] for v in samples],.95) if any(s['scrollFrame']) else None
                row['over500']=sum(v>500 for v in s['send'])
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
winrows=[]; bytype=[]; release=[]; logs_by_job={}; testcounts=[]; weekly_load=[]
if len(dispatch_runs)!=4:errors.append([job,'检查运行数量',len(dispatch_runs)])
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
            if n in [52455557386,52455563228,52458038183,52458045371,52540481141,52540492286,52545464839,52545476666,52550150930,52550163325,52552399356,52552412753] and name.startswith('replay-'):
                try:
                    prior=zipfile.ZipFile(io.BytesIO(api('actions/artifacts/'+str(a['id'])+'/zip',True)))
                    for entry in prior.namelist():
                        if entry.endswith('pairs.json'):(out/('earlier-'+str(n)+'-pairs.json')).write_bytes(prior.read(entry))
                        if entry.endswith('run.log'):
                            data=[json.loads(l[8:]) for l in prior.read(entry).decode().splitlines() if l.startswith('SAMPLES ')]
                            if data:save('earlier-'+str(n)+'-'+Path(entry).parent.name+'.json',json.dumps(data))
                except Exception as e:errors.append([n,'首轮明细',type(e).__name__])
            continue
        if name not in ['pof-cost','native-regions','JS-execution','windows-794','source-794','load-794','history-794','replay-proof','recovery-794'] and not name.startswith(('replay-','profile-')):continue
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
                    if info['level']=='weekly':
                        for sample in raw:
                            weekly_load.append([n,sample['pages'],*stats(sample['send']),*stats(sample['fill'])])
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
                        elif r['kind']=='timing' and n==job:
                            phases=[[p[0],p[2] if p[0]=='verifyDraft' else '',round(p[3]-r['start'],2)] for p in r['phases']]
                            reads=[p for p in r['phases'] if p[0]=='read']
                            timings.append([n,leaf,r['count'],r['i']+1,r['route'],r['click'],round(r['send'],2),json.dumps(phases),
                                r['round'],r['scroll'],len(reads),round(sum(p[1] for p in reads),2),round(sum(p[3]-p[2] for p in reads),2),
                                round(max((p[3]-p[2] for p in reads),default=0),2),
                                sum(1 for p in r['events'] if p[0]=='long' and p[3]<r['stop'] and p[3]+p[1]>r['start'])])
                elif leaf in ['pof-duration.json','native-version.txt','windows-js.csv','native-regions.csv','regions.csv','numstat.tsv','candidate-tree.txt','status.tsv','candidate.patch','commits.txt','changes.txt','tree.tsv','regression.tsv','history.json','history50.json','runner.txt'] or re.fullmatch(r'[0-9a-f]{40}\.tsv|[1-3]\.txt',leaf):
                    (out/(str(n)+'-'+leaf)).write_bytes(z.read(file))
        except Exception as ex:
            errors.append([n,name,type(ex).__name__])
            print('::warning::Incomplete evidence',n,name,type(ex).__name__,ex.__traceback__.tb_lineno)

ids=['运行','轮次','次序','角色','页数']
keys=['样本数','均值','中位','P95','P99','最大','超300','比例300','超500','比例500','超1000','比例1000']
table('weekly-load.csv',['运行','页数']+[a+k for a in ['提交','输入'] for k in keys],weekly_load)
table('tests.csv',['运行','类别','计数'],testcounts)
table('pairs.csv',ids+metrics,pairrows)
table('latency.csv',ids+['动作','样本数','均值','中位','P95','P99','最大','超300','比例300','超500','比例500','超1000','比例1000'],latency)
table('events.csv',ids+['遍历序号','提交页号','路由号','入口','提交毫秒','输入页号','输入毫秒','就绪','点击','全选','插入','回读'],detail)
table('runs.csv',['运行','提交','工作流','结果','链接'],results)
table('artifacts.csv',['运行','名称','到期','已过期','链接'],links)
table('steps.csv',['运行','任务','结果','步骤号','步骤','步骤结果','链接'],tasks)
table('recovery.csv',['运行','分组','循环','阶段','页数','进程','RSS','匿名','PSS','私有','可用','驱动RSS'],lifecycle)
table('slow.csv',['运行','分组','页数','页号','路由号','点击','毫秒','阶段与相对时间','顺序','启用滚动','读次数','同步读稿毫秒合计','读稿往返毫秒合计','最长单次往返','与提交重合的本页长任务数'],sorted(timings,key=lambda r:-r[6]))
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
'frontend/core/safe-composer-ui.js':'字库请求、兼容解码、键盘与鼠标事件、警告区和按钮焦点归属',
'tests/e2e/signal-picker-focus.cjs':'Quill、已打包桌面守卫、Radix 回焦、语言确认时序、跨窗口草稿、输入与表情检查',
'frontend/core/term-match.js':'相邻 UTF-16 字符、拉丁词边界、重复草稿匹配成本',
'frontend/core/reply-import.js':'文件异步读取后核对选择和储存忙状态，再按最新共享数据合并',
'frontend/core/translation-preferences.js':'账号偏好、字典、修订与统一通道容量、版本和一次性迁移',
'frontend/core/rail-menu.js':'更多、固定、取消与调整顺序，入口的焦点交接和同步隔离',
'tools/prepare-workspace-ui.cjs':'Signal 桥独立工具库、源包改写前提、发送和附件入口、面板与修订映射',
'CLAUDE.md':'指向仓库规则',
'README.md':'产品说明、绿色模式、窗口管理和发布路径',
'eval/.gitignore':'Python 缓存排除',
'eval/baseline.cjs':'离线评测历史请求及限制，不调用服务',
'.gitattributes':'补丁换行规则、前端 LF 约束',
'.gitignore':'排除本地密钥、发布物和测试结果',
'Program.cs':'主进程、后台守护、Signal 面板与桥进程、退出处理',
'BeyondShell.csproj':'打包资源映射、兼容输入锁、原生依赖与 UI 检查',
'Directory.Build.targets':'WinForms 的 WebView2 依赖选择',
'app.manifest':'权限、系统兼容与长路径',
'global.json':'SDK 版本与修订选择',
'signer/Program.cs':'独立窗体入口，只做静态检查',
'signer/Signer.csproj':'独立编译、共享类型来源',
'signer/SignerForm.cs':'资源释放、输入与异常处理，只看源码，未加载凭据、签发或访问剪贴板',
'frontend/adapters/registry.js':'按世界与路径匹配，安全输入区尺寸变化不得退回原生发送',
'frontend/adapters/manifest-match.js':'路径前缀、端口与域名后缀边界',
'frontend/adapters/composer.js':'表单所有者、附件切换、同一事件绑定和按钮歧义',
'frontend/adapters/controls.js':'搜索、登录、联系人、验证码和不明控件边界',
'frontend/adapters/editor.js':'DOM 与模型冲突，Emoji、隐藏正文、最终同步核验和 React 分支上限',
'frontend/adapters/messages.js':'联系人、草稿、实际收件人隔离，历史扫描和范围',
'frontend/adapters/recipient.js':'确认框展示标签与地址，限制控制字符和长度',
'frontend/adapters/secondary.js':'编辑与配文控件，预览切换与对话框作用域',
'frontend/adapters/pof-page.js':'后台五分钟回调，核查安全区和原生草稿，补附件回归',
'frontend/core/translation-cache.js':'按条数和字符成本限制，替换时先移除，不缓存超限结果',
'frontend/core/translation-scheduler.js':'前台预留、版本更替、通知全部等待者、缓存与取消边界',
'src/Modules/SharedReplies.cs':'资料库合并、磁盘写入后更新缓存、管道并发及版本冲突',
'src/Modules/SecureFile.cs':'兼容旧资料、格式拒绝和资源释放',
'src/Modules/DurableFile.cs':'写穿、替换、上一版保护、调用取消与失败回退；Interrupted',
'tests/securefile/Program.cs':'旧版数据、损坏、取消写入和上版保留；增加失败覆盖',
'tests/securefile/SecureFileTest.csproj':'链接宿主真实写盘代码，Windows 程序集',
'tests/signal-panel-store/StabilityTests.cs':'账号目录隔离，破损和嵌套数据，队列取消、超时、并行写入和退出',
'tests/launch/StorageSnapshots.cs':'客户快照、共享库、撤销失效、迁移冲突和失败恢复',
'tests/signal-prepared-storage.mjs':'兼容通道容量、迁移拒绝、内外目录隔离和清理',
'installer/Prepare-SignalBridge.ps1':'翻译核心输入、打包补丁、字库验证、离线测试及兼容回退',

'src/Core/Core.R2_Inject.cs':'连接、身份、模型读稿、CDP 注入边界、队列及限长编码；PatchBuffers 和发送保护',
'tests/launch/FinalHardening.cs':'文件写入、宿主回退、桥接资源上限与异常；LaunchSmoke',
'tests/launch/LaunchSmoke.csproj':'实际编译的宿主源文件、资源嵌入、测试入口',
'tests/e2e/sites-send-safety.cjs':'1–149 夹具，150–503 模型与表情，504–949 表单与地址，950–1410 安全框，1411–1902 启动锁、附件和原生发送；实跑日志另表',
'tests/key-recovery/KeyRecovery.csproj':'Windows 合成环境依赖宿主项目',
'tests/key-recovery/Program.cs':'损坏数据拒写、写入恢复、通道与目标归属、重复编号保护、回环代理租约',
'tests/signal-panel-store/PanelStoreTest.csproj':'交叉读取与桥接依赖；后台任务条件编译',
'tests/win/panel-records.mjs':'隔离目录验证迁移、损坏与删除边界，七种情形统一在末尾断言',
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
'tools/assets/update-notes.txt':'两个发布页共用的八条说明，未改动',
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
'src/Core/Core.R_Theme.cs':'下载事件、唯一改名、手动定位、切主题调度、焦点保护、窗口回收。重新核对分身启动和连接恢复调度',
'src/Modules/ThemeJs.cs':'设置页模块、策略判定、回读确认、过期取消与旧内核兼容',
'tests/stability-registry.cjs':'P0 定位与执行证据差异'}
partial={'frontend/patch/contentscript/wbx-translate.js.in':'1-382,1007-1145,1203-1260,2400-2881,2940-3135,3170-3235,3458-3628',
'tests/e2e/safe-composer.cjs':'1-94,263-294,312-344,526-839', 'tests/e2e/signal-translation-panels.cjs':'1-36,800-845','tests/stability.cjs':'207-309',
'tests/launch/Program.cs':'1-209,819-857,1511-1739,2083-2113',
'src/Modules/PatchStore.cs':'354-429','src/Core/Core.D2_Crm.cs':'171-239',
'tests/signal-import.ps1':'1-19','tests/signal-panel-store/BridgeDiffTests.cs':'1-91,436-489',
'src/Core/Core.G_Chrome.cs':'38-56,132-171,248-262','src/Core/Core.H_Ads.cs':'133-152','src/Core/Core.D_Nav.cs':'29-51','tests/unread-card/Program.cs':'200-228','tests/launch/BrowserProfiles.cs':'274-317','tests/e2e/signal-translation.mjs':'486-621'}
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
for f in out.glob(str(job)+'-regions.csv'):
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
['794-P2','P2','POF 长列表','反复扫描 700 或 5000 个直接子项','原先逐行访问实时集合并重复读取长度。20 次稳定扫描会重新取得 20 次集合','只读一次阈值，用相邻元素按文档顺序遍历。每次重查可见性与正文。避免另建逐条缓存和观察器，列表删改后立即读取新的顺序','52555504978 / 52556144368 / 52556363609',head,'tests/e2e/pof-membership.cjs'],
['794-W3','P2','Signal 桌面端安全框','收到译文后首次读取确认按钮与核对语言','本轮中间版本先刷新按钮，核对语言晚一帧，正式 794 并未引入此缺陷','在同一段同步代码里更新绿盾和按钮。用 MutationObserver 读取首次切换时的目标语言，再保留页面轮询、输入法和实际提交等独立断言','52550150930 / 52550767620 / 52551122116','e415d818','tests/e2e/signal-picker-focus.cjs'],
['794-W2','P0','网页安全框（WhatsApp 合成复现）','按回车开始翻译，按住翻译按钮，结果到达后在相同位置松手','同一个按钮的语义改变，旧版把松手认作确认。纯净 794 记录一条译文提交，非中文原稿','收件会话、设置代次、输入或译文变化使按压失效。按住期间不会升级为确认。译文和确认动作同一轮更新，重新点击正常提交。仅覆盖鼠标路径','52549059887 / 52549280642 / 52549536258','0ae9418d + a79d8b34','tests/e2e/safe-composer.cjs'],
['794-D3','P1','受管浏览器下载','完成后浏览器自动展示暂存条目，点击打开目录','唯一改名后原生记录仍指向临时文件，可能显示已移除。点击卡住未能在云端还原','新分身和已有分身下次受管启动仅关下载自动浮窗。连接中的内核复用既有设置页，依赖支持、策略和后台调度。主窗口保留手动列表、同名文件定位和失效项提示。普通方式启动不写此项，已写的分身偏好可延续','52548082049 / 52548515573 / 52549059887 / 52549536258','e03e9717','tests/launch/DownloadBubble.cs + Program.cs'],
['794-R4','待确认','50 页输入','独立对照 52545476666','50 页输入 P95 中位由 93.13 升至 111.73 毫秒','第三组 BA 候选为 164.6 毫秒，同一候选在另一个运行器呈不同方向。没有去掉该组。门禁按原预算报错','52545476666 / 52548082049','','tests/e2e/performance-pairs.cjs'],
['794-M6','P2','网页工具箱','打开 300 条术语后按 Esc、关闭或转到常用回复后填入','旧版列表内分别还挂着 1807、1807、17 个元素','关窗释放列表和焦点引用，阻止异步完成后重新建立已隐藏的列表。重新打开时仍显示 300 条。页面元素数不能换算成整机内存','52541404596 / 52544139989','b50d982d','tests/e2e/composer-lifetime.cjs'],
['794-M7','P1','网页安全框','在已有草稿时用工具箱追加常用回复','关闭工具箱的同一事件中仍未重新显示安全框，原草稿保住但填入被拦','插入前同步复核显示、接管及会话。必要时允许正常填入，其他弹窗仍阻止，保留原稿。没有触发发送','52541594884 / 52542130735（超时前证据） / 52544139989','5a489b0a','tests/e2e/composer-lifetime.cjs'],
['794-W1','P1','WhatsApp','打开收到的图片并在查看器切图','回复图标也出现在媒体工具栏，普通菜单保留安全框的分支误判。没有对话框角色时未检测到遮挡','识别查看器及带媒体、下载与缩放或翻页控件的遮挡层。查看时隐藏、回车导航，关闭保留草稿，随后主动提交一次。合成页面未观察到误发。真实站点 DOM 未采集','52543184862 / 52544139989 / 52544755573 / 52545073440','5a489b0a + fac248ba','tests/e2e/media-viewer.cjs'],
['794-R3','待确认','50 页负载','运行 52540492286 的第三组 BA','B 的第 2、4、5、6 次提交都超过 500 毫秒，本组 P95 为 624.8 毫秒','时间上集中，涉及 Messenger、Snapchat 和 POF。保留门禁失败与原始记录，页面端长任务计数覆盖整轮，不能确认为这几次提交同步发生。','52540492286 / 52544594136','','tests/e2e/performance-pairs.cjs'],
['794-D2','P1','POF 两个域名','后台定时器触发，文件已选或已有预览，文字为空','旧回调未重新调度，触发刷新，有丢失待发附件的风险','保留文件和发送区域内的预览。清空后正常刷新，忽略历史预览。以真实构建包在合成页面验证，未证明线上站点所有附件样式','52539963686 / 52540157899','3fd608ef','tests/e2e/sites-send-safety.cjs'],
['794-D1','P0','Windows 本地存储','已有内容不同的主文件和备份，主文件只读或允许读但拒绝删除，保存新版本','报错后主文件不变，独立旧备份却被覆盖，只读属性还妨碍重试。预期两份均不动','替换被拒绝时不进入先复制备份的回退，仅在不支持替换时兼容。以独立备份丢失按 P0 处理，未证明现场有资料损失','52539182104 / 52539444370','52ea40c2','tests/securefile/Interrupted.cs'],
['794-M5','P2','宿主','分段接收后编码 1 MiB 和 2 MiB 加 27 字节响应','末次读取到释放间重复分配 1048600 和 2097208 字节','只编码流的有效范围，保留大小限制和转移缓冲区清理。同一窗口分配均为 0，整次请求仍需接收数据和输出字符串','52537300427 / 52537861516','56e8b446','tests/launch/PatchBuffers.cs'],
['794-H1','P2','历史回归','复查 R04、R06','原定位各能命中多处','定位到各自唯一断言并要求恰好命中一次','52537300427','56e8b446','tests/stability-registry.cjs'],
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
['794-R1','P2','WhatsApp 测试驱动','在译文刚返回时点击多行确认','三次 799 行超时。独立第 120 轮首次点击的旧中心为 1164,787，最终为 1104,761。安全框未收到按压，译文保留，提交为零','确认按钮与多行高度绘制后再点击。无自动补点，仍要求真实点击、故意拒绝、保稿、主动重试、最终恰好一条。不推定以往每次超时同因','52455557386 / 52456128572 / 52545464839 / 52548082049','43a581a7','tests/e2e/safe-composer.cjs'],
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
'7. 794-M5。宿主接收分段响应后，编码前不再复制完整内容。Windows 独立测量在 1,048,576 与 2,097,179 字节两档均消除了一份完整分配。只统计同步末读到释放之间的分配，未包含编码后的字符串与扩容。零长度首调用两版均 1,328 字节，七字节用例由 32 降为 0。','',
'缺陷与证据汇总在 issues.csv。首轮独立负载 52455563228 的发送 P95 从 256.8 到 317.9 毫秒，长任务中位从 11.5 到 25.5，超出原始门槛。多行确认等待提交出现三次超时。定向诊断捕获一次旧坐标未命中按钮，详见 794-R1。早期另有输入均值解析错误、诊断任务缺少构建依赖及单测沿用旧定位文本的问题，均保留原失败运行。','',
'### 分离输入、滚动与字库成本','',
'POF 的一次扫描原来会反复重读直接子项数量。52556363609 在同一浏览器内交替比较原路径、列表缓存和相邻元素遍历，5,000 行各 100 扫描的后两种方案约为 10 毫秒。相邻元素方案无跨扫描列表和新增观察器。该次对照为集合读取装过计数器，不能直接代替普通页面成绩。最后一轮先核对集合访问次数，再移除计数器计时。该对照通过真实浏览器执行打包得到的行收集逻辑，固定两行可见，正文和可见性由夹具提供。测试应与整站加载、手势、消息核对及回收指标分开解释。','',
'中间版本 29cc596 的独立 50 页输入 P95 中位从 96.99 上升到 124.62 毫秒，四轮共 200 次输入里超过 100 毫秒的由 10 增至 21 次，其中 11 次最长分段为全选。在 a4c6bd2 的构建对照中，30 页输入 P95 从 82.28 到 112.02 毫秒，长任务从 12.5 到 23.5。四轮 120 次输入中超过 100 毫秒的由 1 增至 13 次，其中 8 次最长分段是全选。全选包含 Playwright 发送快捷键的成本。另一台 30 页独立负载由 0 增至 1 次超过 100 毫秒。没有证据把这两组慢速归为同一根因。性能门禁两次均正确阻断，各次失败有独立记录。','',
'52555504978 和 52556144368 在各自新运行器抽样第 1、8、15、22、29、36、43、50 页，间隔 1500 微秒。POF 行扫描在首次诊断输入阶段占 26 个自身样点，翻译至提交阶段 58 个。实验版相同位置的扫描未进入自身样点前 22 项。不同机器不能按差值宣称提速。12 个全新离线页面另测 116976 字节的表情字体，解码 0.2 至 0.4 毫秒，旧内核转换 2.1 至 3.3 毫秒，构造字体 5.1 至 6.8 毫秒。原生解码能力与回退均保留。','',
'52556144368 首份列表夹具缺少外围依赖，已重新限定为实际构建中的 POF 行收集函数。真实 DOM 配合可控可见集合用于检验顺序与同步失效，通用解析和视口回调由其他 E2E 独立验证。52556624374 以独立 Windows 临时目录验证同名文件、移动文件、打开目录参数与主窗可操作，不实际启动资源管理器。','',
'### 下载和发送确认','',
'新测试观察辅助功能属性的首次变化，按下翻译与松手确认分开验证。中间版本的按钮已显示确认发送，绿盾仍显示安全输入。修正后 Signal 桌面选择器组、布局渲染组和安全框组分别有 6、21、49 条成功输出。早期失败会导致打包按依赖关系跳过，完整入口仍按最终提交重新执行。','',
'汇总中含一项测试驱动修正和一项本轮中间版本的显示回归。794-R1 的多行发送和拒绝后重试专项在 52549280642 的 repeat 入口验证 280 次。52549536258 的完整安全框输出 49 条成功记录。794-W3 为同一修复引入的按钮和提示不同步，52550767620 分拆十个入口定位在 Signal 的目标语言断言。复查采用 52551122116 同一套用例，先检验修改前的失败位置，再验证修改后的打包结果。','',
'794-D3。Chrome 按暂存编号记录下载，指挥舱改名后由自己的列表负责定位。启动时只改变受管分身中 download_bubble.partial_view_enabled。已运行的其他受管内核只复用原有外观设置页，不新建额外页面。已有历史不会删除。安全浏览、下载前询问和同名保护保持独立。原生配置依据见 [Chromium 下载浮窗设置](https://chromium.googlesource.com/chromium/src/+/HEAD/chrome/browser/download/bubble/download_bubble_prefs.cc)。云端 Windows 已验证开关读回、文件内容和下载后点击。最初小文件对照两边顶层窗口都是一个，窗口数本身不足以证明浮窗消失。52549536258 增加回环分段下载和可见控件计数。默认组显示两个匹配临时文件或合成文件名的控件，两组关闭浮窗后均为零。三组文件内容和下载后页面按钮点击均正常，未复现真实用户的卡死。','',
'794-W2。独立复现 52549280642 的 compare 任务从正式提交提取前端和构建工具，结果为一条未经另行确认的合成译文。第一版保护在用户刚收到译文就重新点击时还会误拦，workspace 在 286 行超时。现已在更新稿件的同一轮更新按钮标签。没有访问真实网站。首次云端诊断因脚本缩进错误未启动，另有一次先缩减诊断脚本再查全量定位造成失败，均非产品通过记录。','',
'### 收到的媒体和工具箱','',
'794-M6 和 M7 的网页工具箱复核先通过“更多”固定术语入口。初始用例未固定按钮，止于点击超时。按 Esc、点击关闭或从常用回复填入草稿，原来列表分别还剩 1807、1807 和 17 个元素，清理后三次均为 0。重开仍有完整的 300 条合成术语。对照检查随后发现原版和只做列表清理时都会拒绝从已关闭的工具箱追加回复，已有 15 个字符的草稿仍在。关闭工具后即时复查安全框，保留旧稿、换行和新增回复，另一个弹窗仍在时必须拒绝。网页桥是独立实现，没有据此推断它也得到相同改进。','',
'794-W1 只采用合成画布和视频元素。普通对话框、后层聊天设为隐藏、带查看器标记、无对话框角色的覆盖层均能复现。通过配文或编辑框发消息走原有核验。无证据表明实际用户因此误发。','',
'运行 52540492286 第三组按 BA 串行，50 页的 B 为 624.8 毫秒，A 为 247.9 毫秒，超过 500 毫秒的条数为 4 和 0。运行 52544594136 反查出 B 第 2、4、5、6 次提交为 624.8、523.2、723.1 和 636.7 毫秒。第 5 次是 POF 第 34 页回车，长任务全程 3 个，切入该页 2.6 毫秒，最长帧间隔 116.7 毫秒。第 4 次所在的 Snapchat 渲染器全程没有长任务。两条 Messenger 分属第 25 和 37 页。相邻第 7 次切换用了 65.63 毫秒。第 8 次起每一条均低于 300 毫秒。不能用单个站点、单次切换、CPU 负载或浏览器长期泄漏解释这整个波峰。','',
'该次的正式构建性能门禁通过，独立负载按单组 P95 和重复停顿两项失败，未改阈值。Windows 附加覆盖运行在获取外部资源时超时，该提交的常规打包单独列结果。52542130735 的附加诊断在输出两侧数值后整体超时，未当作通过。', '',
'### 历史慢样本与限制','',
'先前候选 a8406e3 的独立诊断 52458015410 中，Badoo 第 35 页点击为 604.9 毫秒，两次检查在第 31.59 和 212.72 毫秒被模拟宿主接收，读回分别在 161.39 和 319.9 毫秒。写入核验在 386.04 毫秒，发送核验在 592.8 毫秒，读回在 601.19 毫秒。与历史样本平台、时序不同。单独的 DeepL 重试等待不在本次最终点击路径上。','',
'历史运行 52445905979 的源码与正式版 Git 差异为空。635.3 毫秒发生于第 13 页 Messenger 合成 Lexical 编辑器，按步长 3 和偏移 21 还原为第 48 次提交，入口是点击。原始样本无该次分段，无法确认是排队、编辑器、回收还是调度。30 页和 50 页模拟只涉及十二条站点路由，不等于所有站点。驱动长测每轮分别回读两次完整记录，不能将其额外耗时计为产品开销。',
'',
'现场卡死后用户手动重启，无现场数据证明因果。真实服务送达、真实窗口环境、Windows 多开回收、客户资料断电故障与全部兼容回退仍需核查。所有采样均来自云端合成页面。诊断的空载及回收数据单独使用。不得将检查成功推断为系统内存已降低或零误发。',
'',
'### 下版说明建议','','下载　受管 Chrome 分身下载完成后不再自动弹出临时文件提示，点顶栏下载按钮仍能查看文件。','','翻译确认　按住翻译按钮时收到译文，松手不会直接发出，可以先核对再发送。','','WhatsApp　查看收到的照片或视频时，聊天输入框会暂时隐藏。关闭查看器后，可以接着写刚才的草稿。','','常用回复　从工具箱填入回复时会保留原有草稿，关闭工具箱后会释放列表占用的资源。','','POF　后台页面有已选文件或待发送的附件预览时，会等你处理后再自动刷新。','','资料保护　文件被占用或设为只读时，保存失败会保留之前的备份，解除限制后可以重新保存。','',
'多窗口聊天　关闭会话后及时释放旧输入框占用的资源，减少输入提示的重复刷新。','',
'断线恢复　重新连接后不再重复处理尚未取走的过期保存或已取消的翻译。','',
'### 运行记录','','| 运行 | 结果 | 提交 |','|---|---|---|',md([[f'[{n}]({u})',status,sha] for n,sha,_,status,u in results])])
def supplement():
    # Preserve exact-line and enclosing-range evidence separately. A hit on
    # an exception-only line is not required for an assertion to have passed.
    exact={}
    around={}
    for f in out.glob('*-native-regions.csv'):
        for key,lev,path,anchor,entry,point,hits in list(csv.reader(f.open(encoding='utf-8-sig')))[1:]:
            if int(hits):
                dest=exact if point==anchor else around
                dest.setdefault(key,set()).add(entry+'@'+point)
    for f in out.glob('*-windows-js.csv'):
        for key,entry,hits in list(csv.reader(f.open(encoding='utf-8-sig')))[1:]:
            if int(hits)>0:regions.setdefault(key,[]).append(entry)
    links={}
    for line in tasks:
        if line[0] in dispatch_runs:links[(line[1],line[4])]=line[5]
    def buildstep(path):
        if path.endswith('signal-translation-panels.cjs'):return 'Stage files'
        if path.startswith('tests/securefile/'):return 'Test local data encryption'
        if path.startswith('tests/key-recovery/'):return 'Test unreadable key storage and recovery'
        if path.startswith('tests/launch/'):
            return 'Test foreground handoff and menu dismissal' if path.endswith('GoogleMini.cs') else 'Test interrupted backups and native homepage startup'
        if path.endswith(('/BridgeDiffTests.cs','/panel-records.mjs','/signal-translation.mjs')):return 'Stage files'
        if path.startswith('tests/signal-panel-store/'):return 'Test C# Signal panel store'
        if path.startswith('tests/unread-card/'):return 'Test unread notifications and countdown'
        return ''
    final=[]
    for row in mapping:
        key,lev,_,file=row[:4]
        step=buildstep(file)
        row[7]=' '.join(sorted(set(regions.get(key,[]))))
        final.append(row+[step,links.get(('build',step),'') if step else '',
            ' '.join(sorted(exact.get(key,[]))),' '.join(sorted(around.get(key,[])))])
    titles=['编号','等级','核对项','文件','定位行','出现次数','直接或间接入口线索','独立 V8 区间命中入口','候选运行日志','Windows 入口线索','步骤结果','原生同一行命中','原生附近行命中（±3）']
    table('historical.csv',titles,final)
    table('p0.csv',titles,[r for r in final if r[1]=='P0'])
    table('since779.csv',titles,[r for r in final if r[0].startswith('779-')])
    table('locator-review.csv',titles,[r for r in final if r[5]!=1 or not any([r[7],r[11]])])
    # Do not infer results for one route from a substring in a different route.
    lines=set()
    for raw in observed:
        if 'PASS ' in raw:lines.add('PASS '+raw.split('PASS ',1)[1].strip())
    file=Path('tests/e2e/sites-send-safety.cjs').read_text()
    routes=re.findall("'([^']+)'",file.partition('const chatRoutes=[')[2].partition('];')[0])
    assert len(routes)==12
    markers=['Chinese send guard','standalone lock, search and button-only popup',
        'safe input, IME, replacement, manual edits, emoji, click and Enter',
        'image only, stale caption and retained main draft','media and edit isolation, changed image emoji',
        'inline photo button, blocked stale body and restored composer','nested composer with a sibling reply',
        'native recipient change, missing ID and display-only navigation','URL-only draft isolation',
        'Enter-only Japanese, Cantonese and Chinese without replay']
    routeset=['web.whatsapp.com/',*routes,'www.facebook.com/','www.instagram.com/','instagram.com/',
        'web.snapchat.com/?enter','www.snapchat.com/web?enter','web.telegram.org/a/','web.telegram.org/k/']
    table('routes.csv',['合成路由','多页序号（从零开始）','中文保护','启动锁、搜索和无输入确认','安全框、IME、表情和确认','单图、残稿','编辑、媒体隔离','行内图片','引用','收件人切换','地址草稿','回车语言与重放'],
        [[site,routes.index(site) if site in routes else '']+['通过' if 'PASS '+name+' '+site in lines else '本入口无逐条记录' for name in markers] for site in routeset])
    checks=[
        ('POF','长列表动态可见性、正文变化和换序',int('PASS POF dynamic visibility, text and direct-child changes' in lines)),
        ('Signal 桌面','选择器焦点、首次确认语言和多行框',int('PASS Signal modal picker focus, translation, reviewed send and narrow multiline editor' in lines)),
        ('WhatsApp','翻译按下和确认松开必须独立',int('PASS releasing Translate after a response requires separate confirmation' in lines)),
        ('Windows 下载','自动浮窗偏好',int('PASS managed downloads suppress only the automatic bubble' in lines)),
        ('Windows 下载','列表与定位',int('PASS nonmodal download list, progress, same name, scope, lock, resume, cancel and retention' in lines)),
        ('WhatsApp','收到的媒体查看器',int('PASS WhatsApp received media viewer, keyboard navigation, draft restore and send' in lines)),
        ('WhatsApp','Lexical',sum(x.startswith('PASS WhatsApp Lexical ') for x in lines)),
        ('WhatsApp','附件菜单',int('PASS WhatsApp scoped attachment menu, stale chat and file handoff' in lines)),
        ('POF','后台刷新及停放草稿',int('PASS POF background refresh with current, parked, native and empty drafts' in lines)),
        ('Signal 网页桥','一次查看及失败后恢复',int('PASS Signal failed draft and next text, quote or attachment isolated, view-once retained' in lines)),
        ('Signal 网页桥','转发、配文及文件',int('PASS Signal Web normal send and forward preserve files and protect captions' in lines)),
        ('宿主','分段读取及缓冲区',int('PASS response buffer ownership and exact byte range' in lines))]
    table('entry-evidence.csv',['入口','项目','完整成功标志匹配数，0 表示无记录'],checks)
    scopes=[]
    for row in ledger:
        _,f,oid,b,size,cat,status,spans,remark=row
        if not str(size).isdigit():continue
        count=int(size)
        missing=[]
        start=1
        for part in spans.split(',') if spans else []:
            a,c=[int(x) for x in part.split('-')]
            if start<a:missing.append([start,a-1])
            start=max(start,c+1)
        if start<=count:missing.append([start,count])
        for start,end in missing:scopes.append([f,oid,start,end,end-start+1,cat])
    changes=[]
    basepaths={row[1]:row for row in ledger}
    for line in (out/(str(job)+'-status.tsv')).read_text().splitlines():
        parts=line.split('\t')
        path=parts[-1]
        prev=basepaths.get(parts[1])
        source=Path(path)
        current=subprocess.check_output(['git','rev-parse','HEAD:'+path],text=True).strip() if source.is_file() else ''
        category='走读记录见基线' if prev and prev[6]=='已读' else '部分' if prev and prev[6]=='部分' else '不在基线或尚未完整复读'
        changes.append([parts[0],parts[1],path,prev[2] if prev else '',current,category,head])
    table('changed-files.csv',['变化','原路径','目标','旧对象','新对象','基线证据类型','候选'],changes)
    table('unread.csv',['路径','对象','起始行','结束行','长度','类型'],scopes)
    # Join the independent trace and the ordinary samples only at group level.
    table('route-times.csv',['运行','轮次','次序','组别','页数','路由','入口','样本数','均值','中位','P95','P99','最大','超300','比例300','超500','比例500','超1000','比例1000'],
        [list(key)+stats([r[9] for r in detail if (*r[:5],*r[7:9])==key])
         for key in sorted({(*r[:5],*r[7:9]) for r in detail})])
    split=[]
    for run in sorted(set(r[0] for r in detail)):
        for pages in [30,50]:
            for role in 'AB':
                for pos in ('第一','第二'):
                    case=[r for r in detail if r[0]==run and r[4]==pages and r[3]==role and r[2].index(role)==int(pos=='第二')]
                    if not case:continue
                    split.append([run,pages,role,pos,len(case),*[round(median([r[i] for r in case]),3) for i in (9,11,12,13,14,15,16)]])
    table('order.csv',['运行','页数','组别','顺位','样本数','提交中位','输入中位','就绪中位','点击中位','全选中位','输入写入中位','回读中位'],split)
    hits=[]
    for role in ['A','B']:
        for bg in [True,False]:
            subset=[r for r in timings if r[1]==role+'-trace.jsonl' and r[2]==50 and r[9]==bg]
            if not subset:continue
            slow=max(subset,key=lambda r:r[6])
            hits.append([role,'滚动' if bg else '静止',len(subset),*[fmt(median([r[j] for r in subset])) for j in [6,11,12]],slow[6],slow[3],slow[4],slow[11],slow[12],slow[14]])
    notes.extend(['','### 50 页诊断中的读稿与排队','',
        '| 分组 | 后台 | 样本数 | 提交中位 | 同步读稿中位 | 读稿往返中位 | 最慢 | 页号 | 路由 | 该次读稿 | 该次往返 | 重叠长任务 |',
        '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',md(hits),'',
        '同一合成页面的核验请求反复跨进程往返。同步读稿时间包含页面执行，往返还包括调度和自动化等待。独立实验可说明滚动条件对耗时的影响，不能还原 635.3 毫秒样本。按 AB 或 BA 中的先后次序分别统计见 order.csv。单路由与手势的样本可能只有一条，不能用该组 P99 推断分布。',''])
    for n in sorted(set(r[0] for r in detail)):
        notes.extend(['### 本次对照 '+str(n),'','四轮合并描述单条延迟，不能替代逐轮门禁。','',
            '| 页数 | 组别 | 动作 | 数量 | 均值 | 中位数 | P95 | P99 | 最大值 | 超 300 | 超 500 | 超 1000 |',
            '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'])
        for count in [30,50]:
            for role in ['A','B']:
                for k,index in [('提交',9),('输入',11)]:
                    vals=[r[index] for r in detail if r[0]==n and r[4]==count and r[3]==role]
                    if not vals:continue
                    s=stats(vals)
                    notes.append(md([[count,role,k,*map(fmt,s[:6]),*(str(s[j])+'（'+fmt(100*s[j+1])+'%）' for j in [6,8,10])]]))
        notes.append('')
    notes.extend(['### 分段诊断','',
        '计时从最后一次受信点击或按键到合成终端记录提交。输入计时包含自动化点击、选择、写入和读回。下表只用于分析原因，独立于正式门禁。同一轮诊断中，50 页按滚动、静止、静止、滚动的顺序，分别创建新浏览器。模拟宿主的读稿往返包含等待、传输和同步执行，不能把差额都归给产品。滚动脚本最多运行 900 帧。','',
        '| 组别 | 页数 | 轮 | 滚动 | P50 | P95 | 最慢 | 路由号 | 页号 | 该条同步读稿合计 | 该条读稿往返合计 |',
        '|---|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|'])
    for leaf,count,roundno in sorted(set((r[1],r[2],r[8]) for r in timings)):
        group=[r for r in timings if (r[1],r[2],r[8])==(leaf,count,roundno)]
        maximum=max(group,key=lambda x:x[6])
        vals=[r[6] for r in group]
        notes.append(md([[leaf,count,roundno,'是' if maximum[9] else '否',fmt(median(vals)),fmt(pick(vals,.95)),maximum[6],maximum[4],maximum[3],maximum[11],maximum[12]]]))
    notes.extend(['','### 证据范围','',
        '登记表的 779 系列见 since779.csv。P0 的独立 V8 区间、原生定位行和附近行分别列在 p0.csv。命中附近代码不能替代条件验证。缺失或不唯一的定位列入 locator-review.csv。兼容桥部分用 VM 运行实际构建片段，未覆盖真实服务。routes.csv 只在对应路由完整输出成功标志时标为通过。','',
        f'基准文件 {len(ledger)} 项，完整读过 {sum(r[6]=="已读" for r in ledger)} 项，部分 {sum(r[6]=="部分" for r in ledger)} 项。未读文本区间见 unread.csv，二进制文件仍列在 coverage.csv。自动分析、逐条命中或文件哈希均不计入已读数。','',
        '未覆盖的风险点包括全部自维护代码逐段审查、逐个历史断言和补丁的人工复读、真实账号与网络、完整 Windows 宿主多开、用户现场卡死、所有无障碍和兼容回退场景。没有依据给出可合并结论。',''])
    if len(ledger)!=832 or len(mapping)!=336:errors.append([job,'登记数量异常',len(mapping)])
    notes[4:4]=['','### 结论摘要','',
        '本轮有 22 项处理记录，其中 P0 两项、P1 十二项、P2 七项、P3 一项。包含测试驱动、性能门禁、维护项和一项中间版本引入的回归。另有三项需继续追查的性能风险。其一为在翻译回执跨越按压期间缺少独立发送确认，复现的是译文误提交。其二涉及备份。主文件被占用或只读时保存失败，备份可能被覆盖。影响的是原有独立备份，主文件在这两种复现中未改变。不得把模拟结果外推为真实零误发、零误拦或零卡顿。另有 WhatsApp 查看器、常用回复填入和工具箱回收三项问题。一项 POF 后台刷新问题、四项生命周期或过期请求问题、一项响应复制、两项重复操作、四项门禁问题与一项历史定位修正见 issues.csv。首轮多行等待超时和独立负载退化仍保留。','',
        '最慢提交要分开看历史样本、正式配对和附加诊断。前两者没有同步读稿分段。结论以本次两台运行器各自 A/B 为准。详表及降幅在下方，不能从局部回收改善推算整机内存下降。','',
        *[f'运行 {n}，{p} 页，{key} 的四组中位数为 {fmt(a)} → {fmt(b)}，变化 {fmt(b-a)}（{fmt(100*(b-a)/a)}%）。'
          for n in sorted(set(r[0] for r in pairrows)) for p in (30,50) for key in ('sendP95Ms','fillP95Ms','privateMiB')
          for v in [[[r[5+metrics.index(key)] for r in pairrows if r[0]==n and r[4]==p and r[3]==role] for role in ['A','B']]]
          if all(len(t)==4 and all(isinstance(x,(int,float)) for x in t) for t in v)
          for a,b in [tuple(map(median,v))] if a], '']
supplement()

for measured in out.glob(str(job)+'-pof-duration.json'):
        payload=json.loads(measured.read_text())
        rows=[]
        for size,(new,old) in payload['groups']:
            assert len(new)==len(old)==10 and size in (700,5000)
            assert all(isinstance(t,(float,int)) and t>=0 for t in new+old)
            rows.extend([size,i+1,old[i],new[i]] for i in range(10))
            print('::notice::POF100',size,median(old),median(new))
            notes.append(f"POF，{size} 行，100 次扫描的十轮中位数为 {fmt(median(old))} → {fmt(median(new))} 毫秒。稳定列表 20 次扫描，候选读取实时集合 {payload['extra']} 次，读取子项数量 {payload['countReads']} 次。")
        if rows:table('pof.csv',['行数','轮次','794 百次毫秒','候选百次毫秒'],rows)

if errors:
    notes.extend(['','### 未通过或缺失的证据','',md(errors)])
notes.extend(['','### 复现与解释','',
'独立补丁以 6565eace 为起点，使用归档中的 candidate.patch 在隔离的干净 Git 索引重放。检查中已对比回放树与候选树。正式发布说明与版本号未改动。报告所属运行在归档时尚未结束，应另查该运行最终状态。','',
'794-D1 复现自 Windows 普通文件。只读和共享锁在重试结束后仍拒绝替换，旧路径先写备份再尝试覆盖主文件，使备份失去独立内容。修复后原生不支持替换的文件系统仍保留兼容路径，其断电及网络卷行为未现场验证。空间不足通过写入回调抛出错误模拟，未填满磁盘。等待写入、UI 锁冲突和异常退出仍可能产生可感知延迟。','',
'794-D2 触发实际五分钟回调而非等待五分钟。文件仍在上传控件或预览留在编辑范围时不刷新。只有站点内部状态、没有可见标记的附件无法核实。','',
'当前报告同时保留独立性能对照、大量历史回放和测试失败记录。各次作业的并发排队时间没有计入模拟发送。云端产物中的源代码补丁供复核，包含仅为本轮设置的分支检查入口。下一次合并决策前须单独核对并移除本轮诊断调度入口、复查正式路径及发布说明。','',
'首轮 52455557386 的工作台多行失败和 52455563228 的第二台性能退化均保留。后续 52458038183 与 52458045371 的四组结果完整保留在 earlier 文件中。原始纯净诊断 52454201496 的计时字段不同，保存在原 JSONL，不混入本轮 slow.csv。','',
'已将 749-C2 和 761-S3 从浏览器端构造页面的回调移到 Node 端的实际断言，769-S2 从仅失败时执行的抛错行移到保护嵌套目录的条件。R09 和 R10 另以 Windows 解包后浏览器路径采集，命中记录见 p0.csv。','',
'缺失定位的历史清理项是 746-9、746-38、746-65、755-Q2、755-Q3、761-C1、761-W3。删除证明需核对旧名称与依赖，不把其他断言当成这些删除的证据。'])
save('审查报告.md','\n'.join(notes))
