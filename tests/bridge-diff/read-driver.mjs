// Run original route bodies with synthetic per-account data only. No listener or Signal process.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [src, ops, output, root] = process.argv.slice(2);
const load = rel => import(pathToFileURL(path.join(src, rel)).href);
const {LocalNotesStore} = await load('src/notes-store.js');
const {ContactStore} = await load('src/contact-store.js');
const {notePreview} = await load('public/message-render.js');
const {readDiagnostic,readDiagnosticLabel} = await load('public/read-diagnostic.js');
const source = fs.readFileSync(path.join(src,'src/server.js'),'utf8');
function block(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end,i+start.length);
  if (i < 0 || j < 0) throw Error('server.js contract changed: '+start);
  return source.slice(i,j);
}
const routes = [
  block("if (pathname === '/api/build'",'// --- API ---'),
  block("if (pathname === '/api/workspace'", "if (pathname === '/api/translate'"),
  block("if (pathname === '/api/status'", "if (pathname === '/api/events'"),
  block("if (pathname === '/api/conversations' &&", 'const actionMatch'),
  block('const nicknameMatch', "if (nicknameMatch && req.method === 'POST')"),
  block('let m = pathname.match(/^\\/api\\/conversations\\/([^/]+)\\/note$',"if (m && req.method === 'POST')"),
  block('m = pathname.match(/^\\/api\\/conversations\\/([^/]+)\\/peek$', '// /api/attachments/')
].join('\n');
const contactStore = new ContactStore(path.join(root,'contacts'));
const notesStore = new LocalNotesStore(path.join(root,'legacy.json'),path.join(root,'notes'));
fs.mkdirSync(path.join(root,'contacts'),{recursive:true});
fs.writeFileSync(path.join(root,'contacts/account-id'),'fixture');
notesStore.set('a/b','x'.repeat(90)+' FindMe');
const LAN_AUTH = Symbol();
const handler = Function('deps', 'const {LAN_AUTH,contactStore,notesStore,notePreview,readDiagnostic,readDiagnosticLabel}=deps;'+
  'const CDP_PORT=9301, BUILD="test", SERVER_STARTED_AT="start", lan={view:()=>({local:true})}; let lastSend=null,lastRead=null;'+
  block('function sendJson(', 'function readBody(').split('\n}')[0]+'\n}\n'+
  'return async (req,res,url,bridge)=>{const pathname=url.pathname;\n'+routes+'\n}')(
  {LAN_AUTH,contactStore,notesStore,notePreview,readDiagnostic,readDiagnosticLabel});
const results=[];
for(const test of JSON.parse(fs.readFileSync(ops,'utf8'))){
  const calls=[];
  const call = name => async (...args)=>{
    calls.push([name,...args]);
    if(test.fail) throw Error('disconnected');
    return test.data;
  };
  const bridge = {status:test.state||'ready', desktopNetwork:{state:'connected'}, cdp:{isConnected:true},
    syncDiagnostics:()=>({pendingReads:0}),ping:call('ping'),getMessages:call('messages'),
    getNickname:call('nickname'), listConversations:call('list')};
  const result={calls,profile:null};
  const res={setHeader(k,v){if(k==='X-Commander-Profile')result.profile=v;},
    writeHead(status,h){result.status=status;result.cache=h['cache-control'];result.bytes=h['content-length'];},
    end(b){result.body=JSON.parse(b);}};
  await handler({method:'GET',[LAN_AUTH]:test.lan,headers:{'x-commander-profile':test.profile}},
    res,new URL(test.path,'http://127.0.0.1'),bridge);
  if(!result.status)throw Error('unhandled '+test.path);
  if(result.body.lastRead)result.body.lastRead.at='<time>';
  results.push(result);
}
fs.writeFileSync(output,JSON.stringify(results));
