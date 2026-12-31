// #include adapters/controls.js
// #include adapters/editor/mentions.js
const readSendEditor=function readSendEditor(tag, mode, control) {
      // Only CDP asks for diagnostics. Never return a caught error, node,
      // or draft fragment as the failure reason.
      let reason='read-error';
      const rejected=Symbol();
      function invalid(code='node-type') { reason=code; throw rejected; }
      // Only optional framework probes may fail open to the checked DOM.
      // A detected conflict or unsupported embed is always a hard failure.
      function probe(read) {
        try { return read(); }
        catch (e) { if (e===rejected) throw e; }
      }
      try {
        const nodes = typeof tag === 'string' ? document.querySelectorAll('[data-bt-read="' + tag + '"]') : [tag];
        const el = nodes[0];
        if (nodes.length !== 1 || !el?.isConnected || document.hidden) invalid('unavailable');
        if (typeof tag==='string') {
          const controls=document.querySelectorAll('[data-bt-submit-read="'+tag+'"]');
          if (controls.length>1) invalid('ambiguous');
          control=controls[0];
        }
// #include adapters/editor/form.js
        if (mode==='form') return checked('');
        if (!el.getClientRects().length) invalid('unavailable');
// #include adapters/editor/native.js
        if (!el.isContentEditable || el.checkVisibility?.({checkOpacity:true,checkVisibilityCSS:true})===false) invalid('unavailable');
// #include adapters/editor/dom.js
        const display = dom(el);
        if (mode === 'raw') return display;
        const visible = normalize(display);
        if (mode==='draftPair') return {raw:display,text:visible};
        if (mode === 'visible') return checked(visible);
        // A readable model is independent evidence. Never discard a
        // mismatch because a different binding is absent or throws.
        const props=probe(reactProps);
        const direct=probe(()=>el.__lexicalEditor);
        let matched=false;
        const add = text => {
          if (typeof text !== 'string') invalid();
          if (normalize(text)!==visible) invalid('mismatch');
          matched=true;
        };
// #include adapters/editor/models.js
// #include adapters/editor/react.js
// #include adapters/editor/bindings.js
// #include adapters/editor/verify.js
        if (commitProof && !matched) invalid('unavailable');
        return checked(visible);
      } catch { return mode==='host' || mode==='media' || mode==='committed' ? {reason} : null; }
    };
