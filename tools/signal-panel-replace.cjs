'use strict';

module.exports = function replaceOnce(s, from, to) {
  if (s.split(from).length !== 2) throw Error('Unexpected SignalPanel code: ' + from);
  return s.replace(from, () => to);
};
