        const lexical = el.hasAttribute('data-lexical-editor') || el.querySelector('[data-lexical-text]') || direct;
        const quill = el.matches('.ql-editor');
        const draft = el.matches('[data-contents],[data-block],[data-offset-key]') || el.querySelector('[data-block],[data-offset-key],[data-contents]') || probe(()=>props?.editorState?.getCurrentContent);
        const slate = el.matches('[data-slate-editor]');
        const prose = el.matches('.ProseMirror');
        function leaf(n) {
          if (n.type === 'linebreak' || n.type === 'hard_break' || n.type === 'hardBreak') {
            if (n.text && n.text!=='\n') invalid();
            return '\n';
          }
          if (/emoji/i.test(n.type)) {
            const values = [n.text,n.emoji,n.alt,n.unicode,n.attrs?.emoji,n.attrs?.alt].filter(v=>typeof v==='string' && v);
            if (new Set(values).size !== 1) invalid();
            return emoji(values[0]);
          }
          if (typeof n.text !== 'string') invalid();
          return n.text;
        }
        function tree(n) {
          const children = n.children ?? n.content;
          if (Array.isArray(children) && !/emoji/i.test(n.type)) {
            if (n.text || (!children.length && n.type && n.type!=='paragraph')) invalid();
            return children.map(tree).join('');
          }
          if (n.type === 'paragraph' && !children && prose) return '';
          return leaf(n);
        }
        const blocks = children => children.map(tree).join('\n');
        const editors = new Set();
        function bind(editor) {
          if (!editor) return;
          if (lexical && typeof editor.getEditorState==='function' &&
              typeof editor.getRootElement==='function' && editor.getRootElement()===el) editors.add(editor);
          if (quill && editor.root===el && (probe(()=>typeof editor.getText==='function') ||
              probe(()=>typeof editor.getContents==='function'))) editors.add(editor);
          if (slate && Array.isArray(editor.children)) editors.add(editor);
          if (prose && editor.dom === el && editor.state?.doc) editors.add(editor);
        }
