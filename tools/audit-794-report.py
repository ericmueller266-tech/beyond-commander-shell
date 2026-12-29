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
fixed=[52453966986,52454201496,52454405485,52454575890,52454771495,52455117054,52455557386,52455560498,52455563228,52455566185,52455528214,52455814453,52456010022,52456128572,52456277445]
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
winrows=[]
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
        if n in fixed and n>52455117054:continue
        if name not in ['windows-794','source-794','load-794','history-794','replay-proof','recovery-794'] and not name.startswith(('replay-','profile-')):continue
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
                        if r['kind']=='sample':
                            lifecycle.append([n,leaf,r['cycle'],r['phase'],r['n'],len(r['rows']),*r['sum'],r['avail'],r['driver']['rss']/1048576])
                        elif r['kind']=='win':
                            winrows.append([n,leaf,r['cycle'],r['phase'],r['n'],len(r['rows']),*r['sum'],r['commit'],r['avail']])
                        elif r['kind']=='timing':
                            phases=[[p[0],p[2] if p[0]=='verifyDraft' else '',round(p[3]-r['start'],2)] for p in r['phases']]
                            timings.append([n,leaf,r['count'],r['i']+1,r['route'],r['click'],round(r['send'],2),json.dumps(phases)])
                elif leaf in ['candidate.patch','commits.txt','changes.txt','tree.tsv','regression.tsv','history.json','history50.json','runner.txt'] or re.fullmatch(r'[0-9a-f]{40}\.tsv|[1-3]\.txt',leaf):
                    (out/(str(n)+'-'+leaf)).write_bytes(z.read(file))
        except Exception as ex:
            errors.append([n,name,type(ex).__name__])
            print('::warning::Incomplete evidence',n,name,type(ex).__name__)

ids=['运行','轮次','次序','角色','页数']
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
print('::notice::total',len(pairrows),len(detail),len(lifecycle),'errors',errors[:6])
for n in set(r[0] for r in lifecycle):
    print('::notice::closed',n,[(r[1],r[2],r[3],r[6:10]) for r in lifecycle if r[0]==n and r[3] in ['empty','idle','closed300000']])
basefiles=next(out.glob('*-tree.tsv'))
walked={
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
'src/Core/Core.R2_Inject.cs':'1-96,385-511,884-954','tests/e2e/composer-render.cjs':'1-111',
'tests/e2e/sites-send-safety.cjs':'1-139','tests/fixtures/regressions.tsv':'1-11,246-310'}
ledger=[]
for line in basefiles.read_text().splitlines()[1:]:
    sha,size,lines,f,_=line.split('\t')
    cat='非文本或编码待核对' if lines=='None' else '历史结果' if f.startswith('eval/results/') else '文本'
    status='已读' if f in walked else '部分' if f in partial else '待核'
    ledger.append([base,f,sha,size,lines,cat,status,('1-'+lines if f in walked else partial.get(f,'')),walked.get(f,'')])
table('coverage.csv',['版本','文件','对象','字节','行数','类型','状态','已读区间','核对范围'],ledger)
print('::notice::coverage',Counter(row[6] for row in ledger))
joined='\n'.join(observed)
mapping=[]
for row in list(csv.reader(open('tests/fixtures/regressions.tsv'),delimiter='\t',quoting=csv.QUOTE_NONE))[1:]:
    key,level,title,path,anchor=row
    content=Path(path).read_text()
    count=content.count(anchor) if anchor!='-' else 0
    line=content[:content.find(anchor)].count('\n')+1 if count else ''
    mapping.append([key,level,title,path,line,count,'日志文本命中' if count and anchor in joined else '未见同名输出，需复核断言'])
table('historical.csv',['编号','等级','核对项','文件','定位行','出现次数','候选运行日志'],mapping)
matrix=[]
for site in json.loads(Path('frontend/adapters/registry.json').read_text()):
    key=site['id']
    code=Path('frontend/adapters/'+key+'.js').read_text()
    entry=re.search(r'enterOnly:\s*(true|false)',code)
    matrix.append([key,','.join(site['matches']),site.get('callerPath',''),entry[1] if entry else '需核对动态规则',
        '不适用' if site.get('desktop') or site.get('legacy')==False else '兼容入口待逐项核对','按任务见 steps.csv，未逐动作签收'])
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
'### 历史慢样本与限制','',
'历史运行 52445905979 的源码与正式版 Git 差异为空。635.3 毫秒发生于第 13 页 Messenger 合成 Lexical 编辑器，按步长 3 和偏移 21 还原为第 48 次提交，入口是点击。原始样本无该次分段，无法确认是排队、编辑器、回收还是调度。30 页和 50 页模拟只涉及十二条站点路由，不等于所有站点。驱动长测每轮分别回读两次完整记录，不能将其额外耗时计为产品开销。',
'',
'现场卡死后用户手动重启，无现场数据证明因果。真实服务送达、真实窗口环境、Windows 多开回收、客户资料断电故障与全部兼容回退仍需核查。所有采样均来自云端合成页面。诊断的空载及回收数据单独使用。不得将检查成功推断为系统内存已降低或零误发。',
'',
'### 下版说明建议','',
'多窗口聊天　关闭会话后及时释放旧输入框占用的资源，减少输入提示的重复刷新。','',
'### 运行记录','','| 运行 | 结果 | 提交 |','|---|---|---|',md([[f'[{n}]({u})',status,sha] for n,sha,_,status,u in results])])
save('审查报告.md','\n'.join(notes))
