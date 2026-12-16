'use strict';
const http = require('node:http');
const {once} = require('node:events');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const servers = [];
const counts = new Array(7).fill(0);
let overlap=false, active=0;
async function run() {
  try {
    for (let i=0;i<counts.length;i++) {
      const server=http.createServer((req,res)=>{
        assert.equal(req.url,'/api/status?light=1');
        counts[i]++;
        if (++active > 1) overlap=true;
        res.once('close',()=>active--);
        if (i===0) return;
        res.setHeader('Content-Type','application/json');
        if (i===4) return res.end('{bad');
        if (i===5) { res.writeHead(302,{Location:'/redirect'});return res.end(); }
        setTimeout(()=>res.end(JSON.stringify({cdpPort:i===3?9999:8001+i,lan:'abc',
          loginAvailable:i===2,status:i===2?'starting':'ready'})),i===1?70:5);
      });
      servers.push(server);
      server.listen(0,'127.0.0.1');
      await once(server,'listening');
    }
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',
      'tests/signal-status-batch.ps1',process.argv[2]],{timeout:30000,stdio:'inherit',windowsHide:true,
      env:{...process.env,BEYOND_MOCK_PORTS:servers.map(s=>s.address().port).join(',')}});
    const [code]=await once(child,'exit');
    assert.equal(code,0);
    assert.deepEqual(counts,new Array(7).fill(1));
    assert.ok(overlap,'status requests did not overlap');
  } finally { for (const s of servers) {s.close();s.closeAllConnections();} }
}
run().catch(err=>{console.error(err);process.exitCode=1;});
