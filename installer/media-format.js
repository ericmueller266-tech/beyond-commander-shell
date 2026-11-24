import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {runProcess} from './transcription-runtime.js';

let converting = false;
async function encoder(runtime) {
  if (runtime.bundledRoot) {
    const executable = path.resolve(runtime.bundledRoot, '../media/ffmpeg.exe');
    try { await fs.access(executable); return executable; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const tools = await runtime.tools();
  if (!tools?.ffmpeg) throw Error('此电脑未安装媒体转换组件，请更新指挥舱或在 Signal 面板安装 FFmpeg。');
  return tools.ffmpeg;
}

// Count image descriptors, skipping color tables and compressed sub-blocks.
function hasMultipleFrames(bytes) {
  if (bytes.length < 13 || !['GIF87a','GIF89a'].includes(bytes.toString('ascii',0,6))) return false;
  const tableSize = flags => flags & 0x80 ? 3 * (2 << (flags & 7)) : 0;
  let offset = 13 + tableSize(bytes[10]), frames = 0;
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 0x2c) {
      if (offset + 9 >= bytes.length) return false;
      offset += 10 + tableSize(bytes[offset + 8]);
    } else if (marker === 0x21) {
      offset++;
    } else return false;
    let size;
    do {
      if (offset >= bytes.length) return false;
      size = bytes[offset++];
      offset += size;
    } while (size);
    if (marker === 0x2c && ++frames === 2) return true;
  }
  return false;
}

function checkAnimation(bytes) {
  if (!hasMultipleFrames(bytes)) throw Object.assign(Error('素材只有一帧或动图文件无效，请换一个素材。'),{mediaError:'not-animated'});
}

export async function formatMedia(file, format, runtime) {
  const gif = format === 'gif';
  if (!gif && format !== 'video') throw Error('请选择 GIF 或视频');
  const type = gif ? 'image/gif' : 'video/mp4';
  const fileName = gif ? 'clip.gif' : 'clip.mp4';
  if (file.contentType === type) {
    if (gif) checkAnimation(Buffer.from(file.base64,'base64'));
    return {...file,fileName};
  }
  if (converting) throw Object.assign(Error('正在准备另一份媒体，请稍后重试。'),{mediaError:'busy'});
  converting = true;
  let dir;
  try {
    const ffmpeg = await encoder(runtime);
    dir = await fs.mkdtemp(path.join(os.tmpdir(),'beyond-format-'));
    await fs.writeFile(path.join(dir,'source'),Buffer.from(file.base64,'base64'));
    const filters = gif ? ['-vf','fps=8,scale=320:320:force_original_aspect_ratio=decrease','-loop','0'] :
        ['-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart'];
    await runProcess(ffmpeg,['-nostdin','-loglevel','error','-threads','2','-filter_threads','1','-protocol_whitelist','file,pipe','-format_whitelist','gif,mov,matroska,webm,webp_pipe','-i','source','-map','0:v:0','-an',...filters,'-threads','2',fileName],{cwd:dir,timeout:90000});
    const result=path.join(dir,fileName),size=(await fs.stat(result)).size;
    if (!size || size>25*1024*1024) throw Object.assign(Error('转换结果超过大小限制'),{mediaError:'size'});
    const bytes=await fs.readFile(result);
    if (gif) checkAnimation(bytes);
    return {fileName,contentType:type,base64:bytes.toString('base64')};
  } finally { try { if (dir) await fs.rm(dir,{recursive:true,force:true}); } finally { converting=false; } }
}
