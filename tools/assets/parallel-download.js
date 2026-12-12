// Installed in the top-level isolated world. Keep network requests on the browser's own route.
function installDownloads(host) {
  if (location.protocol !== 'https:') return;
  let busy=false;
  // 组装时保留分段 Blob；低内存设备将较大文件交给浏览器直接写盘。
  const lowMemory=(navigator.deviceMemory||4)<=4;
  const maxBytes=(lowMemory?64:128)*1024*1024;
  const allowed=/\.(?:zip|7z|rar|tar|gz|mp4|mov|mkv|webm|mp3|wav|flac|pdf|png|jpe?g|webp|iso)$/i;
  function save(url,name){
    const a=document.createElement('a');
    a.href=url;a.download=name;a.rel='noopener';a.referrerPolicy='no-referrer';a.click();
  }
  async function run(url,name,requestedName,referrerPolicy){
    // 回退时只有原链接显式请求下载、且探测确认是文件，才允许指定下载名。
    let confirmedFile=false;
    busy=true;
    const abort=new AbortController(),parts=new Map();
    let plan,bar,stop=false,completed=0;
    async function range(from,to,tag,total){
      const timer=setTimeout(()=>abort.abort(),tag?45000:4000);
      try {
        const headers={Range:'bytes='+from+'-'+to};
        if(tag)headers['If-Range']=tag;
        const response=await fetch(url,{headers,signal:abort.signal,credentials:'same-origin',mode:'same-origin',
          redirect:'manual',cache:'no-store',referrerPolicy});
        const get=k=>response.headers.get(k);
        const mime=(get('content-type')||'').split(';')[0].trim().toLowerCase();
        confirmedFile=response.ok && /^(?:audio|image|video)\/|^application\/(?:octet-stream|pdf|zip|gzip|x-zip-compressed|x-7z-compressed|x-tar|x-rar-compressed|vnd\.rar|x-iso9660-image)$/.test(mime);
        const etag=get('etag'),size=Number(get('content-range')?.split('/')[1]);
        if(!confirmedFile || response.status!==206 || !Number.isSafeInteger(size) || size<8388608 || size>maxBytes ||
          get('content-range')!=='bytes '+from+'-'+to+'/'+size ||
          Number(get('content-length'))!==to-from+1 ||
          !etag || !/^"[^"]+"$/.test(etag) || (tag && (etag!==tag||size!==total)) ||
          (get('content-encoding') && get('content-encoding')!=='identity') ||
          /^text\/|application\/(?:json|xml|javascript)/i.test(get('content-type')||'')) {
          abort.abort();throw Error('native');
        }
        const blob=await response.blob();
        if(blob.size!==to-from+1)throw Error('truncated');
        return {blob,size,etag};
      } finally { clearTimeout(timer); }
    }
    try {
      const {size,etag}=await range(0,0);
      plan=await host('download',{step:'start',size,lowMemory},3000);
      if(!plan?.token)throw Error('busy');
      const panel=document.createElement('div');
      panel.style.cssText='position:fixed;right:18px;bottom:18px;z-index:2147483647';
      const shadow=panel.attachShadow({mode:'closed'});
      const row=document.createElement('div');
      row.style.cssText='background:#13263e;color:white;border-radius:14px;padding:12px 16px;font:14px system-ui;box-shadow:0 3px 18px #0003';
      const label=document.createElement('span'); label.textContent='指挥舱 · 正在加速下载';
      const cancel=document.createElement('button');cancel.textContent='取消';
      cancel.style.cssText='margin-left:16px;color:white;background:transparent;border:0;cursor:pointer';
      cancel.onclick=()=>{stop=true;abort.abort();};
      row.append(label,cancel);shadow.append(row);document.documentElement.append(panel);bar=panel;
      async function worker(){
        let done;
        while(!abort.signal.aborted){
          const chunk=await host('download',{step:'next',token:plan.token,done},5000);
          if(!chunk)throw Error('expired');
          if(chunk.complete)return;
          const {from,to}=chunk;
          const {blob}=await range(from,to,etag,size);
          parts.set(from,blob);done=from;completed+=blob.size;
          label.textContent='指挥舱 · 加速下载 '+Math.floor(completed*100/size)+'%';
        }
        throw Error('stopped');
      }
      await Promise.all(Array.from({length:Math.min(lowMemory?2:4,plan.workers)},worker));
      let bytes=0;const ordered=[];
      for(const [offset,blob] of [...parts].sort((a,b)=>a[0]-b[0])){
        if(bytes!==offset)throw Error('gap');
        ordered.push(blob);bytes+=blob.size;
      }
      if(stop||bytes!==size||abort.signal.aborted)throw Error('incomplete');
      const link=URL.createObjectURL(new Blob(ordered,{type:'application/octet-stream'}));
      try{save(link,name);}finally{setTimeout(()=>URL.revokeObjectURL(link),10000);}
    }catch{
      abort.abort();
      if(!stop){
        const link=document.createElement('a');
        link.href=url;link.referrerPolicy=referrerPolicy;
        link.target='_self';
        if(confirmedFile && requestedName!==null)link.download=requestedName;
        link.click();
      }
    }finally{
      bar?.remove();parts.clear();busy=false;
      if(plan?.token)host('download',{step:'end',token:plan.token},3000).catch(()=>{});
    }
  }
  window.addEventListener('click',e=>{
    if(busy||!e.isTrusted||e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    const a=e.target.closest?.('a[href]');
    if(!a||a.hasAttribute('onclick')||a.hasAttribute('ping')||a.target&&a.target!=='_self')return;
    if(!(a instanceof HTMLAnchorElement))return;
    let url;
    try{url=new URL(a.href,location.href);}catch{return;}
    if(url.protocol!=='https:'||url.origin!==location.origin||url.search||url.hash||url.username||url.password)return;
    const filename=url.pathname.split('/').pop();
    if(!a.hasAttribute('download')&&!/\.(zip|7z|rar|tar|gz|iso)$/i.test(filename))return;
    let name;
    try{name=a.download||decodeURIComponent(filename);}catch{return;}
    if(!allowed.test(filename)||!allowed.test(name)||name.length>180||/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e]/.test(name))return;
    e.preventDefault();
    void run(url.href,name,a.getAttribute('download'),a.relList.contains('noreferrer')?'no-referrer':a.referrerPolicy);
  });
}
module.exports=installDownloads;
