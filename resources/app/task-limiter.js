'use strict';
// Do not release an occupied slot until the operation really drains. In-flight
// CDP work must finish its target cleanup before a successor can start.
function createTaskLimiter(limit = 2) {
  let active = 0;
  const queue = [], signals = new Map();
  function unlink(job) {
    const group = signals.get(job.signal);
    if (!group) return;
    group.jobs.delete(job);
    if (!group.jobs.size) { job.signal.removeEventListener('abort', group.abort); signals.delete(job.signal); }
  }
  function pump() {
    while (active < limit && queue.length) {
      const job = queue.shift(); unlink(job);
      if (job.signal?.aborted) { job.reject(job.signal.reason); continue; }
      active++;
      Promise.resolve().then(() => {
        if (job.signal?.aborted) throw job.signal.reason;
        return job.work();
      }).then(job.resolve, job.reject).finally(() => { active--; pump(); });
    }
  }
  return (work, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const job = { work, signal, resolve, reject };
    if (signal) {
      let group = signals.get(signal);
      if (!group) {
        group = { jobs: new Set(), abort: () => {
          for (const item of [...group.jobs]) {
            const index = queue.indexOf(item);
            if (index >= 0) { queue.splice(index, 1); unlink(item); item.reject(signal.reason); }
          }
        } };
        signals.set(signal, group); signal.addEventListener('abort', group.abort, { once: true });
      }
      group.jobs.add(job);
    }
    queue.push(job); pump();
  });
}
module.exports = { createTaskLimiter };
