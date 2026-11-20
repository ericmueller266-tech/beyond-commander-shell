'use strict';
// One immutable start frame is authoritative for an entire move/resize gesture.
const HITS = new Set([2, 10, 11, 12, 13, 14, 15, 16, 17]);
const finite = values => values.every(Number.isFinite);
function beginGroupGesture(frame, point, hit, minimum) {
  if (!HITS.has(hit) || !finite([frame.x, frame.y, frame.w, frame.h, point.x, point.y, minimum.w, minimum.h]) || frame.w <= 0 || frame.h <= 0 || minimum.w <= 0 || minimum.h <= 0) throw new Error('窗口联动参数无效');
  return Object.freeze({ frame: Object.freeze({ ...frame }), point: Object.freeze({ ...point }), hit, minimum: Object.freeze({ ...minimum }) });
}
function updateGroupGesture(gesture, point) {
  if (!finite([point.x, point.y])) throw new Error('窗口联动坐标无效');
  const { frame, minimum, hit } = gesture;
  const dx = point.x - gesture.point.x, dy = point.y - gesture.point.y;
  let left = frame.x, top = frame.y, right = frame.x + frame.w, bottom = frame.y + frame.h;
  if (hit === 2) { left += dx; top += dy; right += dx; bottom += dy; }
  else {
    if ([10, 13, 16].includes(hit)) left = Math.min(right - minimum.w, left + dx);
    if ([11, 14, 17].includes(hit)) right = Math.max(left + minimum.w, right + dx);
    if ([12, 13, 14].includes(hit)) top = Math.min(bottom - minimum.h, top + dy);
    if ([15, 16, 17].includes(hit)) bottom = Math.max(top + minimum.h, bottom + dy);
  }
  return { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) };
}
module.exports = { beginGroupGesture, updateGroupGesture };

// One state owner for host geometry; selection is deliberately not an output.
function createWindowGroup({ apply, valid, schedule = fn => setTimeout(fn, 0), unschedule = clearTimeout, onError = () => {} }) {
  let generation = 0, mode = 'normal', gesture = null, pending = null, timer = null;
  function cancel() {
    generation++;
    if (timer !== null) unschedule(timer);
    timer = null; pending = null; gesture = null;
  }
  function flush(expected) {
    if (expected !== generation) return;
    timer = null;
    const item = pending; pending = null;
    if (!item || mode !== 'normal' || !valid(item.member)) return;
    try { apply(item.frame); } catch (error) { cancel(); onError(error); }
  }
  function point(position) {
    if (!gesture || mode !== 'normal') return false;
    if (!valid(gesture.member)) { cancel(); return false; }
    pending = { member: gesture.member, frame: updateGroupGesture(gesture.geometry, position) };
    if (timer === null) { const expected = generation; timer = schedule(() => flush(expected)); }
    return true;
  }
  return {
    begin(member, frame, position, hit, minimum) {
      cancel();
      if (mode !== 'normal' || !valid(member)) return false;
      gesture = { member: Object.freeze({ ...member }), geometry: beginGroupGesture(frame, position, hit, minimum) };
      return true;
    },
    point,
    end(position) {
      if (!point(position)) return false;
      if (timer !== null) unschedule(timer);
      timer = null; flush(generation); cancel(); return true;
    },
    cancel,
    setMode(next) {
      if (!['normal', 'minimized', 'maximized', 'closed'].includes(next)) throw new Error('无效窗口组状态');
      cancel(); mode = next;
    },
    state: () => ({ mode, active: !!gesture, generation }),
  };
}

// Foreign-window placement has a single latest request per HWND. Cancelled
// callbacks are also generation checked because cancelling a timer can race it.
function createPlacementQueue({ apply, valid, schedule = fn => setTimeout(fn, 0), unschedule = clearTimeout, onError = () => {} }) {
  let generation = 0, timer = null;
  const pending = new Map();
  function clear() { generation++; pending.clear(); if (timer !== null) unschedule(timer); timer = null; }
  function flush(expected) {
    if (expected !== generation) return;
    timer = null;
    const requests = [...pending.values()]; pending.clear();
    for (const item of requests) {
      if (expected !== generation) break;
      if (!valid(item.member)) continue;
      try { apply(item.member, item.frame); } catch (error) { onError(error); }
    }
  }
  return {
    set(member, frame) {
      if (!finite([frame.x, frame.y, frame.w, frame.h]) || frame.w <= 0 || frame.h <= 0) return;
      pending.set(member.hwnd, { member: Object.freeze({ ...member }), frame: Object.freeze({ ...frame }) });
      if (timer === null) { const expected = generation; timer = schedule(() => flush(expected)); }
    },
    remove: hwnd => pending.delete(hwnd),
    clear,
  };
}
module.exports.createWindowGroup = createWindowGroup;
module.exports.createPlacementQueue = createPlacementQueue;
