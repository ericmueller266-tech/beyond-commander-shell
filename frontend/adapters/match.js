function matchesChatLocation(pattern, url) {
  const [, host, prefix] = pattern.match(/^https:\/\/([^/]+)(\/.*)\*$/);
  if (!url.pathname.startsWith(prefix)) return false;
  if (!host.startsWith('*.')) return url.hostname === host;
  return url.hostname.endsWith(host.slice(1)) && url.hostname.split('.').every(
    label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}
