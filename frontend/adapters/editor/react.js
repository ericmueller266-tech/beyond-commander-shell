        // A DOM expando can still point at the previous commit. Walk back
        // down from HostRoot.current, including shared (bailed-out) subtrees.
        function committedPath(fiber) {
          // Reuse storage, never a decision or a node. A getter may re-enter
          // the reader, so a nested walk must get its own visit table.
          const visited=spareVisits || new WeakMap();
          spareVisits=null;
          try { return traceCommit(fiber,visited); }
          finally { spareVisits=visited; }
        }
        function traceCommit(fiber,visited) {
          const path=[], up={}, across={};
          for (; fiber; fiber=fiber.return) {
            if (path.length>=4096) return 'depth';
            if (visited.get(fiber)===up) return 'cycle';
            visited.set(fiber,up);
            path.push(fiber);
          }
          let parent=path.at(-1)?.stateNode?.current;
          if (!parent) {
            if (path.some(f=>f.alternate)) return 'fiber';
            return path;
          }
          // Bound total work across all sibling lists, not the position of
          // the composer in a long conversation. Detect cycles independently.
          let siblings=0;
          for (let i=path.length-1; i>=0; i--) {
            const expected=path[i];
            let node=i===path.length-1 ? parent : parent.child;
            while (node && node!==expected && node!==expected.alternate) {
              if (visited.get(node)===across) return 'cycle';
              if (siblings++>=65536) return 'siblings';
              visited.set(node,across);
              node=node.sibling;
            }
            if (!node) return 'fiber';
            path[i]=parent=node;
          }
          return path;
        }
        function react(p) {
          if (!p) return;
          probe(()=>bind(p.editor));
          probe(()=>bind(p.editorRef?.current));
          probe(()=>bind(p.view));
          probe(()=>bind(p.quill));
          probe(()=>{
            const value=p.value;
            if (Array.isArray(value)) bind(value[0]);
            else if (lexical || quill || slate) bind(value);
            if (slate && Array.isArray(value) && value.every(n=>n?.children)) add(blocks(value));
          });
          if (draft) probe(()=>{
            const state=p.editorState;
            if (typeof state?.getCurrentContent==='function') editors.add(state);
          });
        }
