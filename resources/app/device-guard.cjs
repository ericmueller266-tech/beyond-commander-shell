'use strict';
const names = require('./device-policy.json');
const normalize = name => String(name ?? '').trim().normalize('NFKC').toLowerCase();
const blocked = new Set(names.map(normalize));

module.exports = function deviceBlocked(hostname, environmentName) {
  return [hostname, environmentName].some(name => blocked.has(normalize(name)));
};
