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
