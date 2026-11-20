'use strict';
// R24：锁屏。6 位数字 PIN，存在程序目录的 lock.json（只存加盐后的散列，不存 PIN 本身）。
// 它管的是“人走开时别人看不到、点不了”：锁着时所有浏览器窗口都藏起来。资料没有加密，还在硬盘上；
// 忘了 PIN：退出指挥舱，删掉 lock.json 再打开，锁就没了（账号、资料都不受影响）。
const crypto = require('node:crypto');
const AUTO_MINUTES = [0, 5, 10, 15, 30, 60];          // 离开多久自动锁上；0 = 不自动

function createAppLock({ fs, file, log = () => {}, now = () => Date.now(), onChange = () => {}, scrypt = crypto.scryptSync }) {
  const valid = pin => /^\d{6}$/.test(String(pin ?? ''));
  const hashOf = (pin, salt) => scrypt(String(pin), Buffer.from(salt, 'hex'), 32).toString('hex');
  function read() {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return null;
      throw new Error('无法读取 lock.json。请检查访问权限后重新打开指挥舱。');
    }
    try {
      const j = JSON.parse(raw);
      if (!j || typeof j.salt !== 'string' || typeof j.hash !== 'string' ||
          !/^[0-9a-f]{32}$/.test(j.salt) || !/^[0-9a-f]{64}$/.test(j.hash)) throw new Error();
      return { salt: j.salt, hash: j.hash, autoMinutes: AUTO_MINUTES.includes(j.autoMinutes) ? j.autoMinutes : 10, onSystemLock: j.onSystemLock !== false };
    } catch {
      throw new Error('lock.json 已损坏。请从 backups/daily 的有效备份恢复此文件，再打开指挥舱。');
    }
  }

  function commit(next) {
    if (next === null) {
      try { fs.unlinkSync(file); }
      catch (error) {
        if (error.code !== 'ENOENT') throw new Error('无法移除 lock.json，锁屏设置仍然有效。请检查程序目录权限。');
      }
    } else {
      const tmp = file + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ v: 1, ...next }, null, 2));
        fs.renameSync(tmp, file);
      } catch {
        try { fs.unlinkSync(tmp); } catch {}
        throw new Error('锁屏设置保存失败。请检查程序目录的写入权限和磁盘空间。');
      }
    }
    cfg = next;
  }
  let cfg = read();
  let locked = !!cfg, fails = 0, waitUntil = 0;           // 设了锁：一启动就是锁着的
  function matches(pin) {
    if (!cfg || !valid(pin)) return false;
    const a = Buffer.from(hashOf(pin, cfg.salt), 'hex'), b = Buffer.from(cfg.hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  function lockNow(reason = 'manual') {
    if (!cfg || locked) return false;
    locked = true; log('lock', reason); onChange(true);
    return true;
  }
  // 输错 5 次：等 30 秒再试；之后每错一次，等待时间翻倍，最多 5 分钟。不会锁死，也不会删任何资料
  function unlock(pin) {
    if (!locked) return { ok: true };
    const t = now();
    if (t < waitUntil) return { ok: false, wait: Math.ceil((waitUntil - t) / 1000) };
    if (!matches(pin)) {
      fails++;
      if (fails >= 5) waitUntil = t + Math.min(300, 30 * 2 ** (fails - 5)) * 1000;
      log('unlock failed', fails);
      return { ok: false, left: Math.max(0, 5 - fails), wait: waitUntil > t ? Math.ceil((waitUntil - t) / 1000) : 0 };
    }
    locked = false; fails = 0; waitUntil = 0; log('unlock'); onChange(false);
    return { ok: true };
  }
  function setPin(pin, current) {
    if (!valid(pin)) throw new Error('PIN 要 6 位数字');
    if (cfg && !matches(current)) throw new Error('原来的 PIN 不对');
    const salt = crypto.randomBytes(16).toString('hex');
    commit({ salt, hash: hashOf(pin, salt), autoMinutes: cfg ? cfg.autoMinutes : 10, onSystemLock: cfg ? cfg.onSystemLock : true });
    log('lock pin set');
    return true;
  }
  function clear(current) {
    if (!cfg) return true;
    if (!matches(current)) throw new Error('PIN 不对');
    commit(null); log('lock cleared');
    if (locked) { locked = false; onChange(false); }
    return true;
  }
  function setAuto(min) { if (!cfg) return; commit({ ...cfg, autoMinutes: AUTO_MINUTES.includes(Number(min)) ? Number(min) : 0 }); }
  function setOnSystem(on) { if (!cfg) return; commit({ ...cfg, onSystemLock: !!on }); }
  // 系统空闲了多久（秒）：到了设定的分钟数就锁上
  function idle(seconds) { if (cfg && !locked && cfg.autoMinutes && seconds >= cfg.autoMinutes * 60) lockNow('idle ' + Math.round(seconds) + 's'); }
  // 电脑锁屏 / 睡眠
  function system(event) { if (cfg && cfg.onSystemLock) lockNow(event); }
  return {
    get enabled() { return !!cfg; },
    get locked() { return locked; },
    info: () => ({ on: !!cfg, autoMinutes: cfg ? cfg.autoMinutes : 10, onSystemLock: cfg ? cfg.onSystemLock : true }),
    lockNow, unlock, setPin, clear, setAuto, setOnSystem, idle, system,
  };
}
module.exports = { createAppLock, AUTO_MINUTES };
