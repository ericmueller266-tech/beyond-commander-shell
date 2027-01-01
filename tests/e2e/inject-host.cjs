// 合成页面用 CDP 模拟宿主桥接。已打开的聊天页按 EnsureDocumentScripts 分别探测两个世界。
const {chromium}=require('playwright');
const fs=require('fs'),path=require('path');
const inj=path.resolve(process.argv[2]);
const ISO=fs.readFileSync(path.join(inj,'bundle-isolated.js'),'utf8'),MAIN=fs.readFileSync(path.join(inj,'bundle-main.js'),'utf8');
const store={};
let crmRevision=0;
let aliasRevision=0;
const aliasKey='bt:wa-lid-alias';
const revisionFor=keys=>keys?.length===1 && keys[0]===aliasKey ? 'aliases-'+aliasRevision : String(crmRevision);
const crmFields=['gm:crm:wa-crm-data','bt:crm:trash','bt:data:before-import'];
const hooks={};
// Paired benchmarks must use each side's reader protocol, including older
// releases which sent the full reader on every verification.
const sibling=path.resolve(inj,'../../../../../src/Core');
const core=fs.existsSync(path.join(sibling,'Core.R2_Inject.cs'))?sibling:path.resolve(__dirname,'../../src/Core');
const launcher=path.join(core,'Core.EditorReader.cs');
const invoke=fs.existsSync(launcher) && fs.readFileSync(launcher,'utf8').match(/const string InvokeEditorReader = "([^"]+)";/)[1];
const readerFile=path.join(core,'Core.DraftVerification.cs');
const readEditor=fs.readFileSync(fs.existsSync(readerFile)?readerFile:path.join(core,'Core.R2_Inject.cs'),'utf8')
  .match(/const string ReadSendEditor = """([\s\S]*?)""";/)[1];
async function attach(s, log, {isolated=true,main=true,earlyOnly=false,loseHello=false,editorContext,openChat=false,activity}={}){
  await s.send('Page.enable');
  await s.send('Fetch.enable',{patterns:[{urlPattern:'https://beyond-commander.invalid/*',requestStage:'Request'}]});
  s.on('Fetch.requestPaused',async e=>{const rel=new URL(e.request.url).pathname.slice(1)||'home.html';const f=path.join(inj,'..',rel);
    let body,code=200;try{body=fs.readFileSync(f);}catch{body=Buffer.from('nf');code=404;}
    const t={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[path.extname(f)]||'application/octet-stream';
    await s.send('Fetch.fulfillRequest',{requestId:e.requestId,responseCode:code,responseHeaders:[{name:'Content-Type',value:t}],body:body.toString('base64')}).catch(()=>{});});
  if(earlyOnly){
    const end=ISO.indexOf('/* end of early send lock */');
    if(end<=0)throw Error('missing early lock');
    await s.send('Page.addScriptToEvaluateOnNewDocument',{source:ISO.slice(0,end),worldName:'bt_patch',runImmediately:true});
    return;
  }
  if(isolated)await s.send('Page.addScriptToEvaluateOnNewDocument',{source:ISO,worldName:'bt_patch',runImmediately:!openChat});
  if(main)await s.send('Page.addScriptToEvaluateOnNewDocument',{source:MAIN,runImmediately:!openChat});
  if(openChat){
    const {frameTree}=await s.send('Page.getFrameTree');
    const {executionContextId}=await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const evaluate=async (expression,contextId)=>{
      const r=await s.send('Runtime.evaluate',{expression,contextId,returnByValue:true});
      if(r.exceptionDetails)throw Error('Current document injection failed');
      return r.result.value;
    };
    if(isolated && await evaluate('typeof __btPump',executionContextId)!=='function')await evaluate(ISO,executionContextId);
    if(main && !await evaluate("!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true}))"))await evaluate(MAIN);
  }
  if(!isolated)return;
  const contexts=new Set();
  const readers=new Map();
  async function prepare(ctx){
    const result=await s.send('Runtime.evaluate',{expression:'('+readEditor+')',returnByValue:false});
    const id=result.result.objectId;
    if(!id)return;
    if(contexts.has(ctx) && !readers.has(ctx))readers.set(ctx,id);
    else await s.send('Runtime.releaseObject',{objectId:id});
  }
  async function read(ctx,tag,mode){
    const objectId=readers.get(ctx);
    if(objectId){
      hooks.onReaderCall?.();
      return s.send('Runtime.callFunctionOn',{objectId,functionDeclaration:invoke,arguments:[{value:tag},{value:mode}],returnByValue:true});
    }
    return s.send('Runtime.evaluate',{contextId:editorContext?.(),expression:'('+readEditor+')('+JSON.stringify(tag)+','+JSON.stringify(mode)+')',returnByValue:true});
  }
  (async function pump(){
    for(;;){
      let ctx;
      try{const {frameTree}=await s.send('Page.getFrameTree');ctx=(await s.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'})).executionContextId;}
      catch(e){return;}
      contexts.add(ctx);
      let reconnect=false, registered=false, dropped=false;
      for(;;){
        let r;
        try{r=await s.send('Runtime.evaluate',{contextId:ctx,expression:`typeof __btPump==="function"?__btPump(${reconnect}):null`,awaitPromise:true,returnByValue:true});}
        catch(e){break;}
        if(r.exceptionDetails){log.push('pump exception '+r.exceptionDetails.text);break;}
        const msgs=r.result.value; if(msgs===null){await new Promise(r=>setTimeout(r,200));break;}
        reconnect=false;
        for(const m of msgs){
          // Simulate a new host connection after the old pump took the
          // only startup hello. The isolated translator keeps running.
          if(loseHello && m.op==='hello' && !dropped){
            dropped=reconnect=true;
            log.push('lost hello');
            continue;
          }
          if(m.op==='hello'){
            if(!registered && invoke && !editorContext && main)prepare(ctx).catch(()=>{});
            registered=true;
          }
          if(loseHello && !registered && ['checkDraft','verifyDraft'].includes(m.op)){
            await reply(ctx,m.id,false,'当前窗口发送保护未就绪');
            continue;
          }
          if(activity){
            // Count host work without retaining a draft, operation payload or response.
            activity.peak=Math.max(activity.peak,++activity.pending);
            activity.burst=Math.max(activity.burst,msgs.length);
            handle(m,ctx).catch(()=>{}).finally(()=>{activity.pending--;});
          }else handle(m,ctx).catch(()=>{});
        }
      }
      contexts.delete(ctx);
      const id=readers.get(ctx);
      readers.delete(ctx);
      if(id)await s.send('Runtime.releaseObject',{objectId:id}).catch(()=>{});
      await new Promise(r=>setTimeout(r,150));
    }
  })();
  async function reply(ctx,id,ok,v){if(!id)return;await s.send('Runtime.evaluate',{contextId:ctx,expression:`__btReply(${id},${ok},${JSON.stringify(v===undefined?null:v)})`}).catch(()=>{});}
  async function handle(m,ctx){
    log.push(m.op);
    try{
      let v;
      switch(m.op){
        case 'hello': return;
        case 'composerFont':
          if(Object.keys(m.data).length)throw Error('font request may not include chat content');
          v=hooks.composerFont?await hooks.composerFont():fs.readFileSync(path.resolve(__dirname,'../../frontend/fonts/Pictographs.woff2'),'base64');
          break;
        case 'verifyDraft': {
          if(m.data.text.length>12000){v='block';break;}
          const proof=m.data.requireModel && m.data.commitProof && ['inspect','send','confirmed'].includes(m.data.stage);
          const mode=proof?'committed':m.data.requireModel||['media','voice'].includes(m.data.stage)||m.data.stage!=='write'&&!MAIN?'media':'host';
          const check=await read(ctx,m.data.tag,mode);
          if(check.result.value!==m.data.text){
            await hooks.readFailure?.(check.result.value?.reason);
            if(check.result.value?.reason==='mismatch' && m.data.stage==='inspect' && m.data.allowClear &&
                !m.data.requireModel && MAIN && m.data.text){
              const visible=await read(ctx,m.data.tag,'visible');
              if(visible.result.value===m.data.text){v='clear-only';break;}
            }
            v='block';break;
          }
          if(m.data.stage==='inspect'){v=hooks.inspectDraft?await hooks.inspectDraft(m.data):proof?'committed':'match';break;}
          if(hooks.verifyDraft){v=await hooks.verifyDraft(m.data);break;}
        }
        case 'checkDraft': v=m.data.text.length>12000?'block':hooks.checkDraft?await hooks.checkDraft(m.data):
          (m.data.language==='zh-CN'||/\p{Script=Han}/u.test(m.data.text)?'review':'ok');break;
        case 'storage.get':
          v={};for(const k of m.data.all?Object.keys(store):m.data.keys)if(k in store)v[k]=store[k];
          if(m.data.withCrmRevision && !hooks.legacyStorage)v={snapshot:v,crmRevision:revisionFor(m.data.all ? null : m.data.keys)};
          if(hooks.afterStorageGet)await hooks.afterStorageGet(m.data);
          break;
        case 'storage.set': {
          if(hooks.beforeStorageSet)await hooks.beforeStorageSet(m.data.items);
          if('crmRevision' in m.data && m.data.crmRevision!==revisionFor(m.data.remove ? null : Object.keys(m.data.items)))throw Error('其他页面刚修改了客户资料，请重新核对后重试。');
          if(aliasKey in m.data.items)aliasRevision++;
          if(crmFields.some(k=>k in m.data.items || m.data.remove?.includes(k)))crmRevision++;
          const ch={};for(const [k,val] of Object.entries(m.data.items)){ch[k]={oldValue:store[k],newValue:val};store[k]=val;}
          for(const k of m.data.remove||[])if(k in store){ch[k]={oldValue:store[k]};delete store[k];}
          for(const c of contexts)s.send('Runtime.evaluate',{contextId:c,expression:`__btEvent("storage",${JSON.stringify(ch)})`}).catch(()=>{});break;}
        case 'storage.remove':
          if(m.data.keys.includes(aliasKey))aliasRevision++;
          if(m.data.keys.some(k=>k in store && crmFields.includes(k)))crmRevision++;
          for(const k of m.data.keys)delete store[k];break;
        case 'storage.keys': v=Object.keys(store);break;
        case 'storage.bytes': v=JSON.stringify(store).length;break;
        case 'fetch': if(hooks.fetch){v=await hooks.fetch(m.data);break;} v={status:200,statusText:'OK',headers:{'content-type':'application/json'},url:m.data.url,body:Buffer.from(JSON.stringify({proxied:m.data.url})).toString('base64')};break;
        case 'execMain': {const r=await s.send('Runtime.evaluate',{expression:`(${m.data.src}).apply(null,${JSON.stringify(m.data.args)})`,awaitPromise:true,returnByValue:true});v=r.result.value;break;}
        case 'dbg': v=await s.send(m.data.method,m.data.params);break;
        case 'workspace': if(hooks.workspace){v=await hooks.workspace(m.data);break;} throw Error('unknown op workspace');
        case 'notify': if(hooks.notify)await hooks.notify(m.data); v=true; break;
        default: if(hooks[m.op]){v=await hooks[m.op](m.data);break;} throw Error('unknown op '+m.op);
      }
      await reply(ctx,m.id,true,v);
    }catch(e){await reply(ctx,m.id,false,String(e.message||e));}
  }
}
module.exports={attach,store,hooks,readEditor};
