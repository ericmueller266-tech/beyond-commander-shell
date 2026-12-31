          let readable=0;
          for (const editor of editors) probe(()=>{
            if (lexical) {
              const state = editor.getEditorState();
              // Custom emoji nodes can reject JSON export. Only use the
              // committed root inside its own read scope, never DOM text.
              const json = probe(()=>state.toJSON());
              if (json) add(blocks(json.root.children));
              else add(state.read(()=>{
                const root=state._nodeMap.get('root'), text=root.getTextContent();
                const nodes=root.getChildren?.();
                // Lexical separates blocks with two newlines. A custom block
                // counts as a paragraph only when the editor binds its key
                // to the corresponding direct <p>. Keep breaks inside it.
                if (!Array.isArray(nodes) || nodes.length<2 ||
                    !nodes.every((n,i)=>n.isInline?.()===false && (n.getType?.()==='paragraph' ||
                      el.childNodes.length===nodes.length && el.childNodes[i].nodeName==='P' &&
                      probe(()=>editor.getElementByKey(n.getKey()))===el.childNodes[i]))) return text;
                const lines=nodes.map(n=>n.getTextContent());
                if (lines.some(s=>typeof s!=='string') || lines.join('\n\n')!==text) invalid('mismatch');
                return lines.join('\n');
              }));
            } else if (quill) {
              // Quill getText omits embeds. Delta retains their positions.
              const text=probe(()=>editor.getText());
              const delta=probe(()=>{
                const ops=editor.getContents?.().ops;
                if (!ops) return;
                const plain=ops.map(o=>typeof o.insert==='string'?o.insert:'').join('');
                if (typeof text==='string' && normalize(text)!==normalize(plain)) invalid('mismatch');
                return ops.map(({insert})=>{
                  if (typeof insert === 'string') return insert;
                  if (Object.keys(insert).length !== 1 || !insert.emoji) invalid();
                  return emoji(insert.emoji.value ?? insert.emoji);
                }).join('');
              });
              if (typeof delta==='string') add(delta);
              else if (typeof text==='string') add(text);
              else return;
            } else if (draft) add(editor.getCurrentContent().getPlainText('\n'));
            else if (slate) add(blocks(editor.children));
            else if (prose) add(blocks(editor.state.doc.toJSON().content ?? []));
            readable++;
          });
          if (readable>1) invalid('ambiguous');
          if ((mode==='media' || commitProof) && !matched) invalid('unavailable');
        } else {
          const children=probe(()=>props?.children);
          if (typeof children==='string') add(children);
        }
        const value=probe(()=>props?.value);
        if (typeof value==='string') add(value);
