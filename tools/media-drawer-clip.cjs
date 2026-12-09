const fs = require('node:fs');
const path = require('node:path');
const { trimmer } = require('./signal-media-clip.cjs');

// 其他网站（WhatsApp、Messenger、Instagram…）的 18 禁抽屉也能裁剪：和 Signal 用同一个照片式裁剪器，
// 选好的片段随“加入草稿”一起交给本机媒体服务（/api/picker/file?start=&end=），由 FFmpeg 截出那一段。
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/media-drawer-clip.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function mediaDrawerClip(patch) {
  const cs = path.join(patch, 'contentscript', 'wbx-media-draft.js');
  edit(cs, [
    [" function node(tag,text,parent){const el=document.createElement(tag);if(text!==null)el.textContent=text;parent?.append(el);return el;}\n",
     " function node(tag,text,parent){const el=document.createElement(tag);if(text!==null)el.textContent=text;parent?.append(el);return el;}\n" +
     " // 照片式片段选择（和 Signal 的同一份，见 tools/signal-media-clip.cjs）\n function mediaTrimmer" + trimmer.toString().slice('function trimmer'.length) + "\n"],
    ["       media.src=playerUrl;if(video){media.controls=true;media.playsInline=true;}else media.alt=item.title;",
     "       media.src=playerUrl;if(video){media.playsInline=true;media.muted=true;media.loop=false;media.addEventListener('click',()=>{media.paused?media.play().catch(()=>{}):media.pause();});}else media.alt=item.title;\n" +
     "       const trim=video?mediaTrimmer(media,{gif:15,video:60}):null;if(trim){preview.append(trim.node);media.play?.().catch?.(()=>{});}"],
    ["const data=await call('file',{id:item.id,format});",
     "const clip=trim?trim.clip(format):null;const data=await call('file',{id:item.id,format,...(clip?{clip}:{})});"],
  ]);
  // GIF：只给上传 .gif 文件后对方看到的还是动图的网站（Messenger、Facebook、Google Voice 彩信）。
  // WhatsApp 网页版会把上传的 .gif 变成静态图（它的 GIF 是带标记的短 MP4，网页界面发不了，走内部接口有封号风险，不做）；
  // Instagram 私信、Snapchat 网页版也不保证会动；TextNow 未实测。这些只发视频。
  edit(cs, [
    ["       // 只有能把 .gif 原样发成动图的网站才给 GIF：Messenger / Facebook 私信。\n       // WhatsApp 网页版会把 .gif 变成文件或静态图，Instagram 私信也不保证动图，这些只发视频。\n       const gifOk=['www.messenger.com','www.facebook.com'].includes(location.hostname);",
     "       // 只有上传 .gif 后对方看到的还是动图的网站才给 GIF：Messenger / Facebook 私信、Google Voice 彩信。\n       // WhatsApp 网页版会把 .gif 变成静态图，Instagram 私信、Snapchat 网页版也不保证动图，TextNow 未实测，这些只发视频。\n       const gifOk=['www.messenger.com','www.facebook.com','voice.google.com'].includes(location.hostname);"],
  ]);
  edit(path.join(patch, 'background', 'drawer-service.js'), [
    ["return (await drawerFetch(origin+'/api/picker/file?'+new URLSearchParams({id:m.id,format:m.format}),115000)).json();}",
     "const c=m.clip,clip=c&&Number.isFinite(+c.start)&&Number.isFinite(+c.end)&&+c.start>=0&&+c.end>+c.start?{start:String(+c.start),end:String(+c.end)}:{};\n" +
     "     return (await drawerFetch(origin+'/api/picker/file?'+new URLSearchParams({id:m.id,format:m.format,...clip}),115000)).json();}"],
  ]);
};
