const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'../payload/resources/app/patch/contentscript/wbx-media-draft.js'),'utf8');

for (const gif of [true,false]) test('WhatsApp verifies its own draft for ' + (gif?'GIF documents':'videos'), async () => {
  let delivered=false,guard=true,listener,menuClicks=0;
  class Input {}
  const field=Object.assign(new Input(),{type:'file',accept:gif?'*':'video/mp4',hasAttribute:()=>false,dispatchEvent(e){assert.equal(e.type,'change');assert.equal(this.files[0],file);delivered=true;}});
  const visible={getClientRects:()=>[{}],closest:()=>null};
  const proof=Object.assign({},visible,{childElementCount:0,textContent:gif?'clip.gif':'',currentSrc:gif?'':'blob:test',src:gif?'':'blob:test'});
  const menu={...visible,getAttribute:()=>gif?'Document':'Photos & videos',click(){menuClicks++;listener({target:field,preventDefault(){}});}};
  const panel={closest:()=>null,querySelectorAll(sel){if(sel.includes('aria-label^="Send '))return delivered?[visible]:[];if(sel.includes('button')||sel.includes('role="button"'))return [];if(!delivered)return [];if(sel.includes('video'))return gif?[]:[proof];return [proof];}};
  const doc={querySelectorAll:sel=>sel.includes('menuitem')?[menu]:[panel],addEventListener(k,fn){listener=fn;},removeEventListener(){listener=null;}};
  const attach=Object.assign({...visible},{getAttribute:k=>k==='aria-label'?(gif?'Attach':'附加'):'',textContent:'',click(){menuClicks++;}});
  const footer={querySelectorAll:sel=>sel.includes('button')?[attach]:[],querySelector:()=>attach};
  const main={isConnected:true,closest:()=>null,querySelectorAll:()=>[]};
  const editor={closest:sel=>sel==='footer'?footer:main};
  const file={name:gif?'clip.gif':'clip.mp4',type:gif?'image/gif':'video/mp4'};
  const entry='globalThis.openBeyondMediaDraft=function(options){';
  const ctx=vm.createContext({document:doc,HTMLInputElement:Input,Event,DataTransfer:class{files=[];items={add:f=>this.files.push(f)};},setTimeout,clearTimeout});
  vm.runInContext(source.replace(entry,'globalThis.attachTest=attachWhatsApp;'+entry),ctx);
  const opts={current:()=>guard,resolveEditor:()=>editor};
  guard=false;await assert.rejects(ctx.attachTest(file,opts));assert.equal(menuClicks,0);
  guard=true;const message=await ctx.attachTest(file,opts);assert.match(message,/WhatsApp/);assert.equal(menuClicks,1);assert.equal(delivered,true);assert.equal(listener,null);
});

// WhatsApp 网页版：发 .gif 文件只会变成“文件”消息，所以 GIF 改为短视频 + 打开 WhatsApp 预览里的 GIF 开关。
for (const kind of ['toggle','already-on','missing']) test('WhatsApp GIF switch: ' + kind, async () => {
  const attrs={'aria-label':'GIF','aria-pressed':kind==='already-on'?'true':'false'};
  let clicks=0;
  const toggle={getClientRects:()=>[{}],childElementCount:0,textContent:'',getAttribute:k=>attrs[k]??null,querySelectorAll:()=>[],
    closest:sel=>sel.includes('role="dialog"')&&!sel.includes('#ct-ui')?{}:null,click(){clicks++;attrs['aria-pressed']='true';}};
  const other={...toggle,getAttribute:k=>k==='aria-label'?'Send':null,click(){throw Error('wrong button');}};
  const region={querySelectorAll:()=>kind==='missing'?[other]:[other,toggle]};
  const doc={querySelectorAll:sel=>sel.includes('role="dialog"')?[region]:[]};
  const entry='globalThis.openBeyondMediaDraft=function(options){';
  const ctx=vm.createContext({document:doc,setTimeout,clearTimeout});
  vm.runInContext(source.replace(entry,'globalThis.gifTest=switchWhatsAppGif;'+entry),ctx);
  const message=await ctx.gifTest({cancelled:()=>false});
  if(kind==='missing'){assert.match(message,/没有 GIF 开关/);assert.equal(clicks,0);}
  else {assert.match(message,/GIF 已加入/);assert.equal(clicks,kind==='toggle'?1:0);}
});

// “作为 GIF”：.gif 走“照片和视频”（WhatsApp 会转成真正的 GIF），不能走“文档”
test('WhatsApp GIF goes through Photos & videos, not Document', async () => {
  let delivered=false,listener,menuLabel='';
  class Input {}
  const file={name:'clip.gif',type:'image/gif'};
  const field=Object.assign(new Input(),{type:'file',accept:'image/*,video/mp4,video/3gpp,video/quicktime',hasAttribute:()=>false,dispatchEvent(){delivered=true;}});
  const visible={getClientRects:()=>[{}],closest:()=>null};
  const proof=Object.assign({},visible,{childElementCount:0,textContent:'',currentSrc:'blob:gif',src:'blob:gif'});
  const photos={...visible,getAttribute:()=>'照片和视频',textContent:'照片和视频',click(){menuLabel='photos';listener({target:field,preventDefault(){}});}};
  const docs={...visible,getAttribute:()=>'文档',textContent:'文档',click(){menuLabel='document';}};
  const panel={closest:()=>null,querySelectorAll(sel){if(sel.includes('aria-label^="Send '))return delivered?[visible]:[];if(!delivered)return [];if(sel.includes('img'))return [proof];return [];}};
  const doc={querySelectorAll:sel=>sel.includes('menuitem')?[docs,photos]:sel.includes('role="dialog"')?[panel]:[],addEventListener(k,fn){listener=fn;},removeEventListener(){listener=null;}};
  const attach=Object.assign({...visible},{getAttribute:k=>k==='aria-label'?'附加':'',textContent:'',click(){}});
  const footer={querySelectorAll:sel=>sel.includes('button')?[attach]:[],querySelector:()=>attach};
  const main={isConnected:true,closest:()=>null,querySelectorAll:()=>[]};
  const editor={closest:sel=>sel==='footer'?footer:main};
  const entry='globalThis.openBeyondMediaDraft=function(options){';
  const ctx=vm.createContext({document:doc,HTMLInputElement:Input,Event,DataTransfer:class{files=[];items={add:f=>this.files.push(f)};},setTimeout,clearTimeout});
  vm.runInContext(source.replace(entry,'globalThis.attachTest=attachWhatsApp;'+entry),ctx);
  const message=await ctx.attachTest(file,{current:()=>true,resolveEditor:()=>editor,asGif:true,cancelled:()=>false});
  assert.equal(menuLabel,'photos');assert.equal(delivered,true);assert.match(message,/GIF 已加入/);
});
