// Registry and loopback groups use exact hosts or a leading subdomain wildcard,
// followed by a path prefix. Never let a wildcard consume a path or a query.
function matchesManifest(patterns, href) {
  let url;
  try { url = typeof href === 'string' ? new URL(href) : href; } catch { return false; }
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false;
  return patterns.some(pattern => {
    const parts = /^(https?:)\/\/(\*\.)?([^/:*]+)(?::(\d+|\*))?(\/[^*]*)\*$/.exec(pattern);
    if (!parts || url.protocol !== parts[1] || !url.pathname.startsWith(parts[5])) return false;
    const port = parts[4];
    if (port && port !== '*' && (url.port || (url.protocol === 'https:' ? '443' : '80')) !== port) return false;
    const host = url.hostname;
    return host === parts[3] || !!parts[2] && host.endsWith('.'+parts[3]) &&
      host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  });
}
