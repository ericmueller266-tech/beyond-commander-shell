// Own only geometry. The caller resolves the native control and decides
// when a field that no longer fits must pause.
function createComposerPlacement({host,field,send,tray}){
    let oldHeight,ourHeight,expanded=false,wrapped;
    function restoreHeight(watching){
        wrapped=null;
        if(ourHeight && watching?.style.minHeight===ourHeight)watching.style.minHeight=oldHeight;
        ourHeight=null;
        expanded=false;
    }
    // Cache only the current wrapped draft. Toolbar actions may change the
    // textarea width without changing its host. Font loading can rewrap it too.
    function lineHeight(zoom){
        const value=field.value;
        const metrics=()=>{
            const css=getComputedStyle(field);
            return [css.width,css.font,css.letterSpacing,css.direction,zoom,document.fonts.size,document.fonts.ready];
        };
        let now;
        if(wrapped && wrapped.value===value && field.style.height===wrapped.height+'px'){
            now=metrics();
            if(now.every((v,i)=>v===wrapped.metrics[i]))return wrapped.height;
        }
        wrapped=null;
        if(field.style.height!=='21px')field.style.height='21px';
        if(!value)return 21;
        const height=Math.min(147,Math.max(21,field.scrollHeight));
        if(height>21){
            wrapped={value,height,metrics:now || metrics()};
            field.style.height=height+'px';
        }
        return height;
    }
    function place(el,style,area,local,ownToolbar,resolveControl,strip){
        let r=el.getBoundingClientRect();
        if(r.width<130 || r.height<12)return false;
        // Captions and edits keep the site's own toolbar.
        const control=ownToolbar ? null : resolveControl();
        const b=control?.getBoundingClientRect();
        const external=!!b && b.left>=r.right-1 && b.width>=24 && b.height>=24 && b.width<=72 && b.height<=72;
        send.classList.toggle('external',external);
        // DOM rectangles already include inherited CSS zoom. Fixed children
        // receive lengths in their own layout pixels, including in dialogs.
        const zoom=host.currentCSSZoom || 1;
        const px=value=>(value/zoom)+'px';
        const width=px(r.width);
        // Only reuse geometry inside this paint. A native height change can
        // move both the editor and its button even with no resize notification.
        let remeasure=local || host.style.width!==width;
        if(host.style.width!==width)host.style.width=width;
        // Always clip the fixed overlay, but only measure how far the native
        // editor can grow when this draft actually needs a height override.
        const clips=[];
        for(let n=el.parentElement;n && n!==area.parentElement;n=n.parentElement){
            const css=getComputedStyle(n);
            if(css.overflowY!=='visible')clips.push({n,css});
        }
        {
            const lines=lineHeight(zoom);
            // Measure the original row again after collapse. Short native rows
            // need room for one full line, while taller rows keep their own CSS.
            if(lines===21 && expanded){
                restoreHeight(el);
                remeasure=true;
                r=el.getBoundingClientRect();
            }
            if(lines>21 || ourHeight || r.height<21){
                let limit=style.maxHeight.endsWith('px')?Math.min(157,parseFloat(style.maxHeight)):157;
                for(const {n,css} of clips){
                    if(!css.maxHeight.endsWith('px'))continue;
                    const extra=Math.max(0,n.scrollHeight-el.offsetHeight);
                    limit=Math.min(limit,parseFloat(css.maxHeight)-extra);
                }
                if(!ourHeight)oldHeight=el.style.minHeight;
                expanded=lines>21;
                const padding=style.boxSizing==='border-box'?0:parseFloat(style.paddingTop)+parseFloat(style.paddingBottom);
                const height=Math.max(0,Math.min(expanded?lines+10:lines,limit)-padding)+'px';
                if(ourHeight!==height){
                    el.style.minHeight=ourHeight=height;
                    remeasure=true;
                }
            }
        }
        if(remeasure)r=el.getBoundingClientRect();
        let top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);
        for(const {n:clip} of clips){
            const box=clip.getBoundingClientRect();
            if(!box.height)continue;
            top=Math.max(top,box.top);
            bottom=Math.min(bottom,box.bottom);
        }
        if(bottom-top<12)return false;
        // A transformed dialog establishes a local origin for fixed children.
        const origin=local && host.offsetParent?.getBoundingClientRect();
        const dx=origin?.left || 0,dy=origin?.top || 0;
        Object.assign(host.style,{left:px(r.left-dx),top:px(top-dy),height:px(bottom-top),width:px(r.width)});
        if(external){
            const box=remeasure?control.getBoundingClientRect():b;
            Object.assign(send.style,{left:px(box.left-dx),top:px(box.top-dy),width:px(box.width),height:px(box.height)});
        }else send.removeAttribute('style');
        if(!tray.hidden){
            const a=area.getBoundingClientRect();
            const stripTop=strip && !strip.hidden ? strip.getBoundingClientRect().top : 0;
            const top=Math.min(ownToolbar?r.top:a.top,stripTop>0?stripTop:innerHeight);
            const above=top>(tray.offsetHeight+8)*zoom;
            Object.assign(tray.style,{maxWidth:px(Math.min(innerWidth-16*zoom,Math.max(250*zoom,r.width))),
                right:px(origin?origin.right-r.right:Math.max(8*zoom,innerWidth-r.right)),
                top:above?'auto':px(a.bottom-dy+4*zoom),
                bottom:above?px((origin?.bottom ?? innerHeight)-top+4*zoom):'auto'});
        }
        return true;
    }
    return {restoreHeight,place};
}
