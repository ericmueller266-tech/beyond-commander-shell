import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';

// The existing server owns HTTP origin checks. Redirect only idempotent service
// routes on its local listener. Never replay a request after handing it off.
const routes = new Map([
  ['POST /api/translate', 256*1024],
  ['POST /api/translation-diagnostic', 32*1024],
  ['GET /api/translation-models', 0],
  ['GET /api/weather', 0],
  ['GET /api/local-info', 0]
]);

export function panelServices(input, output) {
  const pending = new Map();
  let enabled = false, stopped = false;
  const unavailable = {error:'本地服务暂不可用，请稍后重试'};
  const lines = createInterface({ input, crlfDelay:Infinity });
  function stop() {
    if (stopped) return;
    stopped = true;
    enabled = false;
    for (const finish of pending.values()) finish(503, unavailable);
    lines.close();
  }
  function write(line) {
    if (!output.destroyed && output.writable) {
      try { output.write(line); return; } catch {}
    }
    stop();
  }
  lines.on('close', () => { if (enabled) stop(); });
  input.on('error',stop);
  output.on('error',stop);
  output.once('close',stop);
  lines.on('line', line => {
    if (line==='panel-ready-v1' && !stopped) { enabled=true; return; }
    const [id, status, payload] = line.split(' ');
    const finish = pending.get(id);
    if (!finish) return;
    try {
      if (!/^[245]\d\d$/.test(status)) throw Error();
      finish(Number(status), JSON.parse(Buffer.from(payload,'base64').toString('utf8')));
    } catch { finish(503, unavailable); }
  });
  // Private child-to-parent operation. No HTTP route or caller-supplied PID/path.
  handle.restoreLogin = async function(fallback) {
    if (!enabled) return fallback();
    if (pending.size>=32) throw Error('panel busy');
    await new Promise((resolve,reject)=>{
      const id=randomUUID();
      const timer=setTimeout(()=>{
        if (enabled && pending.has(id)) write('@panel-v1 '+id+' cancel\n');
        finish(503);
      },12000);
      function finish(status,body) {
        if (!pending.delete(id)) return;
        clearTimeout(timer);
        if (status===200 && body?.shown===true) resolve();
        else reject(Error('login window unavailable'));
      }
      pending.set(id,finish);
      write('@panel-v1 '+id+' restore-login  \n');
    });
  };
  return handle;
  async function handle(req,res,url,sendJson) {
    const key = req.method+' '+url.pathname;
    if (!enabled || !routes.has(key)) return false;
    if (res.destroyed || res.writableEnded) return true;
    const limit = routes.get(key);
    const path = url.pathname+url.search;
    if (Buffer.byteLength(path)>8192) { sendJson(res,400,unavailable); return true; }
    if (pending.size>=32) { sendJson(res,503,unavailable); return true; }
    const chunks=[];
    let size=0;
    if (req.method==='POST') {
      try {
        for await (const chunk of req) {
          size+=chunk.length;
          if (size>limit) break;
          chunks.push(chunk);
        }
      } catch {
        if (!res.destroyed && !res.writableEnded) sendJson(res,400,unavailable);
        return true;
      }
      if (res.destroyed) return true;
    }
    if (size>limit) {
      const error='内容超过单次保存容量，未保存，也未截断';
      if (url.pathname==='/api/translate') sendJson(res,400,{error,trail:[]});
      else sendJson(res,413,{error:'body-too-large',message:error});
      return true;
    }
    if (res.destroyed) return true;
    if (!enabled || pending.size>=32) { sendJson(res,503,unavailable); return true; }
    const id=randomUUID();
    function cancel() {
      if (enabled && pending.has(id)) write('@panel-v1 '+id+' cancel\n');
      finish(503,unavailable);
    }
    function finish(code,body) {
      if (!pending.delete(id)) return;
      clearTimeout(timer);
      res.off('close',cancel);
      if (!res.destroyed && !res.writableEnded) sendJson(res,code,body);
    }
    const timer=setTimeout(cancel,135000);
    pending.set(id,finish);
    res.once('close',cancel);
    write('@panel-v1 '+id+' '+req.method+' '+Buffer.from(path).toString('base64')+' '+Buffer.concat(chunks).toString('base64')+'\n');
    return true;
  };
}
