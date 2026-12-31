// The warning must survive the loss or concealment of the overlay itself.
let composerWarning;
function warnComposer(el){
    if(!el || document.hidden){
        composerWarning?.remove();
        return;
    }
    if(!composerWarning){
        composerWarning=document.createElement('div');
        composerWarning.dataset.trOwned='1';
        composerWarning.id='bt-safe-paused';
        composerWarning.setAttribute('role','alert');
        composerWarning.textContent='⚠ 安全框未接管，文字发送已暂停。请勿在网页输入中文，刷新后再试。';
        composerWarning.style.cssText='position:fixed;z-index:2147483646;pointer-events:none;background:#b42318;color:#fff;padding:9px 14px;border-radius:10px;box-shadow:0 3px 15px #0003;font:600 14px/1.5 "Microsoft YaHei UI",sans-serif;box-sizing:border-box;max-width:calc(100vw - 24px);width:max-content;transform:translateX(-50%)';
    }
    if(!composerWarning.isConnected)document.documentElement.append(composerWarning);
    const r=el.getBoundingClientRect(), half=composerWarning.offsetWidth/2+12;
    composerWarning.style.left=Math.max(half,Math.min(innerWidth-half,r.left+r.width/2))+'px';
    composerWarning.style.top=Math.max(8,Math.min(innerHeight-8,r.top-8)-composerWarning.offsetHeight)+'px';
}
function composerPictographs(){
// #target web
    // Keep the binary out of the script retained by every web renderer.
    return globalThis.__btRuntime.host('composerFont',{},6000);
// #endtarget
// #target desktop compat
// #composer-pictographs
// #endtarget
}
// Some native pickers use images for emoji newer than the installed system font.
// Keep the actual Unicode text intact. Register a last resort once, without a URL.
let pictographsRequested=false;
// Check only the older emoji blocks. More recent symbols and uncertain
// measurements always use the bundled fallback. Cache code points, never drafts.
const coveredEmoji=new Set();
let missingMetrics;
function needsPictographs(value){
    let ctx,probes=0;
    try{
        for(const match of value.matchAll(/[\u{1f000}-\u{1fbff}]/gu)){
            const code=match[0].codePointAt(0);
            if(coveredEmoji.has(code))continue;
            // A large paste must not trigger a measurement for every symbol.
            if(code<0x1f300 || code>0x1f6d5 || ++probes>12)return true;
            if(!ctx){
                ctx=new OffscreenCanvas(1,1).getContext('2d');
                ctx.font='32px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
            }
            const glyph=ctx.measureText(match[0]);
            // Looking up unassigned characters can search every fallback font.
            // Only plausible full-sized glyphs need the missing-box comparison.
            if(!(glyph.width>=28 && glyph.actualBoundingBoxAscent>0))return true;
            // Keep only numbers. A TextMetrics object can retain its drawing context.
            missingMetrics ??= ['\u0378','\u{10ffff}'].map(c=>{
                const {width,actualBoundingBoxAscent,actualBoundingBoxDescent}=ctx.measureText(c);
                return {width,actualBoundingBoxAscent,actualBoundingBoxDescent};
            });
            if(missingMetrics.some(box=>box.width===glyph.width &&
                box.actualBoundingBoxAscent===glyph.actualBoundingBoxAscent &&
                box.actualBoundingBoxDescent===glyph.actualBoundingBoxDescent))return true;
            coveredEmoji.add(code);
        }
        return false;
    }catch{return true;}
}
function composerGlyphCheck(field,layout){
    let pending,expires;
    function load(){
        pictographsRequested=true;
        void loadComposerPictographs(layout);
    }
    function check(deadline){
        pending=undefined;
        // Read the current field only. No old draft is retained by an idle task.
        if(pictographsRequested || !field.isConnected || !/[\ud83c-\ud83e]/.test(field.value))return;
        // Cold fallback lookup can consume most of a frame. Skip short idle
        // slices without extending the first request's deadline on each edit.
        if(deadline && !deadline.didTimeout && deadline.timeRemaining()<12){
            const left=Math.ceil(expires-performance.now());
            if(left>0){
                pending=requestIdleCallback(check,{timeout:left});
                return;
            }
        }
        if(needsPictographs(field.value))load();
    }
    function cancel(){
        if(pending!==undefined)cancelIdleCallback(pending);
        pending=undefined;
    }
    function update(){
        if(pictographsRequested || !/[\ud83c-\ud83e]/.test(field.value))return;
        for(const match of field.value.matchAll(/[\u{1f000}-\u{1fbff}]/gu)){
            const code=match[0].codePointAt(0);
            if(code<0x1f300 || code>0x1f6d5){cancel();load();return;}
            if(coveredEmoji.has(code))continue;
            // Probing fallback fonts can block an entire input frame. Coalesce
            // rapid edits and bound the wait even during continuous scrolling.
            if(pending===undefined){
                if(typeof requestIdleCallback!=='function' || typeof cancelIdleCallback!=='function')check();
                else {
                    expires=performance.now()+80;
                    pending=requestIdleCallback(check,{timeout:80});
                }
            }
            return;
        }
    }
    return {update,cancel};
}
async function loadComposerPictographs(layout){
    try{
        // Avoid allocating an intermediate array of individual characters on the first emoji.
        const encoded=await composerPictographs();
        if(!encoded)return;
        let bytes;
        if(typeof Uint8Array.fromBase64==='function')bytes=Uint8Array.fromBase64(encoded);
        else{
            const raw=atob(encoded);
            bytes=new Uint8Array(raw.length);
            for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        }
        const face=new FontFace('Commander Pictographs',bytes);
        await face.load();
        document.fonts.add(face);
        layout();
    }catch{ /* A font error must never disable the safe composer. */ }
}

function buildSafeComposer(parent) {
    const host=make('div',null,parent);
    host.id='bt-safe-composer';
    host.dataset.trOwned='1';
    host.hidden=true;
    // The website must not discover a second form control when scanning for drafts.
    const root = host.attachShadow({mode:'closed'});
    make('style',`
:host{position:fixed;z-index:2147482996;pointer-events:none;font:13px/1.4 var(--b-font,"Microsoft YaHei UI",sans-serif);color:var(--b-text,var(--composer-fg));direction:ltr}
:host([hidden]),[hidden]{display:none!important}
*{box-sizing:border-box}
section,aside,button{pointer-events:auto}
section{height:100%;display:flex;align-items:center;gap:4px;background:var(--composer-bg);color:var(--composer-fg);cursor:text}
textarea::placeholder{color:var(--composer-fg);opacity:.64}
button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
textarea{min-width:0;flex:1;resize:none;border:0;outline:0;background:transparent;color:inherit;font:16px/21px var(--composer-font,sans-serif),"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji","Commander Pictographs";padding:0;margin:0;caret-color:#21c063;max-height:100%;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;scrollbar-width:thin}
textarea::-webkit-scrollbar{width:4px}
textarea::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 28%,transparent);border-radius:4px}
textarea::-webkit-scrollbar-button{display:none}
button{white-space:nowrap;cursor:pointer;border:0;border-radius:18px;padding:4px 8px;font:12px/1.4 var(--b-font,"Microsoft YaHei UI",sans-serif);background:var(--b-subtle,transparent);color:var(--b-text,var(--composer-fg))}
button:disabled{opacity:.6;cursor:default}
button:hover{filter:brightness(.96)}
[data-safe=shield]{color:var(--accent);background:transparent;display:flex;align-items:center;height:100%;min-width:28px;justify-content:center;padding:0 5px}
[data-safe=send]{border-radius:8px;background:linear-gradient(135deg,#1675ff,#3055db);color:white;display:grid;place-items:center;height:26px;width:26px;padding:0;flex:none}
[data-safe=send].external{position:fixed;border-radius:50%}
svg{width:15px;height:15px;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;fill:none}
[data-safe=shield] svg{width:17px;height:17px}
[data-safe=send] svg{stroke-width:2.1}
.external svg{width:21px;height:21px}
aside button{background:transparent;color:var(--accent);font-weight:600}
aside button:hover{background:color-mix(in srgb,currentColor 9%,transparent)}
aside{position:fixed;display:flex;align-items:center;flex-wrap:wrap;gap:5px;max-width:calc(100vw - 16px);background:var(--composer-bg);color:var(--composer-fg);box-shadow:0 1px 9px #0003;border-radius:12px;padding:5px 7px;width:max-content}
[data-safe=status]{white-space:pre-wrap;overflow-wrap:anywhere;flex:1;min-width:86px;max-height:76px;overflow:auto}
[data-error=true]{color:var(--warning)}
`,root);
    const bar=make('section',null,root);
    const field=make('textarea',null,bar);
    field.dataset.safe='field';field.rows=1;field.dir='auto';field.placeholder='输入消息';
    field.spellcheck=false;field.autocomplete='off';field.setAttribute('aria-label','安全输入');
    function button(parent,id,label){
        const b=make('button',label,parent);
        b.type='button';b.dataset.safe=id;
        return b;
    }
    function icon(b,d){
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 24 24');
        const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',d);
        svg.append(path);b.prepend(svg);
    }
    const shield=make('span',null,bar);
    shield.dataset.safe='shield';shield.setAttribute('role','img');
    // A one-line textarea is shorter than the native composer. Its padding
    // should still take focus, without moving the caret on a text selection.
    bar.onmousedown=e=>{
        if(!e.isTrusted || e.button!==0 || (e.target!==bar && !shield.contains(e.target)))return;
        e.preventDefault();
        field.focus({preventScroll:true});
    };
    icon(shield,'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6');
    const send=button(bar,'send','');
    icon(send,'M21 3 14 21 10 14 3 10 21 3ZM10 14 21 3');
    const tray=make('aside',null,root);
    const status=make('span','',tray);status.dataset.safe='status';status.setAttribute('role','status');
    const back=button(tray,'back','恢复原文');
    const swap=button(tray,'swap','切换草稿');
    swap.hidden=true;
    for(const type of ['keydown','keyup','keypress','input','beforeinput','paste','click','compositionstart','compositionend'])
        root.addEventListener(type,e=>{if(e.key!=='Escape')e.stopPropagation();});
    return {host,root,field,shield,send,tray,status,back,swap};
}
