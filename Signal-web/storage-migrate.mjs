import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const inside = (parent, child) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)); };
const overlaps = (a, b) => inside(a, b) || inside(b, a);
const readJson = async p => JSON.parse((await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));
async function exists(p) { try { await fs.lstat(p); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
async function noLinks(p) {
  for (let q = p; ; q = path.dirname(q)) {
    if (await exists(q)) {
      if ((await fs.lstat(q)).isSymbolicLink()) throw new Error('路径包含链接或目录联接，请选择普通本地目录：' + q);
    }
    if (path.dirname(q) === q) break;
  }
}
async function digest(p) { const hash = createHash('sha256'); for await (const chunk of createReadStream(p)) hash.update(chunk); return hash.digest('hex'); }
async function inventory(root) {
  const entries = [];
  async function walk(dir) {
    for (const name of (await fs.readdir(dir)).sort()) {
      const file = path.join(dir, name), st = await fs.lstat(file), relative = path.relative(root, file);
      if (st.isSymbolicLink()) throw new Error('数据目录含链接，未执行迁移：' + file);
      if (st.isDirectory()) { entries.push({ relative, directory: true }); await walk(file); }
      else if (st.isFile()) entries.push({ relative, size: st.size, sha256: await digest(file) });
      else throw new Error('不支持的数据文件类型：' + file);
    }
  }
  await walk(root); return entries;
}
async function atomicJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    const handle = await fs.open(temp, 'wx');
    try { await handle.writeFile(JSON.stringify(value, null, 2), 'utf8'); await handle.sync(); } finally { await handle.close(); }
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
}

// Caller must stop all account/bridge processes before invoking this operation.
// Sources are untouched until both verified copies and the new locator are committed.
export async function migrateStorage(options) {
  const { root, dataRoot, target, pointer, launcherDir, cleanup = false } = options;
  for (const p of [root, dataRoot, target, pointer, launcherDir]) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('必须填写完整的本地目录，例如 D:\\SignalStorage');
    if (process.platform === 'win32' && !/^[a-z]:\\/i.test(p)) throw new Error('仅支持本机盘符路径，不支持网络共享路径');
  }
  const sourceRoot = path.resolve(root), sourceData = path.resolve(dataRoot), destination = path.resolve(target);
  const locator = path.resolve(pointer), launcher = path.resolve(launcherDir);
  if (destination === path.parse(destination).root) throw new Error('请选择磁盘内的独立目录，不要直接选择盘符根目录');
  if (overlaps(sourceRoot, sourceData) || overlaps(destination, sourceRoot) || overlaps(destination, sourceData)) {
    throw new Error('新旧目录不能相同，也不能互相包含');
  }
  if ([sourceRoot, sourceData, destination].some(p => inside(p, launcher) || inside(p, locator))) {
    throw new Error('请将启动包放在数据目录之外，并为迁移选择单独的空目录');
  }
  for (const p of [sourceRoot, sourceData, destination, locator]) await noLinks(p);
  for (const p of [sourceRoot, sourceData]) if (!(await fs.stat(p)).isDirectory()) throw new Error('找不到原数据目录：' + p);
  if (await exists(destination)) {
    if (!(await fs.stat(destination)).isDirectory() || (await fs.readdir(destination)).length) throw new Error('目标目录必须为空，防止覆盖已有数据');
  }
  let accounts = [];
  if (await exists(path.join(sourceRoot, 'accounts.json'))) {
    accounts = await readJson(path.join(sourceRoot, 'accounts.json'));
    if (!Array.isArray(accounts)) throw new Error('账户配置格式异常，未执行迁移');
  }
  for (const a of accounts) {
    if (!a || typeof a.dataDir !== 'string' || !path.isAbsolute(a.dataDir) || !inside(sourceData, path.resolve(a.dataDir)) || path.resolve(a.dataDir) === sourceData) {
      throw new Error('有账户使用了独立数据路径，未自动移动；请先核对该账户配置');
    }
    if (!(await fs.stat(a.dataDir)).isDirectory()) throw new Error('账户数据目录不存在：' + a.dataDir);
  }
  const pointerBefore = await exists(locator) ? await fs.readFile(locator) : null;
  if (pointerBefore) {
    const current = JSON.parse(pointerBefore.toString('utf8').replace(/^\uFEFF/, ''));
    if (path.resolve(current.root) !== sourceRoot || path.resolve(current.dataRoot) !== sourceData) throw new Error('存储配置已发生变化，请重新打开面板');
  }
  const snapshots = await Promise.all([inventory(sourceRoot), inventory(sourceData)]);
  const bytes = snapshots.flat().reduce((n, e) => n + (e.size || 0), 0);
  await fs.mkdir(destination, { recursive: true });
  const space = await fs.statfs(destination, { bigint: true });
  if (space.bavail * space.bsize < BigInt(Math.ceil(bytes * 1.05) + 64 * 1024 * 1024)) throw new Error('目标磁盘可用空间不足，请换一个磁盘');
  const lockPath = locator + '.migration-lock';
  await fs.mkdir(path.dirname(locator), { recursive: true });
  let lock;
  try { lock = await fs.open(lockPath, 'wx'); } catch { throw new Error('另一个迁移任务正在进行，或上次迁移被中断。请先核对数据，不要重复迁移'); }
  let committed = false;
  const newRoot = path.join(destination, 'signalwebapp'), newData = path.join(destination, 'SignalData');
  try {
    // Recheck after obtaining the lock; never merge into another operation's copy.
    if ((await fs.readdir(destination)).length) throw new Error('目标目录已不为空，迁移已停止');
    await fs.cp(sourceRoot, newRoot, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    await fs.cp(sourceData, newData, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    for (let i = 0; i < 2; i++) {
      const source = [sourceRoot, sourceData][i], copy = [newRoot, newData][i];
      if (JSON.stringify(await inventory(source)) !== JSON.stringify(snapshots[i]) || JSON.stringify(await inventory(copy)) !== JSON.stringify(snapshots[i])) {
        throw new Error('复制校验未通过或原数据仍在变化，原位置继续保留');
      }
    }
    const moved = accounts.map(a => ({ ...a, dataDir: path.join(newData, path.relative(sourceData, path.resolve(a.dataDir))) }));
    await atomicJson(path.join(newRoot, 'accounts.json'), moved);
    await atomicJson(path.join(newRoot, 'runtime.json'), []);
    const pointerNow = await exists(locator) ? await fs.readFile(locator) : null;
    if (pointerBefore ? !pointerNow?.equals(pointerBefore) : pointerNow !== null) throw new Error('存储配置已被其他程序修改，原位置继续保留');
    const receipt = { version: 1, root: newRoot, dataRoot: newData, migratedAt: new Date().toISOString(), previousRoot: sourceRoot, previousDataRoot: sourceData };
    await atomicJson(path.join(destination, '迁移记录.json'), { ...receipt, verifiedBytes: bytes, cleanupRequested: cleanup });
    await atomicJson(locator, receipt);
    committed = true;
    const warnings = [];
    if (cleanup) {
      // All verification and locator commit precede deletion. A failed deletion
      // only leaves redundant old files; it never rolls back the valid new copy.
      for (const source of [sourceRoot, sourceData]) {
        try { await fs.rm(source, { recursive: true }); }
        catch { warnings.push('新位置已启用，但旧目录未完全清理：' + source); }
      }
    }
    return { ok: true, ...receipt, verifiedBytes: bytes, cleaned: cleanup && warnings.length === 0, warnings };
  } catch (error) {
    if (!committed) error.message += '。未切换存储位置，原数据未删除；目标中的副本请保留或另选空目录后重试';
    throw error;
  } finally { await lock.close(); await fs.rm(lockPath, { force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const opts = {};
    for (let i = 2; i < process.argv.length; i += 2) opts[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
    const result = await migrateStorage({ ...opts, cleanup: opts.cleanup === 'true' });
    console.log(JSON.stringify(result));
  } catch (error) { console.log(JSON.stringify({ ok: false, error: error.message })); process.exitCode = 1; }
}
