'use strict';

const fs = require('node:fs');
const path = require('node:path');

const marker = '.beyond-workspace-profile';
const markerText = 'Beyond Chrome workspace v1\n';
const validName = name => typeof name === 'string' && name.length > 0 && name.length <= 60 &&
  !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name) &&
  !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);

function stat(file) {
  try { return fs.lstatSync(file, { bigint: true }); }
  catch { return null; }
}

function identify(root, name) {
  if (!validName(name)) return null;
  const dir = path.resolve(root, name);
  const item = stat(dir);
  if (!item?.isDirectory()) return null;
  const stamp = path.join(dir, marker);
  const markInfo = stat(stamp);
  if (markInfo?.isFile() && markInfo.size === BigInt(Buffer.byteLength(markerText))) {
    try { if (fs.readFileSync(stamp, 'utf8') === markerText) return item; } catch {}
  }
  // R53.7 and earlier created unmarked Chromium user data directories.
  const hasLocalState = stat(path.join(dir, 'Local State'))?.isFile();
  const prefs = path.join(dir, 'Default', 'Preferences');
  const prefInfo = stat(prefs);
  if (stat(path.dirname(prefs))?.isDirectory() && prefInfo?.isFile()) {
    if (hasLocalState) return item;
    // Theme initialization can finish before the first Chrome process starts.
    if (prefInfo.size <= 512n) {
      try {
        const theme = JSON.parse(fs.readFileSync(prefs, 'utf8')).browser?.theme;
        if ([1,2].includes(theme?.color_scheme2) && theme.color_scheme === theme.color_scheme2) return item;
      } catch {}
    }
  }
  if (hasLocalState) {
    try {
      const other = fs.readdirSync(dir, { withFileTypes: true }).some(e => e.isDirectory() &&
        /^Profile [0-9]+$/.test(e.name) && stat(path.join(dir,e.name,'Preferences'))?.isFile());
      if (other) return item;
    } catch {}
  }
  return null;
}

function create(root, name, defaultRoot) {
  if (!validName(name)) throw Error('分身名称无效。');
  if (path.resolve(root) === path.resolve(defaultRoot)) fs.mkdirSync(root, { recursive: true });
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw Error('分身保存目录不可用，请接回磁盘或重新选择目录。');
  const dir = path.resolve(root, name);
  try { fs.mkdirSync(dir); }
  catch (e) { if (e.code === 'EEXIST') throw Error('同名文件或文件夹已经存在，请换一个分身名称。'); throw e; }
  try { fs.writeFileSync(path.join(dir, marker), markerText, { flag: 'wx' }); }
  catch (e) { try { fs.rmdirSync(dir); } catch {} throw e; }
}

function list(root) {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && identify(root, e.name))
      .map(e => e.name).sort((a, b) => a.localeCompare(b, 'zh'));
  } catch { return []; }
}

module.exports = { create, identify, list, validName };
