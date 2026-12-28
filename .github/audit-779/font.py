"""Check shipping font bytes against each index entry without rendering user data."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import base64
import struct
import subprocess
from zipfile import ZipFile
from zlib import crc32

ref = '13767995f1a9b1014e68a8ae7278143052b73b11'
raw = subprocess.check_output(['git', 'show', ref+':Signal-web/signalwebapp-main.zip'])
with ZipFile(BytesIO(raw)) as bundle:
    name, = [x for x in bundle.namelist() if x.endswith('/fonts/NotoColorEmoji.ttf')]
    font = bundle.read(name)
    entries = bundle.namelist()
    assert not bundle.testzip()

data = BytesIO(Path('frontend/fonts/notification-emoji.idx').read_bytes())
assert data.read(32) == sha256(font).digest()
size, count = struct.unpack('<IH', data.read(6))
assert size == len(font) and count == 3963
keys = set()
images = set()
for _ in range(count):
    n = data.read(1)[0]
    assert 0 < n < 128
    key = data.read(n).decode()
    assert key not in keys and '\ufe0f' not in key
    keys.add(key)
    offset, size = struct.unpack('<IH', data.read(6))
    assert 4 <= offset < offset+size <= len(font)
    assert int.from_bytes(font[offset-4:offset], 'big') == size
    png = font[offset:offset+size]
    assert png.startswith(b'\x89PNG\r\n\x1a\n') and png[12:16] == b'IHDR'
    pos = 8
    while pos < size:
        length = int.from_bytes(png[pos:pos+4], 'big')
        end = pos+8+length
        assert end+4 <= size
        assert crc32(png[pos+4:end]) == int.from_bytes(png[end:end+4], 'big')
        pos = end+4
    assert pos == size and png[-8:-4] == b'IEND'
    images.add((offset,size))
assert not data.read()
for sample in ('👍🏽','🇩🇪','1⃣','❤','👨‍👩‍👧‍👦'):
    assert sample in keys

woff = Path('frontend/fonts/Pictographs.woff2').read_bytes()
assert woff[:4] == b'wOF2' and len(woff) == int.from_bytes(woff[8:12],'big')
app = Path('payload/resources/app/patch')
embedded = {}
for file in ['inject/bundle-isolated.js','inject/bundle-main.js','inject/signal-desktop.js','contentscript/wbx-translate.js']:
    embedded[file] = (app/file).read_bytes().count(base64.b64encode(woff))
assert list(embedded.values()) == [0,0,1,1], embedded
assert b'sourceURL=' not in (app/'inject/bundle-main.js').read_bytes()
rows = [f'payload {ref} zip entries {len(entries)}', f'font {sha256(font).hexdigest()} bytes {len(font)}',
        f'keys {len(keys)} PNG ranges {len(images)}', f'woff2 {sha256(woff).hexdigest()} bytes {len(woff)}',
        *[f'{file} {copies}' for file,copies in embedded.items()]]
Path('evidence/fonts.txt').write_text('\n'.join(rows)+'\n')
print('::notice title=Offline fonts::',' '.join(rows))
