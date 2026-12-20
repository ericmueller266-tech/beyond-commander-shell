const fs = require('node:fs');
const path = require('node:path');

// 设置 → 翻译设置 →「应用到全部」以后，打开着的聊天网页马上换上新的通道 / 语言 / 语气等，不用再刷新。
// 指挥舱写完会给这个环境的网页发存储变化；网页原来只更新缓存、不改正在用的 cfg，所以要刷新才生效。
// 只接手这几项（和翻译设置里能统一的一致）以及每个聊天单独存的通道 / 语言；自己刚保存回来的不重复处理。
const MARK = 'BT_LIVE_GLOBAL_TRANSLATION_V1';
module.exports = function liveTranslateSettings(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const anchor = '    async function saveCfg(invalidateAll=true) {\n';
  if (s.split(anchor).length !== 2) throw Error('live-translate-settings: 找不到 saveCfg');
  const code = [
    '    // ' + MARK,
    "    const LIVE_FIELDS=['draft','bubble','reverse','lang','tone','translationContext','context','sendMode','livePreview','previewPaid','fontSize','groupTranslate','prompts'];",
    '    const liveSig=o=>{try{const w=o?.workbench||{};return JSON.stringify([LIVE_FIELDS.map(f=>o?.[f]),w.defaults,w.defaultsByScope,w.chats]);}catch{return \'\';}};',
    "    const CHAT_FIELDS=['draft','bubble','reverse','lang','tone','translationContext'];",
    '    function adoptLive(base,next,normalize,applied){',
    '        const out={...base};',
    '        for(const f of LIVE_FIELDS)if(f in next)out[f]=structuredClone(next[f]);',
    '        const wb=next.workbench,old=base.workbench;',
    '        if(wb&&typeof wb===\'object\'&&old&&typeof old===\'object\'){',
    '            const merged={...old,defaults:wb.defaults??old.defaults,defaultsByScope:wb.defaultsByScope??old.defaultsByScope,chats:wb.chats??old.chats};',
    '            out.workbench=normalize?normalizeWorkbench(structuredClone(merged)):structuredClone(merged);',
    '        }',
    '        if(normalize&&old){',
    '            const patch={};',
    '            for(const f of CHAT_FIELDS){',
    '                if(applied&&Object.hasOwn(applied,f))patch[f]=applied[f];',
    '                else if(!applied&&!wb&&Object.hasOwn(next,f)&&next[f]!==savedCfg[f])patch[f]=next[f];',
    '            }',
    '            if(Object.keys(patch).length){',
    '                const live=structuredClone(out.workbench);',
    '                for(const row of [live.defaults,...Object.values(live.defaultsByScope||{}),...Object.values(live.chats||{})])if(row)Object.assign(row,patch);',
    '                out.workbench=normalizeWorkbench(live);',
    '            }',
    '        }',
    '        return out;',
    '    }',
    '    let liveIncomplete=false;',
    '    chrome.storage.onChanged.addListener((changes,area)=>{',
    "        if(area!=='local')return;",
    "        const applied=changes['commander:apply']?.newValue;",
    '        const next=changes[__k(KEY)]?.newValue??applied;',
    "        if(!next||typeof next!=='object'||(!applied&&!liveIncomplete&&liveSig(next)===liveSig(savedCfg)))return;",
    '        try{',
    '            liveIncomplete=true;const updated=adoptLive(savedCfg,next,false);cfg=adoptLive(cfg,next,true,applied);',
    '            applyWebSessionPreferences();',
    '            configRev++;invalidate(true);cache.clear();',
    '            refreshWebSessionControls();',
    '            applyAppearanceAll();savedCfg=updated;liveIncomplete=false;',
    "        }catch(e){console.warn?.('[bt] live translation settings',e);throw e;}",
    '    });',
    ''
  ].join('\n');
  s = s.replace(anchor, () => code + anchor);
  fs.writeFileSync(file, s);
};
