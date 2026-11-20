'use strict';
// A deadline covers every asynchronous phase, including a renderer that never
// answers. Callbacks must check options.signal after awaits, before side effects.
function createThemeCoordinator({ begin, apply, present, end, now = Date.now, limitMs = 25000 }) {
  let serial = 0, next = null, running = false, waiters = [], round = null;
  const check = signal => { if (signal.aborted) throw signal.reason; };
  function guarded(fn, options) {
    check(options.signal);
    return new Promise((resolve, reject) => {
      const abort = () => reject(options.signal.reason);
      options.signal.addEventListener('abort', abort, { once: true });
      Promise.resolve().then(() => { check(options.signal); return fn(options); })
        .then(resolve, reject).finally(() => options.signal.removeEventListener('abort', abort));
    });
  }
  async function drain() {
    if (running || !next) return;
    running = true;
    const controller = new AbortController(), deadline = now() + limitMs;
    const timer = setTimeout(() => controller.abort(Error('theme-transition-timeout')), limitMs);
    const options = { deadline, signal: controller.signal, check: () => check(controller.signal) };
    let completed = null, failure = null, handled = 0;
    try {
      await guarded(begin, options);
      while (next) {
        const job = next; next = null; handled = job.serial;
        round = new AbortController();
        const current = round, abort = () => current.abort(controller.signal.reason);
        controller.signal.addEventListener('abort', abort, { once: true });
        const context = { deadline, serial: job.serial, signal: current.signal, check: () => check(current.signal) };
        try {
          options.check();
          const result = await guarded(opt => apply(job.mode, opt), context);
          if (next) continue;
          await guarded(opt => present(job.mode, result, opt), context);
          completed = { ...result, scheme: job.mode, serial: job.serial };
        } catch (error) {
          if (!next || controller.signal.aborted) throw error;
        } finally {
          current.abort(Error('theme-round-finished'));
          controller.signal.removeEventListener('abort', abort);
          if (round === current) round = null;
        }
      }
    } catch (error) {
      failure = error;
      handled = Math.max(handled, next?.serial || 0); next = null;
    } finally {
      clearTimeout(timer);
      controller.abort(failure || Error('theme-transition-finished'));
      // Production end() releases the cover synchronously; do not wait on native
      // protocol replies here. All old callbacks now have an aborted signal.
      try { await end(failure); } catch (error) { failure ||= error; }
      running = false;
      const resolved = waiters.filter(item => item.serial <= handled);
      waiters = waiters.filter(item => item.serial > handled);
      for (const item of resolved) {
        if (failure) item.reject(failure);
        else item.resolve({ ...completed, superseded: item.mode !== completed?.scheme });
      }
      if (next) queueMicrotask(drain);
    }
  }
  return {
    request(value) {
      const mode = value === 'dark' ? 'dark' : 'light', ticket = ++serial;
      next = { mode, serial: ticket };
      round?.abort(Error('theme-superseded'));
      const promise = new Promise((resolve, reject) => waiters.push({ mode, serial: ticket, resolve, reject }));
      queueMicrotask(drain);
      return promise;
    },
    get busy() { return running || !!next; },
  };
}
module.exports = { createThemeCoordinator };
