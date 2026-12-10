const fs = require('node:fs');
const path = require('node:path');

// 同一个聊天里，输入框（草稿）翻译和气泡翻译对接：共用一份对话上下文，里面带着气泡已经翻好的中文，
// 模型能看到这个聊天里“哪个外文说法对应哪个中文”，回复时沿用对方的用词、名字和语气。
// 1. 翻译上下文默认 4 条（以前默认 0 条＝不带）；升级时把存着的 0 条统一改成 4 条，只改一次
// 2. 上下文里对方的消息写成「Them: 原文（中文：气泡译文）」
// 3. 「修正并记住」：先按完全一样匹配；匹配不到时，同一个聊天里同一句原文也用人改过的译法（以前上下文一变就对不上）
function edit(file, pairs) {
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (s.includes(to)) continue;
    if (s.split(from).length !== 2) throw Error(path.basename(file) + ' changed shape; update tools/translation-dialogue.cjs: ' + from.slice(0, 70));
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
}
module.exports = function translationDialogue(patch) {
  edit(path.join(patch, 'contentscript', 'wbx-translate.js'), [
    ["out.translationContext=Math.max(0,Math.min(12,Number.isInteger(source.translationContext)?source.translationContext:0));",
     "out.translationContext=Math.max(0,Math.min(12,Number.isInteger(source.translationContext)?source.translationContext:4));"],
    [" if(new TextEncoder().encode(JSON.stringify(out)).length>2*1024*1024)throw Error('聊天设置和修订超过 2 MB，请清理旧条目');",
     " // 对接草稿和气泡：以前默认不带上下文（0 条）。升级时把存着的 0 条统一改成 4 条，只改这一次（之后改回 0 就是 0）\n" +
     " if(value.contextV2!==true){const bump=p=>{if(p&&p.translationContext===0)p.translationContext=4;};bump(out.defaults);Object.values(out.defaultsByScope).forEach(bump);Object.values(out.chats).forEach(bump);}\n" +
     " out.contextV2=true;\n" +
     " if(new TextEncoder().encode(JSON.stringify(out)).length>2*1024*1024)throw Error('聊天设置和修订超过 2 MB，请清理旧条目');"],
    ["function correctionFor(workbench,{scope,lane,to,source,variant}){return workbench.memory.find(row=>row.scope===scope&&row.lane===lane&&row.to===to&&row.source===source&&row.variant===variant)||null;}",
     "function correctionFor(workbench,{scope,lane,to,source,variant}){const same=workbench.memory.filter(row=>row.scope===scope&&row.lane===lane&&row.to===to&&row.source===source);return same.find(row=>row.variant===variant)||same.sort((a,b)=>(b.updated||0)-(a.updated||0))[0]||null;}"],
    ["            if (!forReply) return `${isIncoming(el) ? 'Them' : 'Me'}: ${contextExcerpt(txt,Math.min(1200,Math.floor(8000/count)))}`;",
     "            // 对接：对方的消息带上气泡已经翻好的中文，草稿翻译能沿用这个聊天里的说法\n" +
     "            if (!forReply) { const r = records.get(el), out = r && r.ready && r.src === txt && typeof r.output === 'string' ? r.output.trim() : ''; const zh = out && out !== txt.trim() ? contextExcerpt(out, 300) : ''; return `${isIncoming(el) ? 'Them' : 'Me'}: ${contextExcerpt(txt,Math.min(1200,Math.floor(8000/count)))}${zh ? '（中文：' + zh + '）' : ''}`; }"],
  ]);
};
