const rows=require('./europe-languages.json');
const menu=JSON.stringify(rows.map(([id,zh])=>[id,zh])).slice(1,-1);
const names=index=>JSON.stringify(Object.fromEntries(rows.map(r=>[r[0],r[index]]))).slice(1,-1);
module.exports=(edit,base)=>{
  function insert(file,anchor,data){
    edit(base+file,s=>{
      if(s.includes(anchor+','+data))return s;
      if(s.split(anchor).length!==2)throw Error(file+' language table changed: '+anchor);
      return s.replace(anchor,anchor+','+data);
    });
  }
  insert('translation-workbench.js',"['tl', '菲律宾语']",menu);
  insert('translation-productivity.js',"['tl','菲律宾语']",menu);
  insert('../src/translation-service.js',"tl:'Filipino (Tagalog)'",names(2));
};
