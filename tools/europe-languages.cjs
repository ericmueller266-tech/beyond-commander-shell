const rows=require('./europe-languages.json');
const menu=JSON.stringify(rows.map(([id,zh])=>[id,zh])).slice(1,-1);
const names=index=>JSON.stringify(Object.fromEntries(rows.map(r=>[r[0],r[index]]))).slice(1,-1);
module.exports=(edit,base,signal)=>{
  function insert(file,anchor,data){
    edit(base+file,s=>{
      if(s.includes(anchor+','+data))return s;
      if(s.split(anchor).length!==2)throw Error(file+' language table changed: '+anchor);
      return s.replace(anchor,anchor+','+data);
    });
  }
  insert(signal?'translation-workbench.js':'wbx-translate.js',"['tl', '菲律宾语']",menu);
  insert(signal?'translation-productivity.js':'wbx-translate.js',"['tl','菲律宾语']",menu);
  if(signal){
    insert('../src/translation-service.js',"tl:'Filipino (Tagalog)'",names(2));
  }else{
    insert('wbx-translate.js',"tl: 'Filipino (Tagalog)'",names(2));
    insert('bt-translate-core.js','tl: "菲律宾语"',names(1));
    insert('bt-translate-core.js','tl: "Filipino"',names(2));
  }
};
