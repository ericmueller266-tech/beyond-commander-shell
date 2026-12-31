        if (direct) probe(()=>{
          if (typeof direct.getEditorState!=='function') return;
          if (typeof direct.getRootElement==='function' && direct.getRootElement()!==el) invalid('wrong-root');
          editors.add(direct);
        });
        if (quill) {
          const container=el.closest('.ql-container');
          probe(()=>bind(el.__quill));
          probe(()=>bind(container?.__quill));
          // A cached binding can outlive a remount. Compare every instance for this root.
          if (container) probe(()=>bind(window.Quill?.find?.(container)));
        }
        if (prose) {
          probe(()=>bind(el.pmViewDesc?.view));
          probe(()=>{
            const doc=el.pmViewDesc?.node;
            if (doc?.type?.name==='doc') add(blocks(doc.toJSON().content ?? []));
          });
        }
        if (lexical || quill || draft || slate || prose) {
          react(props);
          for (const key of probe(()=>Object.getOwnPropertyNames(el)) || []) {
            if (key.startsWith('__lexicalEditor')) probe(()=>bind(el[key]));
          }
          // Quill manages its own DOM. Its React owner can be on the
          // container above the editable root, with only a local ref.
          const owner=quill ? el.closest('.ql-container') : null;
          const roots=owner ? [el,owner,owner.parentElement].filter(Boolean) : [el];
          for (const root of roots) {
            const path=probe(()=>{
              const key=Object.getOwnPropertyNames(root).find(k=>k.startsWith('__reactFiber$'));
              return key && committedPath(root[key]);
            });
            if (!Array.isArray(path)) continue;
            for (let i=0;i<path.length;i++) {
              if (i>=32 && (editors.size || matched)) break;
              const fiber=path[i];
              react(probe(()=>fiber.memoizedProps));
              if (lexical || quill) {
                probe(()=>bind(fiber.stateNode?.editor));
                probe(()=>bind(fiber.ref?.current));
                let hook=probe(()=>fiber.memoizedState);
                for (let j=0; hook && j<32; j++,hook=probe(()=>hook.next)) {
                  const value=probe(()=>hook.memoizedState);
                  probe(()=>bind(value?.current));
                  probe(()=>bind(value));
                }
              }
              let dep=probe(()=>fiber.dependencies?.firstContext);
              for (let j=0; dep && j<16; j++,dep=probe(()=>dep.next)) {
                const ctx=probe(()=>dep.memoizedValue);
                probe(()=>bind(Array.isArray(ctx) ? ctx[0] : ctx));
                if (slate) probe(()=>bind(ctx?.editor));
              }
            }
          }
