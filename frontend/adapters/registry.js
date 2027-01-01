// Each world selects its own adapter. A same-document navigation can change
// eligibility without changing origin, so active() always reads the current path.
function resolveAdapter() {
// #include adapters/secondary.js
  // Preserve the guarded native path for editors initially too small to
  // show the field and its status. Once attached, a resize must never make
  // the underlying draft eligible for a native send.
  function safeInput(locate) {
    const attached=new WeakSet();
    function inlineComposer(el) {
      if(!el?.isConnected)return null;
      const parts=locate(el);
      if(!parts?.footer)return null;
      if(!attached.has(el)){
        const r=el.getBoundingClientRect();
        if(r.width<130 || r.height<12)return null;
        attached.add(el);
      }
      return {pane:parts.footer.parentElement || parts.footer,...parts};
    }
    return {
      inlineComposer,
      requiresInline:el=>!!el && (attached.has(el) || !!inlineComposer(el)),
    };
  }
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
  if (impl.secondary) attachSecondary(impl, impl.secondary);
  const active = () => (def.desktop || location.protocol==='https:') && (impl.active?.() ?? true);
  return {
    ...def, ...impl, ...(impl.safeArea ? safeInput(impl.safeArea) : {}), active, matchHost:()=>matchHost(def),
    chatPage(target, legacy) {
      if (impl.chatPage) return impl.chatPage(target,legacy);
      if (active()) return true;
      return !!impl.popup && !!target?.closest?.(legacy
        ? '[role="dialog"] [role="textbox"],[role="dialog"] footer'
        : '[role="dialog"] [role="textbox"],[role="dialog"] footer,footer[role="dialog"],[role=dialog] [aria-label*="message" i]');
    }
  };
}
// #include adapters/media-identity.js
const btSite = resolveAdapter();
function contactControl(target) { return !!btSite.contactControl?.(target); }
