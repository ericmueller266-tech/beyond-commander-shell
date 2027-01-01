const esbuild = require('esbuild');

const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#efeae2;font:16px system-ui}
#app{height:100vh}#main{position:fixed;inset:0 84px 0 230px}
header,footer{background:#f5f7f8;padding:12px}
footer{position:absolute;bottom:0;left:0;right:0}
.line{display:flex;gap:9px;align-items:center}
#entry{min-height:42px;white-space:pre-wrap;flex:1;min-width:0;background:white;border-radius:15px}
#media[role=dialog]{position:fixed;top:100px;left:80px;background:white;padding:15px;z-index:20}button{height:40px;width:40px;border-radius:50%;border:0;background:white}
#go{background:#087c63;color:white}p{margin:0}
</style><div id="app"><div id="side"><div id="pane-side"></div></div>
<main id="main"><header><span title="Alice">Alice</span></header>
<div id="message" data-id="false_123456789@c.us_ABC"></div>
<footer><div class="line"><button aria-label="Attach">+</button><button aria-label="Emoji" id="face">☺</button>
<div id="entry" role="textbox" contenteditable="true" aria-label="Message"></div>
<button aria-label="Voice message" id="mic"><span data-icon="ptt">♪</span></button>
<button hidden aria-label="Send" id="go"><span data-icon="send">➤</span></button></div></footer>
</main></div>`;

const bundle = (contents) => esbuild.buildSync({
  bundle: true, write: false, nodePaths: require.resolve.paths('esbuild'),
  stdin: { resolveDir: process.cwd(), contents },
}).outputFiles[0].text;

const lexical = bundle(`
  import {DecoratorNode,ParagraphNode,createEditor,$createParagraphNode,$createTextNode,$getRoot,$getSelection,CONTROLLED_TEXT_INSERTION_COMMAND,DELETE_CHARACTER_COMMAND,PASTE_COMMAND,COMMAND_PRIORITY_EDITOR} from 'lexical';
  const box=document.getElementById('entry');
  class ChatParagraph extends ParagraphNode {
    static getType(){return 'chat-paragraph';}
    static clone(node){return new ChatParagraph(node.__key);}
    exportJSON(){throw Error('export unavailable');}
  }
  class PickerEmoji extends DecoratorNode {
    static getType(){return 'emoji';}
    static clone(node){return new PickerEmoji(node.__key);}
    getTextContent(){return '😍';}
    createDOM(){
      const span=document.createElement('span'), img=document.createElement('img');
      img.alt=this.getTextContent();
      span.append(img);
      return span;
    }
    updateDOM(){return false;}
    decorate(){return null;}
    exportJSON(){return {...super.exportJSON(),emoji:this.getTextContent()};}
  }
  function createChatEditor(box){
    const editor=createEditor({namespace:'chat',nodes:[PickerEmoji,ChatParagraph],onError(e){throw e}});
    editor.setRootElement(box);
    editor.registerCommand(DELETE_CHARACTER_COMMAND,backwards=>{
      const selection=$getSelection();
      if(!selection || !window.handleDeletion)return false;
      selection.deleteCharacter(backwards);
      return true;
    },COMMAND_PRIORITY_EDITOR);
    editor.registerCommand(CONTROLLED_TEXT_INSERTION_COMMAND,event=>{
      const text = typeof event === "string" ? event : event.data;
      if (text == null || !$getSelection()) return false;
      $getSelection().insertText(text);
      return true;
    },COMMAND_PRIORITY_EDITOR);
    editor.registerCommand(PASTE_COMMAND,e=>{
      if (!e.clipboardData || !$getSelection()) return false;
      e.preventDefault();
      const text=e.clipboardData.getData('text/plain');
      if(window.flattenPaste){
        $getSelection().insertRawText(text.split(String.fromCharCode(10)).join(' '));
      }else if(window.paragraphPaste){
        $getRoot().clear().append(...text.split(String.fromCharCode(10)).map(line=>{
          const p=window.customParagraph?new ChatParagraph():$createParagraphNode();
          return line?p.append($createTextNode(line)):p;
        }));
      }else $getSelection().insertRawText(text);
      return true;
    },COMMAND_PRIORITY_EDITOR);
    return editor;
  }
  const editor=createChatEditor(box);
  window.mountCaption=(prefill='',withEmoji=true)=>{
    const caption=createChatEditor(document.querySelector('#caption'));
    if(prefill)caption.update(()=>{
      const p=$createParagraphNode().append($createTextNode(prefill));
      if(withEmoji)p.append(new PickerEmoji());
      $getRoot().clear().append(p);
      p.selectEnd();
    },{discrete:true});
    window.reverted=0;
    caption.registerUpdateListener(({editorState,prevEditorState})=>{
      if(window.restoreEmptyEdit && !editorState.read(()=>$getRoot().getTextContent()) && !window.reverted++){
        caption.setEditorState(prevEditorState);
      }
    });
    window.captionText=()=>caption.getEditorState().read(()=>$getRoot().getTextContent());
  };
  window.useParagraphs=()=>{
    window.paragraphPaste=true;
    // Simulate an unexportable custom node without replacing Lexical's model or DOM.
    Object.getPrototypeOf(editor.getEditorState()).toJSON=()=>{throw Error('export unavailable')};
  };
  window.draft=value=>editor.update(()=>{const root=$getRoot();root.clear();root.append($createParagraphNode().append($createTextNode(value)));},{discrete:true});
  window.pickImageEmoji=(prefix='')=>editor.update(()=>{
    const p=$createParagraphNode();
    if(prefix)p.append($createTextNode(prefix));
    p.append(new PickerEmoji());
    $getRoot().clear().append(p);
    p.selectEnd();
  },{discrete:true});
  window.bodyText=()=>editor.getEditorState().read(()=>$getRoot().getTextContent());
`);


async function mount(page){
  await page.addScriptTag({content: lexical});
  await page.evaluate(()=>{
    window.sent=[];window.edits=[];
    const el=document.querySelector('#entry'),go=document.querySelector('#go'),mic=document.querySelector('#mic');
    new MutationObserver(()=>{
      edits.push(el.textContent);
      go.hidden=!el.textContent;mic.hidden=!go.hidden;
    }).observe(el,{subtree:true,childList:true,characterData:true});
    go.onclick=()=>{sent.push(bodyText());draft('');};
    document.querySelector('#face').onclick=()=>{
      const p=document.createElement('div');
      p.dataset.testid='emoji-picker';p.innerHTML='<button>😂</button>';
      document.body.append(p);
      p.onclick=()=>{draft(bodyText()+'😂');p.remove();};
    };
  });
}
module.exports={html,mount};
