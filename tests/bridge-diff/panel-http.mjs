import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

async function reserve(port=0) {
  const server = createServer(socket => socket.destroy());
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  return server;
}

// Exercise the actual staged listener, never an installed account or a live debugger.
export async function checkListener(modulePath) {
  const root=mkdtempSync(join(tmpdir(),'bridge-http-'));
  const app=join(root,'app');
  let web,debug,child,exit;
  try {
    for (const file of ['package.json','src','public'])
      cpSync(resolve(modulePath,'../..',file),join(app,file),{recursive:true});
    debug=await reserve();
    // The companion LAN port is web+10000, including when LAN is disabled.
    for(let attempt=0;attempt<32;attempt++) {
      try { web=await reserve(20000+Math.floor(Math.random()*20000)); break; }
      catch(e) { if(!['EACCES','EADDRINUSE'].includes(e.code)) throw e; }
    }
    assert.ok(web,'no available test port');
    const port=web.address().port;
    const origin='http://127.0.0.1:'+port;
    await new Promise(done=>web.close(done));
    child=spawn(process.execPath,['src/server.js'],{
      cwd:app,windowsHide:true,stdio:['pipe','pipe','pipe'],
      env:{SystemRoot:process.env.SystemRoot,TEMP:root,TMP:root,PORT:String(port),
        SIGNAL_CDP_PORT:String(debug.address().port),BEYOND_PANEL_SERVICES:'1'}
    });
    exit=once(child,'exit');
    let diagnostics='';
    child.stderr.on('data',chunk=>{ if (diagnostics.length<1000) diagnostics+=chunk; });
    const lines=createInterface({input:child.stdout,crlfDelay:Infinity});
    let count=0;
    const ready=new Promise((ok,fail)=>{
      lines.on('line',line=>{
        if (line.includes('Signal web app  ->  '+origin)) ok();
        if (!line.startsWith('@panel-v1 ')) return;
        const [,id,method,path]=line.split(' ');
        count++;
        if (method==='POST' && Buffer.from(path,'base64').toString()==='/api/translate') {
          child.stdin.write(id+' 200 '+Buffer.from(JSON.stringify({text:'panel-ok'})).toString('base64')+'\n');
        }
      });
      lines.once('close',()=>fail(Error('bridge exited before listening '+diagnostics)));
    });
    child.stdin.write('panel-ready-v1\n');
    await ready;
    const send=async site=>fetch(origin+'/api/translate',{
      method:'POST',headers:{Origin:site,'Content-Type':'application/json'},body:'{',signal:AbortSignal.timeout(3000)
    });
    assert.equal((await send('https://example.invalid')).status,403);
    assert.equal(count,0);
    assert.deepEqual(await (await send(origin)).json(),{text:'panel-ok'});
    assert.equal(count,1);
    child.stdin.end();
    for (let i=0;i<20;i++) {
      await new Promise(done=>setTimeout(done,25));
      const result=await send(origin);
      if (result.status===400) {
        assert.equal((await result.json()).error,'invalid JSON');
        return;
      }
    }
    assert.fail('Node fallback did not resume');
  } finally {
    if (child && child.exitCode===null) child.kill();
    if (exit) await exit;
    if (web?.listening) web.close();
    debug?.close();
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}
