import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [src,input,out,root]=process.argv.slice(2);
const {TranscriptionService,transcriptionKey}=await import(pathToFileURL(path.join(src,'src/transcription.js')).href);
const source=async (conversationId,messageId,index)=>({ok:true,conversationId,messageId,index,fingerprint:'fixture',ephemeral:false});
const service=new TranscriptionService({root,account:'9001',source});
const args=['test','msg',0];
fs.writeFileSync(out, JSON.stringify([transcriptionKey('9001',...args),await service.read(...args),await service.clear(...args)]));
