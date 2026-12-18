// Run original route bodies with synthetic per-account data only. No listener or Signal process.
import fs from 'node:fs';
import {Readable} from 'node:stream';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [src, ops, output, root] = process.argv.slice(2);
const load = rel => import(pathToFileURL(path.join(src, rel)).href);
const {LocalNotesStore} = await load('src/notes-store.js');
const {ContactStore} = await load('src/contact-store.js');
const {notePreview} = await load('public/message-render.js');
const {readDiagnostic,readDiagnosticLabel} = await load('public/read-diagnostic.js');
const {normalizeContactInput} = await load('public/new-chat.js');
const {normalizeNickname} = await load('public/nickname.js');
const {normalizeContactAction} = await load('public/contact-actions.js');
const {chineseProblem} = await load('public/han-guard.js');
const {voiceMetadata} = await load('public/voice-format.js');
const {findYouTubeUrl} = await load('src/youtube.js');
const {linkDevice,validateLinkAction} = await load('src/link-device.js');
const {parseVeniceCatalog} = await load('public/venice.js');
const source = fs.readFileSync(path.join(src,'src/server.js'),'utf8');
function block(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end,i+start.length);
  if (i < 0 || j < 0) throw Error('server.js contract changed: '+start);
  return source.slice(i,j);
}
const routes = [
  block("if (pathname === '/api/link-device'", "if (pathname === '/' &&"),
  block("if (pathname === '/api/translation-models'", "if (pathname === '/api/local-info'"),
  block("if (pathname === '/api/review-single-chinese'", "if(pathname==='/api/reconnect'"),
  block("if(pathname==='/api/reconnect'",'// Sharing administration'),
  block("if (pathname === '/api/conversations/new'", "if (pathname === '/api/conversations' &&"),
  block('const actionMatch', 'const nicknameMatch'),
  block("if (pathname === '/api/build'",'// --- API ---'),
  block("if (pathname === '/api/workspace'", "if (pathname === '/api/translate'"),
  block("if (pathname === '/api/status'", "if (pathname === '/api/events'"),
  block("if (pathname === '/api/conversations' &&", 'const actionMatch'),
  block('const nicknameMatch', 'm = pathname.match(/^\\/api\\/avatars'),
  block('// /api/conversations/:id/read','// POST /api/gif/key'),
  block("if (pathname === '/api/link-preview/warm'",'// /api/conversations/:id/read'),
  block('m = pathname.match(/^\\/api\\/conversations\\/([^/]+)\\/peek$', '// /api/attachments/')
].join('\n');
const contactStore = new ContactStore(path.join(root,'contacts'));
const notesStore = new LocalNotesStore(path.join(root,'legacy.json'),path.join(root,'notes'));
fs.mkdirSync(path.join(root,'contacts'),{recursive:true});
fs.writeFileSync(path.join(root,'contacts/account-id'),'fixture');
notesStore.set('a/b','x'.repeat(90)+' FindMe');
const LAN_AUTH = Symbol();
const handler = Function('deps', 'const {LAN_AUTH,contactStore,notesStore,notePreview,readDiagnostic,readDiagnosticLabel,normalizeContactInput,normalizeNickname,normalizeContactAction,chineseProblem,voiceMetadata,findYouTubeUrl}=deps;'+
  'const singleReviews={take:()=>false},recordSendResult=()=>{},manualHealthy=()=>true;'+
  block('const SEND_BODY_MAX','// In-flight fetches')+
  'const CDP_PORT=9301, BUILD="test", SERVER_STARTED_AT="start", lan={view:()=>({local:true})}; let lastSend=null,lastRead=null;'+
  block('function sendJson(', '// ---- avatar byte cache')+
  block('function bridgeError(', 'const handler = async')+
  'return async (req,res,url,bridge,broadcast,linkDevice,validateLinkAction,fetchVeniceCatalog)=>{const pathname=url.pathname;try{\n'+routes+'\n}catch(e){bridgeError(res,e)}}')(
  {LAN_AUTH,contactStore,notesStore,notePreview,readDiagnostic,readDiagnosticLabel,normalizeContactInput,normalizeNickname,normalizeContactAction,chineseProblem,voiceMetadata,findYouTubeUrl});
const results=[];
for(const test of JSON.parse(fs.readFileSync(ops,'utf8'))){
  const calls=[];
  const call = name => async (...args)=>{
    calls.push([name,...args]);
    if(test.fail) throw Error('disconnected');
    return test.data;
  };
  const bridge = {status:test.state||'ready', desktopNetwork:{state:'connected'}, cdp:{isConnected:true},
    sendText:call('send'),sendMedia:call('media'),deleteMessage:call('delete'),editMessage:call('edit'),warmLinkPreview:call('warm'),sendReaction:call('react'),
    syncDiagnostics:()=>({pendingReads:0}),ping:call('ping'),getMessages:call('messages'),
    getNickname:call('nickname'), listConversations:call('list'),recover:()=>calls.push(['recover']),
    setNote:call('setNote'),setContactAction:call('contact'),setNickname:call('setNickname'),
    newConversation:call('new'),markRead:call('read'),sendTyping:call('typing')};
  const result={calls,profile:null};
  const res={setHeader(k,v){if(k==='X-Commander-Profile')result.profile=v;},
    writeHead(status,h){result.status=status;result.cache=h['cache-control'];result.bytes=h['content-length'];},
    end(b){result.body=JSON.parse(b);}};
  const req=Object.assign(Readable.from([test.size ? Buffer.alloc(test.size) : Buffer.from(test.raw||'')]),{
    method:test.method||'GET',[LAN_AUTH]:test.lan,headers:{'x-commander-profile':test.profile}});
  bridge.cdp.evaluate=async ()=>{calls.push(['evaluate']);return test.data;};
  await handler(req,res,new URL(test.path,'http://127.0.0.1'),bridge,()=>calls.push(['changed']),
    linkDevice,validateLinkAction,async()=>parseVeniceCatalog(200,JSON.stringify(test.data)));
  if(!result.status)throw Error('unhandled '+test.path);
  if(result.body.lastRead)result.body.lastRead.at='<time>';
  results.push(result);
}
fs.writeFileSync(output,JSON.stringify(results));
