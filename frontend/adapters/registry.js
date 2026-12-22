// Each world selects its own adapter. A same-document navigation can change
// eligibility without changing origin, so active() always reads the current path.
function resolveAdapter() {
  const factories = [
// #factories
  ];
  function matchHost(def) {
    if (def.desktop) return !!globalThis.__sdGate;
    return def.matches.some(pattern => {
      const host = pattern.split('/')[2];
      if (!host.startsWith('*.')) return location.hostname === host;
      const labels = location.hostname.split('.');
      return labels.length > 2 && location.hostname.endsWith(host.slice(1)) &&
        labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
    });
  }
  const pair = factories.find(([def]) => matchHost(def));
  if (!pair) return {active:()=>false,chatPage:()=>false};
  const [def, create] = pair;
  const impl = create();
  const active = () => (def.desktop || location.protocol==='https:') && (impl.active?.() ?? true);
  return {
    ...def, ...impl, active, matchHost:()=>matchHost(def),
    chatPage(target, legacy) {
      if (impl.chatPage) return impl.chatPage(target,legacy);
      if (active()) return true;
      return !!impl.popup && !!target?.closest?.(legacy
        ? '[role="dialog"] [role="textbox"],[role="dialog"] footer'
        : '[role="dialog"] [role="textbox"],[role="dialog"] footer,footer[role="dialog"],[role=dialog] [aria-label*="message" i]');
    }
  };
}
const btSite = resolveAdapter();
function contactControl(target) { return !!btSite.contactControl?.(target); }
