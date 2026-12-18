// 网页桥对照测试的 Node 一侧：在真的 Node 版模块上按顺序执行操作，把每一步的结果 / 错误写出来，
// C# 一侧（tests/signal-panel-store/BridgeDiffTests.cs）执行同样的操作再逐条比较。
// 用法：node store-driver.mjs <signalwebapp-main 目录> <ops.json> <out.json> <根目录>
// ops.json 里的字符串 "$ROOT" 换成 <根目录>（两边各用自己的目录）
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [src, opsFile, outFile, root] = process.argv.slice(2);
const load = (rel) => import(pathToFileURL(path.join(src, rel)).href);
const { ContactStore } = await load('src/contact-store.js');
const { LocalNotesStore, readNotes, writeNotes } = await load('src/notes-store.js');
const { stableContactKey } = await load('public/contact-identity.js');
const { notePreview } = await load('public/message-render.js');

const fix = (v) => typeof v === 'string' ? v.split('$ROOT').join(root)
  : Array.isArray(v) ? v.map(fix)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)])) : v;
const ops = fix(JSON.parse(fs.readFileSync(opsFile, 'utf8')));

const contacts = new Map(), notes = new Map();
const contactStore = (dir, fresh) => { if (fresh || !contacts.has(dir)) contacts.set(dir, new ContactStore(dir)); return contacts.get(dir); };
const notesStore = (legacy, dir) => { const k = legacy + '|' + dir; if (!notes.has(k)) notes.set(k, new LocalNotesStore(legacy, dir)); return notes.get(k); };
const validZone = (z) => { try { new Intl.DateTimeFormat('zh-CN', { timeZone: z }); return true; } catch { return false; } };

const out = [];
for (const o of ops) {
  try {
    let value;
    switch (o.op) {
      case 'stableKey': value = o.contacts.map(stableContactKey); break;
      case 'preview': value = o.texts.map((t) => notePreview(t)); break;
      case 'tz': value = o.names.map(validZone); break;
      case 'lower': value = o.texts.map((t) => t.toLowerCase()); break;
      case 'numbers': value = o.texts.map((t) => JSON.stringify(Number(t))); break;
      case 'stringify': value = o.values.map((v) => JSON.stringify(v, null, o.indent || undefined)); break;
      case 'parseError': value = o.texts.map((t) => { try { JSON.parse(t); return null; } catch (e) { return e.message; } }); break;
      case 'parse':value = o.texts.map((t) => { try { return { ok: true, value: JSON.parse(t) }; } catch { return { ok: false }; } }); break;
      case 'contact.identity': value = contactStore(o.dir).identity(); break;
      case 'contact.file': value = path.relative(o.dir, contactStore(o.dir).file(o.id)); break;
      case 'contact.read': value = contactStore(o.dir).read(o.id); break;
      case 'contact.write': value = contactStore(o.dir).write(o.id, o.input); break;
      case 'contact.adopt': contactStore(o.dir).adopt(o.key, o.legacy); value = null; break;
      case 'contact.zones': { const s = contactStore(o.dir, o.fresh); await s.loadTimeZones(); value = o.contacts.map((c) => s.timelineZone(c)); break; }
      case 'notes.read': value = notesStore(o.legacy, o.dir).read(o.id, !!o.preview); break;
      case 'notes.set': notesStore(o.legacy, o.dir).set(o.id, o.note); value = null; break;
      case 'notes.readNotes': value = readNotes(o.file); break;
      case 'notes.writeNotes': writeNotes(o.file, o.notes); value = null; break;
      case 'writeFile': fs.mkdirSync(path.dirname(o.file), { recursive: true }); fs.writeFileSync(o.file, o.base64 != null ? Buffer.from(o.base64, 'base64') : o.text); value = null; break;
      default: throw new Error('unknown op ' + o.op);
    }
    out.push({ ok: true, value: value === undefined ? null : value });
  } catch (e) {
    out.push({ ok: false, message: String(e?.message ?? e), statusCode: e?.statusCode ?? null });
  }
}
fs.writeFileSync(outFile, JSON.stringify(out));
