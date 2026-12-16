const fs=require('node:fs');
const path=require('node:path');
module.exports=ui=>{
  const file=path.join(ui,'personalize.js');
  let s=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  if(s.includes('const imageCatalog='))return;
  function swap(a,b){
    if(s.split(a).length!==2)throw Error('pet models UI changed '+a);
    s=s.replace(a,b);
  }
  swap("k=>k.provider==='custom'&&k.apiFormat==='chat'","k=>k.provider==='venice'||(k.provider==='custom'&&k.apiFormat==='chat')");
  swap("let customImages=[]","const imageCatalog=new Map(),loadingModels=new Set();\n    let customImages=[]");
  swap("text:k.name,title:k.name+' · '+k.model", "text:k.provider==='venice'?'Venice AI · '+k.name:k.name,title:k.name+' · '+k.model");
  swap("const ids=profile?",`const ids=imageCatalog.get(activeImage)?.models || (profile?.provider==='venice'?['gpt-image-1-5-edit']:profile?`);
  swap("]:['gpt-image-2.5-sunburst','gpt-image-2.6-sunburst'];", "]:['gpt-image-2.5-sunburst','gpt-image-2.6-sunburst']);");
  swap("text:profile?'跟随密钥 · '+profile.model:'自动选择'","text:profile?.provider==='custom'?'跟随密钥 · '+profile.model:'自动选择'");
  swap("      function showModels(){",`      const refreshImages=btn('刷新模型',()=>loadImageModels(true));
      const imageHint=el('p',{class:'muted',role:'status'});
      async function loadImageModels(force){
        const service=activeImage;
        const previous=imageCatalog.get(service);
        if(loadingModels.has(service)||(!force&&previous?.until>Date.now()))return;
        if(!service&&!savedOpenAi&&!force)return;
        loadingModels.add(service);refreshImages.disabled=true;imageHint.textContent='正在查询图像模型…';
        try{
          const result=await Promise.resolve(window.bt.petModels(service)).catch(()=>null);
          if(!Array.isArray(result?.models)||!result.models.length)throw Error(result?.error||'没有返回图像模型。');
          imageCatalog.set(service,{models:result.models,until:Date.now()+600000});
        }catch(e){
          const reason=String(e?.message||'刷新失败，可手动输入模型 ID。');
          imageCatalog.set(service,{models:previous?.models,error:reason+(previous?.models?' 暂时保留上次列表。':''),until:Date.now()+30000});
        }finally{loadingModels.delete(service);}
        if(alive&&service===activeImage){
          if(modelSelect.isConnected&&modelSelect.value!=='@manual')showModels();
          for(const node of fields.querySelectorAll('[data-pet-refresh]'))node.disabled=false;
          for(const node of fields.querySelectorAll('[data-pet-model-hint]'))node.textContent=modelNote();
        }
      }
      refreshImages.dataset.petRefresh='';imageHint.dataset.petModelHint='';
      function modelNote(){
        const result=imageCatalog.get(activeImage);
        return result?.error||(result?.models?.length?'已获取 '+result.models.length+' 个候选图像模型。':'');
      }
      function showModels(){
        refreshImages.disabled=loadingModels.has(activeImage);
        imageHint.textContent=refreshImages.disabled?'正在查询图像模型…':modelNote();`);
  swap('      showModels();\n      const effect=',`      showModels();
      if(draft.pet)loadImageModels(false);
      const effect=`);
  swap("activeImage=providerChoice.value;showModels();","$&loadImageModels(false);");
  swap("label('图像模型',modelSelect),manualRow", "label('图像模型',modelSelect),el('div',{class:'appearance-actions'},refreshImages,imageHint),manualRow");
  swap("        return value;\n      }\n      modelSelect.onchange=",`        const provider=customImages.find(k=>'@saved:'+k.id===activeImage)?.provider;
        const ids=imageCatalog.get(activeImage)?.models;
        return value||((!provider||provider==='venice')&&ids?.length?ids[0]:'');
      }
      modelSelect.onchange=`);
  fs.writeFileSync(file,s);
};
