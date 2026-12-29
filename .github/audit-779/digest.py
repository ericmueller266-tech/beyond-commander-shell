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
    rows = list(csv.reader(source, delimiter='\t'))[1:]
    high = [row for row in rows if row[1]=='P0']
    missing = [row[0] for row in high if not re.search(r'max=[1-9][0-9]* job=success',row[-3])]
    print('::notice title=Historical::',len(rows),'P0',len(high),'without unique coverage',*missing)
