import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {runProcess} from './transcription-runtime.js';

let converting = false;
async function encoder(runtime) {
  if (runtime.bundledRoot) {
    // 安装包自带的精简版 FFmpeg（Signal-web\bundled\media\ffmpeg.exe）
    const executable = path.resolve(runtime.bundledRoot, '../media/ffmpeg.exe');
    try { await fs.access(executable); return executable; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const tools = await runtime.tools();
  if (!tools?.ffmpeg) throw Object.assign(Error('此电脑未安装媒体转换组件，请更新指挥舱。'),{mediaError:'no-encoder'});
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

// 裁剪片段：{start, end}（秒）。GIF 最长 15 秒、视频最长 60 秒；不合法就报错，不悄悄改
export const CLIP_LIMIT = {gif: 15, video: 60};
export function normalizeClip(clip, format) {
  if (clip == null || (clip.start == null && clip.end == null)) return null;
  const start = Number(clip.start), end = Number(clip.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start + 0.2 || end > 3600)
    throw Object.assign(Error('裁剪范围无效'),{mediaError:'bad-clip'});
  if (end - start > CLIP_LIMIT[format === 'gif' ? 'gif' : 'video'] + 0.01)
    throw Object.assign(Error(format === 'gif' ? 'GIF 最长 15 秒，请缩短片段' : '视频片段最长 60 秒'),{mediaError:'clip-too-long'});
  return {start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100};
}

// GIF：调色板两遍法（比直接转清楚得多、文件也小）；宽度 360、每秒 12 帧，弱电脑也转得动
const GIF_FILTER = 'fps=12,scale=360:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4';
const VIDEO_SCALE = 'scale=trunc(min(iw\\,1280)/2)*2:-2';

export async function formatMedia(file, format, runtime, clipInput = null) {
  const gif = format === 'gif';
  if (!gif && format !== 'video') throw Error('请选择 GIF 或视频');
  const clip = normalizeClip(clipInput, format);
  const type = gif ? 'image/gif' : 'video/mp4';
  const fileName = gif ? 'clip.gif' : 'clip.mp4';
  if (file.contentType === type && !clip) {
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
    const input = ['-nostdin','-loglevel','error','-threads','2','-filter_threads','1','-protocol_whitelist','file,pipe',
      '-format_whitelist','gif,mov,matroska,webm,webp_pipe','-i','source',
      ...(clip ? ['-ss',String(clip.start),'-t',String(Math.round((clip.end - clip.start) * 100) / 100)] : []),
      '-an'];
    const run = async args => {
      try { return await runProcess(ffmpeg,[...input,...args,'-threads','2','-y',fileName],{cwd:dir,timeout:120000}); }
      catch (error) {
        // 界面仍显示最后一行。命令参数和 stderr 可能带有私人文件名，不写入日志。
        const reason = String(error.diagnostic || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean).pop() || '';
        if (reason) console.error('[media-format] ffmpeg failed, diagnostic length:', String(error.diagnostic).length);
        throw Object.assign(Error('媒体转换失败' + (reason ? '：' + reason.slice(0, 160) : '：' + error.message)), {mediaError:'media-conversion', diagnostic:error.diagnostic});
      }
    };
    if (gif) await run(['-filter_complex','[0:v:0]'+GIF_FILTER,'-loop','0']);   // 滤镜自己接第一个视频流（不能再加 -map 0:v:0：流被占用后滤镜拿不到画面，FFmpeg 报参数无效）
    else {
      // 用户自己装的完整版 FFmpeg 有 libx264；安装包自带的精简版用 Windows 自带的 H.264 编码器（h264_mf）
      const common = ['-map','0:v:0','-vf',VIDEO_SCALE,'-pix_fmt','yuv420p','-movflags','+faststart'];
      try { await run(['-c:v','libx264','-preset','veryfast','-crf','26',...common]); }
      // 浏览器录制的 WebM 可能把毫秒时基当成 1000 fps，Media Foundation 会拒绝。只设上限，保留正常的低帧率。
      catch { await run(['-c:v','h264_mf','-b:v','1800k','-fpsmax','60',...common]); }
    }
    const result=path.join(dir,fileName),size=(await fs.stat(result)).size;
    if (!size || size>25*1024*1024) throw Object.assign(Error(gif ? 'GIF 太大了（超过 25 MB），请缩短片段' : '视频太大了（超过 25 MB），请缩短片段'),{mediaError:'size'});
    const bytes=await fs.readFile(result);
    if (gif) checkAnimation(bytes);
    return {fileName,contentType:type,base64:bytes.toString('base64')};
  } catch (error) {
    if (!error.mediaError) error.mediaError = 'media-conversion';
    throw error;
  } finally { try { if (dir) await fs.rm(dir,{recursive:true,force:true}); } finally { converting=false; } }
}
