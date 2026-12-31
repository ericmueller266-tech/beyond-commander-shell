const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src=fs.readFileSync(path.join(__dirname,'../payload/resources/app/patch/contentscript/wbx-translate.js'),'utf8');
const code=src.slice(src.indexOf('    function pageComposer()'),src.indexOf('    function showHealth('));
test('self chat banners, sidebar rows, search fields, images and dates cannot trigger translation warnings',()=>{
 const body={closest:()=>null},row={querySelector:()=>body};let rows=[],content='Today',search=true;
 const pane={querySelectorAll(sel){assert.doesNotMatch(sel,/role="row"/);return rows;}};
 const field={closest:sel=>sel==='#main'?pane:null,getAttribute:k=>k==='aria-label'&&search?'Search':''};
 const ctx=vm.createContext({WA:true,visibleEl:()=>true,onScreen:()=>true,original:()=>content,UI_LABEL:/^Today$/,document:{querySelectorAll:()=>[field]}});
 vm.runInContext(require('../tools/frontend-source.cjs').staticSource('adapters/whatsapp.js')+'\nconst messageRules=whatsapp().messages();\n'+code,ctx);assert.equal(ctx.pageComposer(),null);search=false;assert.equal(ctx.pageComposer(),field);
 assert.equal(ctx.pageLooksLikeThread(field),false);rows=[row];assert.equal(ctx.pageLooksLikeThread(field),false);
 content='';assert.equal(ctx.pageLooksLikeThread(field),false);content='A real message';assert.equal(ctx.pageLooksLikeThread(field),true);
});
