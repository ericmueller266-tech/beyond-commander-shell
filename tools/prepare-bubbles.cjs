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
exports.patch=s=>{
  s=section(s,"make('b', '文字外观（对照译文）', appearance);","    function needsProviderSetup",`btDesign.panel(appearance,()=>{appearance.remove();appearance=null});
    }
    function decorateBubble(el,row,actions,incoming){
      let bubble=el.closest('.module-message__container,gv-message-item .subject-content-container.bubble');
      if(!bubble){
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
  let s=fs.readFileSync(p,'utf8').replace(/\r\n/g,'\n');
  s=section(s,"el('summary','文字外观',appearance);"," function openSettings(initial)",`el('summary','气泡外观',appearance);
 const btDesign=${design}(()=>cfg,()=>saveCfg(false),applyAppearance,true);
 btDesign.apply();
 btDesign.panel(appearance,()=>{appearance.open=false});
`);
  s=change(s,"button('回复建议',actions,()=>suggestions(msg));","button('回复建议',actions,()=>suggestions(msg));btDesign.decorate(box,actions,msg.direction==='incoming',bubbleHost);");
  fs.writeFileSync(p,s);
};
