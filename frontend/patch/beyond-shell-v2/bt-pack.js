/* Beyond Translator · data pack (customer data, translation settings, API keys).
   A pack is one JSON file. With API keys inside it is always encrypted (AES-GCM, key from the
   password via PBKDF2-SHA256), so a lost file does not leak keys or customers.
   Pure functions; used by the data page and by tests. */
(function (root) {
  'use strict';
  const FORMAT = 'beyond-translator-pack';
  const VERSION = 1;
  const SETTINGS_PREFIX = 'gm:translate:chat-tr-all-v3:';
  const CRM_KEY = 'gm:crm:wa-crm-data';
  const SECRET = /^(?:key|apikey|api_key|token|secret|password|accesskey|access_key)$/i;
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // Remove every API key / token from a settings object (deep). Saved-key lists are dropped whole.
  function stripSecrets(value) {
    if (Array.isArray(value)) return value.map(stripSecrets);
    if (!object(value)) return value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET.test(k)) continue;
      if (k === 'savedKeys') continue;
      out[k] = stripSecrets(v);
    }
    return out;
  }
  function hasSecrets(value) {
    if (Array.isArray(value)) return value.some(hasSecrets);
    if (!object(value)) return false;
    return Object.entries(value).some(([k, v]) => (SECRET.test(k) && typeof v === 'string' && v.trim() !== '') || (k === 'savedKeys' && Array.isArray(v) && v.length > 0) || hasSecrets(v));
  }
  // Put back this computer's keys where an imported (key-less) settings object has none.
  function restoreSecrets(imported, local) {
    if (!object(imported) || !object(local)) return imported;
    const out = { ...imported };
    for (const [k, v] of Object.entries(local)) {
      if (SECRET.test(k)) { if (typeof out[k] !== 'string' || !out[k].trim()) out[k] = v; continue; }
      if (k === 'savedKeys') { if (!Array.isArray(out[k]) || !out[k].length) out[k] = copy(v); continue; }
      if (object(v) && object(out[k])) out[k] = restoreSecrets(out[k], v);
    }
    return out;
  }

  // storage: a chrome.storage.local snapshot. opts: { crm, settings, keys }.
  function build(storage, opts, meta = {}) {
    const pack = { format: FORMAT, version: VERSION, createdAt: new Date().toISOString(), app: 'Beyond Translator', from: String(meta.from || '').slice(0, 80), includes: { crm: !!opts.crm, settings: !!opts.settings, keys: !!(opts.settings && opts.keys) } };
    if (opts.crm) {
      if (Object.hasOwn(storage,CRM_KEY) && !object(storage[CRM_KEY])) throw new Error('本机客户资料格式异常，无法导出客户资料');
      pack.crm = copy(storage[CRM_KEY] || {});
    }
    if (opts.settings) {
      pack.settings = {};
      for (const [k, v] of Object.entries(storage)) {
        if (!k.startsWith(SETTINGS_PREFIX)) continue;
        if (!object(v)) throw new Error('本机翻译设置格式异常，无法导出设置');
        const origin = k.slice(SETTINGS_PREFIX.length);
        pack.settings[origin] = opts.keys ? copy(v) : stripSecrets(v);
      }
    }
    return pack;
  }

  function validate(pack) {
    if (!object(pack) || pack.format !== FORMAT) throw new Error('这不是出海指挥舱的资料包');
    if (pack.version !== VERSION) throw new Error('资料包版本不受支持，请更新软件后再导入');
    if (pack.crm !== undefined && !object(pack.crm)) throw new Error('资料包中的客户资料格式错误');
    if (pack.settings !== undefined) {
      if (!object(pack.settings)) throw new Error('资料包中的设置格式错误');
      for (const [origin, v] of Object.entries(pack.settings)) {
        if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin) || !object(v)) throw new Error('资料包中的设置包含无效站点：' + origin.slice(0, 60));
      }
    }
    return pack;
  }

  function summarize(pack) {
    const crm = object(pack.crm) ? pack.crm : {};
    let records = 0;
    for (const c of Object.values(crm)) records += Array.isArray(c?.records) ? c.records.length : 0;
    const sites = object(pack.settings) ? Object.keys(pack.settings) : [];
    let terms = 0, replies = 0;
    for (const cfg of Object.values(pack.settings || {})) {
      const p = cfg?.productivity || {};
      terms += Array.isArray(p.glossary) ? p.glossary.length : Array.isArray(p.terms) ? p.terms.length : 0;
      replies += Array.isArray(p.phrases) ? p.phrases.length : Array.isArray(p.replies) ? p.replies.length : 0;
    }
    return { customers: Object.keys(crm).length, records, sites, terms, replies, keys: hasSecrets(pack.settings || {}) };
  }

  // 记录标识也在 JSON 字符串中。替换坏字节会让不同标识变成同一项。
  function decodeRecords(buffer, legacyBom = false) {
    const bytes = new Uint8Array(buffer);
    let encoding = 'utf-8';
    // 旧整表导入使用 FileReader，带字节序标记的 UTF-16 备份仍可读取。
    if (legacyBom && bytes[0] === 255 && bytes[1] === 254) encoding = 'utf-16le';
    if (legacyBom && bytes[0] === 254 && bytes[1] === 255) encoding = 'utf-16be';
    try { return new TextDecoder(encoding, {fatal:true}).decode(bytes); }
    catch { throw new Error('文件编码无效，请检查备份后重新选择文件'); }
  }

  // JSON.parse 会静默覆盖同名属性。先验证语法，再按对象比较解码后的键名，
  // 不能把不同客户或不同跟进中的同名字段当成冲突。
  function parseRecords(text) {
    const raw = String(text);
    const value = JSON.parse(raw);
    const objects = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === '{') objects.push(new Set());
      if (raw[i] === '}') objects.pop();
      if (raw[i] !== '"') continue;
      const start = i;
      while (raw[++i] !== '"') if (raw[i] === '\\') i++;
      let j = i + 1;
      while (j < raw.length && /\s/.test(raw[j])) j++;
      if (raw[j] !== ':') continue;
      const name = JSON.parse(raw.slice(start, i + 1));
      const keys = objects.at(-1);
      if (keys.has(name)) throw new Error('文件中有重复字段，请核对后重新导入');
      keys.add(name);
    }
    return value;
  }

  // ---- encryption ----
  const subtle = () => (root.crypto && root.crypto.subtle) || null;
  const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function deriveKey(password, salt, iterations) {
    const base = await subtle().importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(pack, password) {
    if (typeof password !== 'string' || password.length < 6) throw new Error('密码至少 6 位');
    const salt = root.crypto.getRandomValues(new Uint8Array(16)), iv = root.crypto.getRandomValues(new Uint8Array(12)), iterations = 250000;
    const key = await deriveKey(password, salt, iterations);
    const data = await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(pack)));
    return { format: FORMAT, version: VERSION, encrypted: true, createdAt: pack.createdAt, includes: pack.includes, kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt) }, cipher: { name: 'AES-GCM', iv: b64(iv) }, data: b64(data) };
  }
  async function decrypt(envelope, password) {
    if (!object(envelope) || envelope.encrypted !== true || !envelope.kdf || !envelope.cipher || typeof envelope.data !== 'string') throw new Error('加密资料包格式错误');
    const iterations = Number(envelope.kdf.iterations);
    if (!(iterations >= 10000 && iterations <= 5000000)) throw new Error('加密资料包参数无效');
    const key = await deriveKey(String(password || ''), unb64(envelope.kdf.salt), iterations);
    let plain;
    try { plain = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(envelope.cipher.iv) }, key, unb64(envelope.data)); }
    catch { throw new Error('密码不对，或文件已损坏'); }
    return validate(parseRecords(decodeRecords(plain)));
  }
  // Text of a .btpack file -> { encrypted, envelope?, pack? }
  function parse(text) {
    let v;
    try { v = parseRecords(String(text).replace(/^\uFEFF/, '')); }
    catch (e) {
      if (e instanceof SyntaxError) throw new Error('文件不是有效的资料包');
      throw e;
    }
    if (object(v) && v.format === FORMAT && v.encrypted === true) return { encrypted: true, envelope: v };
    return { encrypted: false, pack: validate(v) };
  }

  root.BTPack = Object.freeze({ FORMAT, VERSION, SETTINGS_PREFIX, CRM_KEY, stripSecrets, hasSecrets, restoreSecrets, build, validate, summarize, encrypt, decrypt, parse, parseRecords, decodeRecords });
})(typeof globalThis !== 'undefined' ? globalThis : self);
