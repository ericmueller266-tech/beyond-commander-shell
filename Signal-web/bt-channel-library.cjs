'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const BUILTINS=new Set(['openai','anthropic','gemini','deepl','groq','openrouter','deepseek','together','fireworks','mistral','cohere','venice']);
const validId=id=>typeof id==='string'&&(BUILTINS.has(id)||/^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
function failure(message,status=400){const e=new Error(message);e.status=status;return e;}
function text(value,max,label,empty=true){if(typeof value!=='string'||value.length>max||/[\u0000-\u001f\u007f]/u.test(value)||(!empty&&!value.trim()))throw failure(label+'格式不正确');return value.trim();}
function profile(id,value){
 if(!validId(id)||!value||typeof value!=='object'||Array.isArray(value))throw failure('通道标识或配置无效');
 const custom=id.startsWith('custom:'),out={name:text(value.name||(id==='venice'?'Venice AI（威尼斯）':''),60,'名称'),key:text(value.key||'',4096,'密钥'),model:text(value.model||'',200,'模型'),apiFormat:value.apiFormat||'chat',baseUrl:custom?text(value.baseUrl||'',2048,'接口地址',false):'',addressMode:value.addressMode||'auto',authMode:value.authMode||'auto'};
 if(out.model&&/\s/u.test(out.model))throw failure('模型 ID 不能包含空格');
 if(!(custom?['chat','responses','anthropic','gemini']:id==='openai'?['chat','responses']:['chat']).includes(out.apiFormat))throw failure('通道协议无效');
 if(!['auto','full'].includes(out.addressMode)||!['auto','none','bearer','api-key','x-api-key','x-goog-api-key'].includes(out.authMode))throw failure('认证或地址类型无效');
 if(custom){let u;try{u=new URL(out.baseUrl);}catch{throw failure('接口地址无效');}if(u.protocol!=='https:'||u.username||u.password||u.hash||!u.hostname.includes('.')||/^(localhost|.*\.(local|lan|internal))$/i.test(u.hostname)||/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':'))throw failure('自定义地址须为公网域名 HTTPS');for(const [k,v]of u.searchParams)if(k!=='api-version'||!/^[-\w.]{1,100}$/.test(v))throw failure('接口查询参数仅支持 api-version');}
 return out;
}
const VENICE_DISK_ID='custom:9bc76618-58d8-4a58-a6a7-c4187f542379';
function libraryFromDisk(value){if(!Array.isArray(value?.items))return value;return {...value,items:value.items.map(row=>row?.id===VENICE_DISK_ID&&row.profile?.baseUrl==='https://api.venice.ai/api/v1'&&row.profile?.apiFormat==='chat'?{...row,id:'venice',profile:{...row.profile,baseUrl:'',addressMode:'auto',authMode:'auto'}}:row)};}
function libraryToDisk(value){const items=value.items.map(row=>row.id==='venice'?{...row,id:VENICE_DISK_ID,profile:{...row.profile,name:row.profile.name||'Venice AI（威尼斯）',baseUrl:'https://api.venice.ai/api/v1',addressMode:'auto',authMode:'bearer'}}:row);if(new Set(items.map(row=>row.id)).size!==items.length)throw failure('Venice 兼容通道标识已被其他配置占用，原数据保留',409);return {...value,items};}
function normalize(value){
 if(!value||value.version!==1||!Number.isSafeInteger(value.revision)||value.revision<0||!Array.isArray(value.items)||value.items.length>200)throw failure('统一通道库格式异常，已停止写入，请保留原文件',409);
 const ids=new Set(),items=value.items.map(row=>{if(!row||!validId(row.id)||ids.has(row.id)||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>value.revision)throw failure('统一通道库条目异常，已停止写入',409);ids.add(row.id);return{id:row.id,revision:row.revision,profile:profile(row.id,row.profile)};});
 const out={version:1,revision:value.revision,items};if(Buffer.byteLength(JSON.stringify(out))>2*1024*1024)throw failure('统一通道库超过 2 MB');return out;
}
function read(file){if(!fs.existsSync(file))return{version:1,revision:0,items:[]};if(fs.statSync(file).size>2*1024*1024)throw failure('统一通道库文件过大，未覆盖',409);let data;try{data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{throw failure('统一通道库无法读取，未覆盖，请保留原文件',409);}return normalize(libraryFromDisk(data));}
function validateRequest(request){if(!request||typeof request!=='object'||Array.isArray(request)||!['read','status','mutate'].includes(request.op))throw failure('统一库操作无效');if(Buffer.byteLength(JSON.stringify(request))>2*1024*1024)throw failure('保存内容过大',413);if(request.op!=='mutate')return;const ids=new Set();if(!Array.isArray(request.changes)||request.changes.length<1||request.changes.length>200)throw failure('请选择需要保存的通道');for(const c of request.changes){if(!c||!validId(c.id)||ids.has(c.id)||!Number.isSafeInteger(c.baseRevision)||c.baseRevision<0)throw failure('保存条目标识无效');ids.add(c.id);if(c.profile!==null)profile(c.id,c.profile);}}
async function execute(file,request,{beforeWrite}={}){
 validateRequest(request);if(request.op!=='mutate'){const data=read(file);return request.op==='status'?{version:data.version,revision:data.revision,count:data.items.length}:data;}
 fs.mkdirSync(path.dirname(file),{recursive:true});const lock=file+'.lock';let owned=false;
 for(let i=0;i<20;i++){try{fs.mkdirSync(lock);fs.writeFileSync(path.join(lock,'owner.json'),JSON.stringify({pid:process.pid,time:Date.now()}));owned=true;break;}catch(e){if(e.code!=='EEXIST')throw e;try{const owner=JSON.parse(fs.readFileSync(path.join(lock,'owner.json')));if(Date.now()-owner.time>120000){try{process.kill(owner.pid,0);}catch(dead){if(dead.code==='ESRCH'){fs.rmSync(lock,{recursive:true,force:true});continue;}}}}catch{}await new Promise(r=>setTimeout(r,100));}}
 if(!owned)throw failure('统一通道库正在保存，请稍后重试',423);
 let temp;try{const old=read(file),items=new Map(old.items.map(row=>[row.id,row]));for(const c of request.changes){if((items.get(c.id)?.revision||0)!==c.baseRevision)throw failure('这个通道已在其他窗口修改，请重新载入后再保存',409);}
  const revision=old.revision+1;if(!Number.isSafeInteger(revision))throw failure('版本编号已超出范围');for(const c of request.changes){if(c.profile===null)items.delete(c.id);else items.set(c.id,{id:c.id,revision,profile:profile(c.id,c.profile)});}
  const next=normalize({version:1,revision,items:[...items.values()]});temp=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temp,JSON.stringify(normalize(libraryToDisk(next)),null,2)+'\n',{mode:0o600,flag:'wx'});const fd=fs.openSync(temp,'r+');try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}if(beforeWrite)beforeWrite();if(fs.existsSync(file))fs.copyFileSync(file,file+'.last-good');fs.renameSync(temp,file);temp=null;return next;
 }finally{if(temp)fs.rmSync(temp,{force:true});fs.rmSync(lock,{recursive:true,force:true});}
}
module.exports={validId,profile,normalize,read,execute};
if(require.main===module){let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{input+=chunk;if(Buffer.byteLength(input)>2*1024*1024){console.log(JSON.stringify({ok:false,status:413,error:'请求过大'}));process.exit(0);}});process.stdin.on('end',async()=>{try{if(!process.argv[2]||!path.isAbsolute(process.argv[2]))throw failure('统一库路径无效');const value=await execute(process.argv[2],JSON.parse(input));console.log(JSON.stringify({ok:true,value}));}catch(e){console.log(JSON.stringify({ok:false,status:e.status||500,error:e.status?e.message:'统一通道库保存失败，原数据保留'}));}});}
