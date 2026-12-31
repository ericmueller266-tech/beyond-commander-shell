  async function readWall(file){return file.type.startsWith('video/')?WallVideo.read(file):{...await readImage(file,true),video:''};}
  async function readImage(file,wall) {
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>16*1024*1024)
      throw Error('请选择 16 MB 以内的 JPG、PNG 或 WebP 图片。');
    const bitmap=await createImageBitmap(file);
    try {
      const limit=wall?1920:256, scale=Math.min(1,limit/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d'); ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const src=canvas.toDataURL('image/webp',.82);
      if(!validImage(src)) throw Error('图片细节过多，请选尺寸小一些的图片。');
      return {src,sample:wall?palette.getColor(canvas,{algorithm:'dominant'}).hex:''};
    } finally {bitmap.close();}
  }
  function shortcutIconRow(){
    const prev=el('img',{class:'sc-icon-prev',alt:'',src:'brand-light.png'}), note=el('small',{class:'sc-icon-note',text:'用在桌面快捷方式和任务栏上。'});
    const picker=el('input',{type:'file',hidden:true,accept:'.ico,.png,.jpg,.jpeg,.bmp,image/png,image/jpeg,image/bmp,image/x-icon'});
    const say=(t,warn)=>{note.textContent=t;note.classList.toggle('warn',!!warn);};
    const show=r=>{prev.src=r?.icon||'brand-light.png';};
    let busy=false,updated=false;
    async function run(o,done){
      if(busy)return;busy=true;row.classList.add('busy');say('正在更新图标…');
      try{
        const result=await window.bt.shortcutIcon(o);
        // 恢复默认值返回含空 icon 的对象，宿主操作失败则整个结果为空。
        if(!result||(result.icon!==null&&typeof result.icon!=='string'))throw Error('图标没能更新，请稍后再试。');
        updated=true;show(result);useIcon(result.icon);say(done);
      }catch(e){say(e?.message||'图标没能更新，请稍后再试。',true);}finally{busy=false;row.classList.remove('busy');}
    }
    picker.onchange=()=>{
      const file=picker.files[0];picker.value='';if(!file)return;
      if(file.size>8e6){say('图片太大了（最大 8 MB）。',true);return;}
      const r=new FileReader();r.onload=()=>run({op:'set',data:String(r.result),name:file.name},'已换成新图标：桌面快捷方式和任务栏都更新了。');r.onerror=()=>say('图片读不出来，请换一张。',true);r.readAsDataURL(file);
    };
    window.bt.shortcutIcon?.({op:'get'}).then(r=>{if(!updated)show(r);},()=>{});
    const row=el('div',{class:'sc-icon-row'},el('span',{class:'sc-icon-tile'},prev),el('div',{class:'sc-icon-main'},el('b',{text:'桌面快捷方式图标'}),note),
      el('span',{class:'sc-icon-actions'},btn('选择图片或 ICO',()=>picker.click()),btn('恢复默认图标',()=>run({op:'reset'},'已恢复默认图标。'))));
    return row;
  }
