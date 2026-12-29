import csv
import os
import re
from pathlib import Path

folder = Path('handoff')
base, head, run = (folder/'resume.txt').read_text().splitlines()[:3]
assert [base, head, run] == [os.environ['BASE'], os.environ.get('ARCHIVED_SHA', os.environ['GITHUB_SHA']), os.environ.get('ARCHIVED_RUN', os.environ['GITHUB_RUN_ID'])]
with (folder/'performance.tsv').open() as source:
    data = list(csv.reader(source, delimiter='\t'))[1:]
for size in ('30','50'):
    for order in ('ab','ba'):
        values = {metric:before+'>'+after for stage,count,metric,before,after,_ in data if stage==order and count==size}
        for prefix in ('fill','send'):
            fields = ['mean','median','p95','max','over500']
            print('::notice title=Raw::',size,order,prefix,*[key+'='+values[prefix+'.'+key] for key in fields],*[k+'='+values[k] for k in (('readyMs','actionsMs','longTasks','processes','cpuMs','rssMiB','heapMiB','retainedMiB') if prefix=='fill' else ('layouts','taskMs'))])
with (folder/'history-execution.tsv').open() as source:
    header,*rows = csv.reader(source, delimiter='\t')
    column = header.index('V8测试区间与套件')
    high = [row for row in rows if row[1]=='P0']
    assert len(rows)==259 and len(high)==43 and all(len(r)==len(header) for r in rows)
    tracked = {row[0] for row in rows if re.search(r'max=[1-9][0-9]* job=success',row[column])}
    missing = [row[0] for row in high if row[0] not in tracked]
    print('::notice title=Historical::',len(rows),'P0',len(high),'without unique coverage',*missing)
    marks = '同次构建日志中观察到的后续成功标记'
    observed = [row[0] for row in high if marks in header and row[header.index(marks)]]
    print('::notice title=Evidence::','V8',len(tracked),'other markers',*observed,'outside both',*sorted(set(missing)-set(observed)))
