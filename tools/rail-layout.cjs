const fs = require('node:fs');
const path = require('node:path');

// 侧栏布局编辑（借鉴另一款工作台的布局编辑器）：聊天页右边翻译侧栏
// - 调顺序（上移 / 下移）、显示或收进「更多」（和右键「取消固定」是同一份设置）
// - 按钮大小：紧凑 / 标准 / 宽松
// - 恢复默认；「用到所有浏览器」一次同步到全部浏览器（主程序写各环境的设置并通知打开着的网页）
// 入口：侧栏「更多」面板最下面的「编辑侧栏布局…」。
const MARK = 'BT_RAIL_LAYOUT_V1';
const CODE = `
    // ${MARK}
    (()=>{
        const layoutKey='bt:rail:layout:v1';
        let layout={order:[],size:'normal'};
        const spacer=rail.querySelector('.bt-rail-spacer');
        const top=()=>[...rail.children].filter(n=>n.dataset?.btAction&&spacer&&(n.compareDocumentPosition(spacer)&Node.DOCUMENT_POSITION_FOLLOWING));
        const defaults=top().map(n=>n.dataset.btAction).filter(id=>id!=='more');
        function apply(){
            const want=[...layout.order.filter(id=>defaults.includes(id)),...defaults.filter(id=>!layout.order.includes(id))];
            for(const id of want){const n=rail.querySelector(':scope > [data-bt-action="'+id+'"]');if(n&&spacer)rail.insertBefore(n,spacer);}
            if(spacer)rail.insertBefore(more,spacer);
            rail.dataset.btSize=['compact','normal','roomy'].includes(layout.size)?layout.size:'normal';
        }
        const style=make('style',null,ui);style.textContent='#bt-rail[data-bt-size=compact] .bt-rail-btn{height:32px!important;font-size:10px!important}#bt-rail[data-bt-size=compact] .bt-rail-btn svg{width:16px;height:16px}#bt-rail[data-bt-size=roomy] .bt-rail-btn{height:50px!important;font-size:12px!important}#bt-rail[data-bt-size=roomy] .bt-rail-btn svg{width:22px;height:22px}';
        function store(value,all){
            layout=value;apply();
            const save=chrome.storage.local.set({[layoutKey]:value}).catch(()=>notify('本次布局生效，未能保存到本机'));
            if(all)save.then(()=>globalThis.__btRuntime?.host?.('railLayoutAll',{layout:value,pins:[...pins]},8000)).then(r=>notify(r?.envs?'已用到 '+r.envs+' 个浏览器。':'已保存。')).catch(()=>notify('没能同步到其他浏览器，请稍后再试'));
        }
        function editor(){
            menu('编辑侧栏布局',more);
            const list=make('div',null,flyout);
            const order=()=>{const cur=top().map(n=>n.dataset.btAction).filter(id=>id!=='more'&&defaults.includes(id));return cur;};
            function paintList(){
                list.replaceChildren();
                const cur=order();
                cur.forEach((id,i)=>{
                    const src=sources[id]||rail.querySelector(':scope > [data-bt-action="'+id+'"]');
                    const label=src?.querySelector('.bt-rail-label')?.textContent||src?.getAttribute('aria-label')||id;
                    const row=make('div',null,list);row.style.cssText='display:flex;align-items:center;gap:4px;padding:2px 0';
                    const name=make('span',label,row);name.style.cssText='flex:1;font-size:13px';
                    const up=button('↑',row,()=>{const o=order();[o[i-1],o[i]]=[o[i],o[i-1]];store({...layout,order:o});paintList();});up.disabled=i===0;up.setAttribute('aria-label','上移'+label);
                    const down=button('↓',row,()=>{const o=order();[o[i+1],o[i]]=[o[i],o[i+1]];store({...layout,order:o});paintList();});down.disabled=i===cur.length-1;down.setAttribute('aria-label','下移'+label);
                    if(toggles.has(id)){const box=make('input',null,row);box.type='checkbox';box.checked=pinned(id);box.title='显示在侧栏（不勾就收进「更多」）';box.setAttribute('aria-label','显示'+label);box.addEventListener('change',()=>{setPin(id,box.checked);editor();});}
                });
            }
            paintList();
            const sizeRow=make('label',null,flyout);sizeRow.style.cssText='display:flex;align-items:center;gap:6px;margin-top:8px;font-size:13px';
            make('span','按钮大小',sizeRow);
            const size=make('select',null,sizeRow);for(const [v,t] of [['compact','紧凑'],['normal','标准'],['roomy','宽松']]){const o=make('option',t,size);o.value=v;}
            size.value=layout.size||'normal';size.addEventListener('change',()=>store({...layout,size:size.value}));
            const actions=make('div',null,flyout);actions.style.cssText='display:flex;gap:6px;margin-top:10px;flex-wrap:wrap';
            button('恢复默认',actions,()=>{for(const id of ids)if(toggles.has(id))setPin(id,['translate','replies','crm','listen'].includes(id));store({order:[],size:'normal'});editor();});
            button('用到所有浏览器',actions,()=>store(layout,true));
        }
        const row=make('div',null,panel);row.style.cssText='border-top:1px solid var(--b-line);margin-top:6px;padding-top:6px';
        const edit=button('编辑侧栏布局…',row,()=>editor());edit.style.cssText='width:100%;text-align:left;min-height:32px;padding-inline:10px';
        chrome.storage.local.get([layoutKey]).then(d=>{const v=d?.[layoutKey];if(v&&typeof v==='object'){layout={order:Array.isArray(v.order)?v.order.filter(x=>typeof x==='string'):[],size:v.size||'normal'};apply();}}).catch(()=>{});
        chrome.storage.onChanged?.addListener?.(ch=>{
            const l=ch?.[layoutKey]?.newValue;if(l&&typeof l==='object'){layout={order:Array.isArray(l.order)?l.order:[],size:l.size||'normal'};apply();}
            const p=ch?.[storeKey]?.newValue;if(Array.isArray(p)){pins=new Set(p);paint();}
        });
        apply();
    })();
`;
module.exports = function railLayout(patchDir) {
  const file = path.join(patchDir, 'contentscript', 'wbx-translate.js');
  let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  if (s.includes(MARK)) return;
  const at = "    window.addEventListener('blur',()=>{show(false);closeMenu();});\n";
  if (s.split(at).length !== 2) throw Error('rail-layout: 找不到侧栏「更多」');
  s = s.replace(at, () => at + CODE);
  fs.writeFileSync(file, s);
};
