"""Keep historical data, vendor code and binary assets separate from manual source review."""
import base64
import csv
import hashlib
import io
import json
from collections import Counter
from pathlib import Path
import re
import subprocess
import sys
import traceback
from xml.etree import ElementTree

def report(error, value, tb):
    print('::error::resource', globals().get('name'), error.__name__, 'line', traceback.extract_tb(tb)[-1].lineno)
    sys.__excepthook__(error,value,tb)

sys.excepthook = report

root = Path('evidence')
vendors = ('frontend/ui/fflate.js', 'frontend/ui/fast-average-color.js')
generators = {'BridgeIdioms.json': 'tests/bridge-diff/generate-idioms.mjs',
              'BridgeReactions.cs': 'Unicode + bridge', 'JsLowerMap.cs': 'JS lower map'}
with (root/'779.tsv').open(encoding='utf8') as f:
    inventory = {r[0]: r for r in list(csv.reader(f, delimiter='\t'))[1:]}
with (root/'candidate.tsv').open(encoding='utf8') as f:
    candidate = {r[0]: r for r in list(csv.reader(f, delimiter='\t'))[1:]}
sources = {p: Path(p).read_text(encoding='utf-8-sig') for p, r in candidate.items()
           if r[3] and not p.startswith(('eval/results/', 'docs/audit', '.github/audit-779/')) and p not in vendors}
counts, items = Counter(), []
csv.field_size_limit(16 * 1024 * 1024)
for name, row in inventory.items():
    file = Path(name)
    ext = file.suffix.lower()
    if name == 'eval/testset/items.jsonl':
        kind = 'testset'
    elif name.startswith('eval/results/'):
        kind = 'history'
    elif name.startswith('docs/audit') and ext == '.csv':
        kind = 'tables'
    elif name in vendors:
        kind = 'vendor'
    elif file.name in generators:
        kind = 'generated'
    elif not row[3] or ext == '.svg':
        kind = 'asset'
    else:
        continue
    if row[1] != candidate[name][1]:
        assert name == 'src/SignalBridge/BridgeIdioms.json'
        previous = subprocess.check_output(['git','cat-file','blob',row[1]])
        assert len(previous) == int(row[2])
        json.loads(previous)
        items.append((name,'generated-base',row[1],hashlib.sha256(previous).hexdigest(),len(previous),0,generators[file.name],''))
        row = candidate[name]
        print('::notice title=Dictionary::',name,'regenerated for 779-T2',row[1])
    raw = file.read_bytes()
    assert len(raw) == int(row[2])
    if file.name == 'BridgeIdioms.json':
        json.loads(raw)
    sha = hashlib.sha256(raw).hexdigest()
    num = 0
    note = ''
    if kind in ('history', 'tables', 'testset'):
        text = raw.decode('utf-8-sig')
        if ext == '.json':
            data = json.loads(text)
            num = len(data) if isinstance(data,(list,dict)) else 1
        elif ext == '.jsonl':
            num = sum(1 for s in text.splitlines() if s.strip() and json.loads(s) is not None)
        elif ext == '.csv':
            records = list(csv.reader(io.StringIO(text)))
            num = max(0, len(records)-1)
            widths = sorted(set(map(len,records)))
            note = 'columns=' + ','.join(map(str,widths))
        else:
            num = len(text.splitlines())
        if kind == 'history':
            origin = next((p for p in file.parents if (p/'provenance.txt').is_file()), None)
            if origin:
                note += ' ' + ' '.join((origin/'provenance.txt').read_text().splitlines()[:2])
        if kind == 'testset':
            assert num == 700
            note = 'eval/build-items.mjs'
    elif kind == 'vendor':
        license_file = Path(name+'.LICENSE')
        assert 'MIT License' in license_file.read_text()
        note = 'MIT ' + str(license_file)
        version = re.search(rb'\b\d+\.\d+\.\d+\b', raw[:300])
        note += ' ' + (version.group().decode() if version else 'no version header')
    elif kind == 'generated':
        note = generators[file.name]
    else:
        note = subprocess.check_output(['file','-b','--',name],text=True).strip()[:110]
        if ext == '.woff2':
            assert raw[:4] == b'wOF2'
            note += ' OpenMoji 18 CC BY-SA 4.0'
        if ext == '.idx':
            note += ' NotoColorEmoji.ttf OFL; see font.py'
        if ext == '.png':
            assert raw.startswith(b'\x89PNG\r\n\x1a\n') and raw.endswith(b'IEND\xaeB\x60\x82')
        if ext == '.webp':
            assert raw[:4] == b'RIFF' and raw[8:12] == b'WEBP' and int.from_bytes(raw[4:8],'little')+8 == len(raw)
        if ext == '.ico':
            assert raw[:4] == b'\0\0\1\0'
        if ext == '.webm':
            assert raw.startswith(b'\x1aE\xdf\xa3')
    refs = []
    if kind in ('asset','vendor','generated'):
        refs = [src for src, body in sources.items() if name != src and file.name.lower() in body.lower()]
        print(name,note,'refs',len(refs))
    counts[kind] += 1
    items.append((name,kind,row[1],sha,len(raw),num,note,','.join(refs)))
with (root/'resources.tsv').open('w',encoding='utf8') as f:
    tsv = csv.writer(f,delimiter='\t',lineterminator='\n')
    tsv.writerow(('文件','类型','Git 版本','SHA256','字节','历史条目或行','来源与格式','文件名引用，动态加载另核'))
    tsv.writerows(items)
print('::notice title=Groups::',dict(counts))
print('::notice title=Tables::'+'%0A'.join(f'{p} {n} {note}' for p,k,_,_,_,n,note,_ in items
    if k=='tables' or Path(p).name in ('scores.jsonl','human-review-sheet.csv')))
print('::notice title=Formats::',dict(Counter(Path(p).suffix for p,k,*_ in items if k=='history')))
print('::notice title=Notes::'+'%0A'.join(p for p,k,*_ in items if k=='history' and Path(p).suffix in ('.txt','.md')))
entries = [f'{p} {note} refs={refs}' for p,k,_,_,_,_,note,refs in items if k in ('asset','vendor','generated')]
for i in range(0,len(entries),10):
    print('::notice title=Asset::'+'%0A'.join(entries[i:i+10]))

icons = re.findall(r'data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)', sources['frontend/ui/brand-icons.js'])
assert len(icons) == 20
with (root/'brand-icons.tsv').open('w', encoding='utf8') as f:
    print('图标序号','字节','SHA256',sep='\t',file=f)
    for i, icon in enumerate(icons, 1):
        body = base64.b64decode(icon, validate=True)
        assert ElementTree.fromstring(body).tag == '{http://www.w3.org/2000/svg}svg'
        print(i,len(body),hashlib.sha256(body).hexdigest(),sep='\t',file=f)

# Each line outside manual coverage must have a separate resource record.
resources = {entry[0] for entry in items}
with (root/'remaining.tsv').open('w', encoding='utf8') as f:
    print('树','路径','非手读区间','类型',sep='\t',file=f)
    for label, tree in [('779',inventory),('candidate',candidate)]:
        pending = [name for name,row in tree.items() if row[5]]
        missing = sorted(set(pending)-resources)
        for name in pending:
            kind = next((k for path,k,*_ in items if path==name and k!='generated-base'),'未复核')
            print(label,name,tree[name][5],kind,sep='\t',file=f)
        print('::notice title=Coverage::',label,len(tree),len(pending),'other than manual, missing',missing)
        assert not missing,missing
