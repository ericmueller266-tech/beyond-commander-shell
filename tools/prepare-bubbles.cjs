const design='('+require('./bubble-design.cjs').toString()+')';
function change(s,a,b){
  if(s.split(a).length!==2)throw Error('bubble adapter missing '+a);
  return s.replace(a,()=>b);
}
function section(s,a,b,value){
  const start=s.indexOf(a),end=s.indexOf(b,start);
  if(start<0||end<0)throw Error('bubble section missing '+a);
  return s.slice(0,start)+value+'\n'+s.slice(end);
}
function preferences(s){
  return change(s,'const source={...fallback,...value},out={};',
    "const source={...fallback,...value},out={};out.translationTint=['sea','mint','amber'].includes(source.translationTint)?source.translationTint:'';");
}
function choices(s){
  s=change(s,"const lang=select(make,'当前聊天发送语言'","const tint=select(make,'译文气泡颜色',grid,[['','恢复默认'],['sea','海蓝'],['mint','薄荷绿'],['amber','琥珀黄']],prefs.translationTint);const lang=select(make,'当前聊天发送语言'");
  return change(s,'lang:lang.value,tone:tone.value,translationContext:Number(context.value)',
    'lang:lang.value,tone:tone.value,translationTint:tint.value,translationContext:Number(context.value)');
}
exports.patch=s=>{
  s=choices(preferences(s));
  s=change(s,'function refreshWebSessionControls(){','function refreshWebSessionControls(){btDesign.apply();');
  // TextNow ad removal can expand the thread beyond a fixed-width composer.
  s=change(s,'r.left > ed.right + 80)',`(r.left > ed.right + 80 &&
                    !(TEXTNOW && el.closest('.outgoing,[data-direction="outgoing"]') &&
                      el.closest('main,[role="main"]')?.querySelector('textarea,[contenteditable="true"]'))))`);
  s=section(s,"make('b', '文字外观（对照译文）', appearance);","    function needsProviderSetup",`btDesign.panel(appearance,()=>{appearance.remove();appearance=null});
    }
    function waPaintHost(el,row){
      // A WhatsApp message may have many transparent wrappers and a square tail corner.
      const message=el.closest('.message-in,.message-out')||el.closest('[data-testid="msg-container"]');
      if(!message||!message.contains(row))return null;
      const bounds=message.getBoundingClientRect();
      let fallback=null;
      for(let n=el.parentElement;n&&message.contains(n);n=n.parentElement){
        if(!n.contains(row))continue;
        if(n.matches('[role=log],main,#main,[role=main]')||n.querySelectorAll('.ct-row').length>1)break;
        const r=n.getBoundingClientRect();
        const cs=getComputedStyle(n);
        if(!r.width||!r.height||cs.display==='contents')continue;
        const marked=n.matches('[data-testid="msg-container"],._amk4,._amk6,[data-bt-paint]');
        const filled=s=>s.backgroundImage!=='none'||(s.backgroundColor!=='transparent'&&!/,[ ]*0[ ]*\\)$/.test(s.backgroundColor));
        const painted=filled(cs)||filled(getComputedStyle(n,'::before'));
        if(painted&&(marked||n!==message||paintedBubble(n)))return n;
        if(marked&&!fallback)fallback=n;
        if(!fallback&&n!==message&&r.width<bounds.width*.97&&n.querySelector('[data-pre-plain-text]'))fallback=n;
        if(n===message)break;
      }
      return fallback;
    }
    function decorateBubble(el,row,actions,incoming){
      let bubble=el.closest('.module-message__container,gv-message-item .subject-content-container.bubble');
      if(WA){
        bubble=waPaintHost(el,row);
        if(bubble){
          const msg=el.closest('.message-in,.message-out');
          if(msg)incoming=msg.classList.contains('message-in');
          bubble.dataset.btWa='1';
          el.dataset.btOriginal='1';
          const meta=bubble.querySelector('[data-testid="msg-meta"],[data-testid="message-time"]');
          if(meta&&!meta.contains(row)&&!row.contains(meta))meta.dataset.btClock='1';
        }
      }
      if(!bubble&&!WA){
        for(let n=el,level=0;n&&level<6&&n!==document.body;n=n.parentElement,level++){
          if(n.matches('[role=main],[role=log],main,section')||n.querySelectorAll('.ct-row').length>1)break;
          if(paintedBubble(n)&&n.contains(row)){bubble=n;break}
        }
      }
      btDesign.decorate(row,actions,incoming,bubble||row);
    }`);
  s=change(s,'let ui, bar, tab, barLang', 'const btDesign='+design+'(()=>cfg,save,applyAppearanceAll);\n    let ui, bar, tab, barLang');
  s=change(s,"ui.id = 'ct-ui'; ui.dataset.trOwned = '1';","ui.id = 'ct-ui'; ui.dataset.trOwned = '1'; btDesign.apply();");
  return change(s,'row.append(actions);','row.append(actions); decorateBubble(el,row,actions,incoming);');
};
exports.web=dir=>{
  const fs=require('node:fs'),p=require('node:path').join(dir,'public/workspace-tools.js');
  for(const [file,apply] of [['translation-workbench.js',preferences],['translation-workbench-ui.js',choices]]){
    const target=require('node:path').join(dir,'public',file);
    fs.writeFileSync(target,apply(fs.readFileSync(target,'utf8')));
  }
  let s=fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
  s=change(s,'function refreshSessionControls(){','function refreshSessionControls(){btDesign.apply();');
  s=section(s,"const appearance=el('details',undefined,bar);"," function openSettings(initial)",`button('气泡外观',bar,()=>panels.show('appearance'));
 const btDesign=${design}(()=>cfg,()=>saveCfg(false),applyAppearance,true);
 btDesign.apply();
 btDesign.panel(panels.appearance,()=>panels.close('appearance'));
`);
  s=change(s,"button('回复建议',actions,()=>suggestions(msg));","button('回复建议',actions,()=>suggestions(msg));btDesign.decorate(box,actions,msg.direction==='incoming',bubbleHost);");
  fs.writeFileSync(p,s);
};
