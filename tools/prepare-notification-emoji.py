"""Offline asset preparation only. See frontend/fonts/README.md for inputs."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys
from zipfile import ZipFile
import struct

from fontTools import subset
from fontTools.ttLib import TTFont

import uharfbuzz as hb

OUT = Path(__file__).resolve().parents[1] / 'frontend' / 'fonts'
NOTICE = ('OpenMoji © HfG Schwäbisch Gmünd, CC BY-SA 4.0. '
          'https://openmoji.org/ https://creativecommons.org/licenses/by-sa/4.0/ '
          'Adapted as a color font subset and rasterized glyphs for Beyond Commander.')


def read(file, digest):
    data = Path(file).read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f'Unexpected input: {file}')
    return data


def browser(source):
    # Emoji bases missing on Segoe UI Emoji 1.29, their sequence components
    # and the emoticons block. Keep the large desktop archive out of browser JS.
    font = TTFont(BytesIO(source), recalcTimestamp=False)
    options = subset.Options()
    options.name_IDs = ['*']
    selection = subset.Subsetter(options=options)
    selection.populate(unicodes=subset.parse_unicodes(
        '200D,1F3F4,1F3FB-1F3FF,1F468-1F469,1F600-1F64F,1F6D6-1F6D9,1F6DC-1F6DF,'
        '1F6FB-1F6FC,1F7F0,1F90C,1F972,1F977-1F979,1F9A3-1F9A4,1F9AB-1F9AD,'
        '1F9CB-1F9CC,1F9D1,1FA74-1FA77,1FA7B-1FA7C,1FA83-1FA8F,1FA96-1FAC6,'
        '1FAC8,1FACC-1FADD,1FADF-1FAEB,1FAEF-1FAFA,E0062-E0063,E0065,E0067,'
        'E006C,E006E,E0073-E0074,E0077,E007F'))
    selection.subset(font)
    font['name'].setName(NOTICE, 0, 3, 1, 0x409)
    font.flavor = 'woff2'
    font.save(OUT / 'Pictographs.woff2')


def notifications(source, catalog):
    font = TTFont(BytesIO(source), recalcTimestamp=False)
    shaper = hb.Font(hb.Face(source))
    glyphs = {}
    for line in catalog.splitlines():
        row = line.split('#', 1)[0].strip()
        if not row:
            continue
        codepoints, status = map(str.strip, row.split(';'))
        if status != 'fully-qualified':
            continue
        text = ''.join(chr(int(value, 16)) for value in codepoints.split())
        buf = hb.Buffer()
        buf.add_str(text)
        buf.guess_segment_properties()
        hb.shape(shaper, buf)
        shapes = [info.codepoint for info, pos in zip(buf.glyph_infos, buf.glyph_positions)
                  if pos.x_advance or pos.y_advance]
        if len(shapes) != 1 or not shapes[0]:
            raise ValueError('Incomplete emoji glyph: ' + codepoints)
        # Picker variants may omit VS16. Normalize the lookup key only.
        glyphs[text.replace('\ufe0f', '')] = font.getGlyphName(shapes[0])
    if len(glyphs) != 3963:
        raise ValueError('Unexpected Emoji 18 catalog size')
    # CBDT format 17 stores a PNG after five metric bytes and its size.
    # Store offsets only. Any replacement font must be re-indexed explicitly.
    start = font.reader.tables['CBDT'].offset
    locations = {name: pair for table in font['CBLC'].strikes[0].indexSubTables
                 if table.imageFormat == 17 for name, pair in zip(table.names, table.locations)}
    index = BytesIO()
    index.write(sha256(source).digest())
    index.write(struct.pack('<IH', len(source), len(glyphs)))
    for key, name in glyphs.items():
        first, end = locations[name]
        offset = start + first + 9
        length = start + end - offset
        label = key.encode()
        if (source[offset:offset+8] != b'\x89PNG\r\n\x1a\n' or len(label) >= 128 or
                length != int.from_bytes(source[offset-4:offset], 'big') or not 0 < length < 65536):
            raise ValueError('Unexpected color bitmap: ' + name)
        # All keys fit the one-byte form of BinaryReader.ReadString.
        index.write(bytes([len(label)]) + label + struct.pack('<IH', offset, length))
    (OUT / 'notification-emoji.idx').write_bytes(index.getvalue())


if __name__ == '__main__':
    data = read(sys.argv[1], '444981badd85c15a42560be31a6d03df5006b012bc3c5756f60dd590a6f49ae1')
    lines = read(sys.argv[2], '8f3735cda1f92a779d78af67cf86066bb1f07143dc22f2ac29394d9bc57ab21a')
    with ZipFile(sys.argv[3]) as package:
        font = package.read('signalwebapp-main/public/fonts/NotoColorEmoji.ttf')
    notifications(font, lines.decode('utf8'))
    browser(data)
