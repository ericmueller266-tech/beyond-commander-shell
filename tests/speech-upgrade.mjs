import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const {TranscriptionRuntime,runProcess}=await import(pathToFileURL(path.resolve(process.argv[2],'src/transcription-runtime.js')));
const root=await fs.mkdtemp(path.join(os.tmpdir(),'speech-upgrade-'));
const dest=path.join(root,'runtime-v1'), stage=path.join(root,'candidate');
const files={whisper:'whisper-cli.exe',ffmpeg:'ffmpeg.exe',model:'model.bin'};
async function fixture(folder,version){
  await fs.mkdir(folder);
  await fs.writeFile(path.join(folder,'ready.json'),JSON.stringify(files));
  for(const name of [...Object.values(files),'whisper.dll','ggml.dll','ggml-base.dll'])
    await fs.writeFile(path.join(folder,name),version);
}
try{
  await fixture(dest,'old');
  await fixture(stage,'broken');
  let probes=0;
  const runtime=new TranscriptionRuntime(root,{bundledRoot:'',probe:async file=>{
    probes++;
    if(await fs.readFile(file,'utf8')==='broken')throw Error('0xC0000135');
  }});
  assert.equal((await runtime.install()).ready,true);
  assert.equal(probes,2);
  await assert.rejects(runtime.replaceRuntime(stage,dest),/0xC0000135/);
  assert.equal(await fs.readFile(path.join(dest,files.model),'utf8'),'old');
  assert.equal((await runtime.view()).ready,true);
  await fs.rename(dest,dest+'.previous');
  assert.equal((await runtime.view()).ready,true);
  await fs.rename(dest+'.previous',dest);
  runtime.probedKey='';
  runtime.probe=async()=>{throw Error('0xC0000135')};
  await assert.rejects(runtime.install(),/0xC0000135/);
  await fs.unlink(path.join(dest,'ggml.dll'));
  assert.match((await runtime.view()).error,/ggml\.dll/);
  if(process.platform==='win32'){
    for(const code of ['0xC0000135','0xC000007B']){
      await assert.rejects(runProcess(process.execPath,['-e','process.exit('+code+'|0)'],{cwd:root}),new RegExp(code));
    }
  }
  console.log('PASS speech reuse, post-install rollback, interrupted replacement, missing DLL and Windows exit codes');
}finally{await fs.rm(root,{recursive:true,force:true});}
