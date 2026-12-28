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
  let opened=0;
  const doc={querySelectorAll:sel=>sel.includes('menuitem')?(opened?[menu]:[]):[panel],addEventListener(k,fn){listener=fn;},removeEventListener(){listener=null;}};
  const attach=Object.assign({...visible},{getAttribute:k=>k==='aria-label'?(gif?'Attach':'附加'):'',querySelectorAll:()=>[],textContent:'',click(){opened++;}});
  const footer={querySelectorAll:sel=>sel.includes('button')?[attach]:[],querySelector:()=>attach};
  const main={isConnected:true,closest:()=>null,querySelectorAll:()=>[]};
  const editor={closest:sel=>sel==='footer'?footer:main};
  const file={name:gif?'clip.gif':'clip.mp4',type:gif?'image/gif':'video/mp4'};
  const entry='globalThis.openBeyondMediaDraft=function(options){';
  const ctx=vm.createContext({document:doc,getComputedStyle:()=>({visibility:'visible'}),HTMLInputElement:Input,Event,DataTransfer:class{files=[];items={add:f=>this.files.push(f)};},setTimeout,clearTimeout});
  vm.runInContext(source.replace(entry,'globalThis.attachTest=attachWhatsApp;'+entry),ctx);
  const opts={current:()=>guard,resolveEditor:()=>editor};
  guard=false;await assert.rejects(ctx.attachTest(file,opts));assert.equal(menuClicks,0);
  guard=true;const message=await ctx.attachTest(file,opts);assert.match(message,/WhatsApp/);assert.equal(menuClicks,1);assert.equal(delivered,true);assert.equal(listener,null);
  assert.equal(opened,1);
});

// WhatsApp 网页版不能把 .gif 发成动图（会变成静态图）：媒体栏在 WhatsApp 只给“视频”。GIF 只给 Messenger、Facebook、Google Voice。
test('media drawer offers GIF only where the site keeps it animated', () => {
  assert.match(source, /const gifOk=\['www\.messenger\.com','www\.facebook\.com','voice\.google\.com'\]\.includes\(location\.hostname\);/);
  assert.match(source, /gifOk\?\[\['gif','作为 GIF 加入草稿'\],\['video','作为视频加入草稿'\]\]:\[\['video','作为视频加入草稿'\]\]/);
});
