'use strict';
// Navigation state is saved off the input path. Critical settings keep the
// existing synchronous writer and invalidate any older background snapshot.
function createIdleConfigSaver({fs,path,file,serialize,onError=()=>{},onWritten=()=>{},delayMs=500}){
  let generation=0,pending=false,timer=null,running=null,serial=0;
  const clear=()=>{if(timer)clearTimeout(timer);timer=null;};
  async function write(){
    const token=generation,data=serialize(),suffix='.idle-'+process.pid+'-'+(++serial);
    const temp=file+suffix+'.tmp',backup=file+suffix+'.bak';let handle,hasBackup=false;
    try{
      handle=await fs.promises.open(temp,'w');await handle.writeFile(data,'utf8');await handle.sync();await handle.close();handle=null;
      if(token!==generation)return;
      try{await fs.promises.copyFile(file,backup);hasBackup=true;}catch(error){if(error.code!=='ENOENT')throw error;}
      // No await between the revision check and atomic rename. A later critical
      // save can never be overwritten by an already queued async rename.
      if(token!==generation)return;
      if(hasBackup)fs.renameSync(backup,file+'.bak');
      fs.renameSync(temp,file);
      try{onWritten();}catch{}
    }finally{
      if(handle)await handle.close().catch(()=>{});
      await Promise.all([temp,backup].map(p=>fs.promises.unlink(p).catch(()=>{})));
    }
  }
  function flush(){
    clear();if(running)return running;
    running=(async()=>{while(pending){pending=false;await write();}})().finally(()=>{running=null;});
    return running;
  }
  return {
    schedule(){generation++;pending=true;clear();timer=setTimeout(()=>{timer=null;flush().catch(onError);},delayMs);timer.unref?.();},
    cancel(){generation++;pending=false;clear();},
    flush,
  };
}
module.exports={createIdleConfigSaver};
