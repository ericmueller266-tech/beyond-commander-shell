'use strict';

// 只在启用桌宠后载入。一次个性化对话框共用一个会话，预览和异步导入都随它失效。
async function createPetEditor(session,{fields,feedback,save,apply,draw,cacheAsset,defaultName}){
    const {staged,removed}=session;
    const library=await PetLibrary.list();
    const imageCatalog=new Map(),loadingModels=new Set();
    let keys=[],activeImage='',description='';
    try{keys=await window.bt.aiKeys?.()||[];}catch{}
    const customImages=keys.filter(k=>k.provider==='venice'||(k.provider==='custom'&&k.apiFormat==='chat'));
    const modelStore='cmd:pet-image-models:v1',petModelChoices=new Map();
    const services=['',...customImages.map(k=>'@saved:'+k.id)];
    try{
      const last=JSON.parse(localStorage.getItem(modelStore)||'{}');
      if(services.includes(last.service))activeImage=last.service;
      for(const s of services)if(typeof last.models?.[s]==='string')petModelChoices.set(s,last.models[s]);
    }catch{}
    let savedOpenAi=keys.find(k=>k.provider==='openai')||null;
    let savingKey=false;
    // 空服务名会让宿主重新选第一把密钥，图像生成和模型查询都要绑定当前显示的账号。
    const imageService=()=>activeImage||(savedOpenAi?.id?'@saved:'+savedOpenAi.id:'');
    function savePreferences(){
        const remembered=[...petModelChoices].filter(([,m])=>m.length<=200&&!/\s/.test(m)&&!m.includes('://'));
        localStorage.setItem(modelStore,JSON.stringify({service:activeImage,models:Object.fromEntries(remembered)}));
    }
    function controls(draft,label,slider){
      // 填过的 OpenAI 密钥存进指挥舱首页「AI 密钥」（加密保存），桌宠的 AI 形象、AI 动作以后都直接用
      async function rememberOpenAi(key){
        if(savingKey)return false;
        savingKey=true;
        try{
          const r=await window.bt.aiKeySave({provider:'openai',name:'OpenAI（桌宠）',key,model:''});
          if(!r?.ok||!r.id)throw Error(r?.error||'没有保存成功');
          const row=(await window.bt.aiKeys()).find(k=>k.provider==='openai'&&k.id===r.id);
          if(!row)throw Error('请在首页核对刚保存的账号。');
          savedOpenAi=row;
          secret.placeholder='已用指挥舱保存的密钥（'+row.mask+'），不用填';
          const hint=fields.querySelector('.pet-saved-key');
          if(hint)hint.textContent='使用指挥舱里保存的 OpenAI 密钥（'+row.mask+'）。';
          return true;
        }catch(e){feedback.textContent='密钥没有保存：'+e.message;return false;}
        finally{savingKey=false;}
      }
      // 右键菜单：每一项的名字、做哪个动作、说什么，可以排顺序、删掉、加新动作（保存后生效）
      const ROW_NAMES=['待机','向右跑','向左跑','挥手','跳跃','第 6 行','睡觉','奔跑','吃东西'];
      const BUILT_IN_LABELS={pat:'摸摸头',feed:'喂小鱼',play:'玩毛线球',rest:'打个盹'};
      const BUILT_IN_ROWS={pat:3,feed:8,play:4,rest:6};
      function petMenuEditor(){
        const asset=session.selectedAsset;if(!asset)return null;
        // 内置的奶橘 / 柯基 / 蜜桃兔：复制一份到「我的桌宠」，就能随便加动作、改菜单
        if(asset.breed||!draft.petSkin){
          const copy=btn('复制成我的桌宠，自由加动作',()=>{
            const mine={id:crypto.randomUUID(),name:asset.name,png:asset.png,rows:asset.rows||9};
            staged.set(mine.id,mine);adopt(mine);
            feedback.textContent='已复制成「'+mine.name+'」，现在可以加动作、改右键菜单，保存后生效。';
          });
          return el('details',{class:'pet-ai pet-menu',open:true},el('summary',{text:'右键菜单和动作'}),
            el('p',{class:'muted',text:'内置桌宠先复制成自己的，就能加新动作、改名字和台词、排菜单顺序。'}),el('div',{class:'appearance-actions'},copy));
        }
        const rowsNow=()=>Math.max(9,Math.min(16,session.selectedAsset.rows||9)),rows=rowsNow();
        const behavior=structuredClone(asset.behavior)||{actions:[],menu:[]};
        const byId=new Map((behavior.actions||[]).map(a=>[a.id,a]));
        let order=(behavior.menu||[]).filter(id=>id!=='-');
        if(!order.length)order=['pat','feed','play','rest',...(behavior.actions||[]).filter(a=>!BUILT_IN_LABELS[a.id]).map(a=>a.id)];
        const entries=order.map(id=>({id,...(byId.get(id)||{})}));
        let clickId=behavior.click||'pat';
        function commit(redraw){
          const actions=entries.map(e=>{const a={...e};if(BUILT_IN_LABELS[e.id]){if(a.label===BUILT_IN_LABELS[e.id])delete a.label;if(a.row===BUILT_IN_ROWS[e.id])delete a.row;}return a;});
          if(!entries.some(e=>e.id===clickId))clickId='pat';
          const next=PetLibrary.cleanBehavior({...behavior,actions,menu:entries.map(e=>e.id),click:clickId},rowsNow());
          session.selectedAsset={...session.selectedAsset,behavior:next||{actions:[],menu:[]}};staged.set(session.selectedAsset.id,session.selectedAsset);
          feedback.textContent='右键菜单已修改，保存后生效。';if(redraw)draw();
        }
        const levels=structuredClone(behavior.stages||[{name:'成长',at:1000,fx:'stars'},{name:'成熟',at:5000,fx:'ring'},{name:'最终形态',at:20000,fx:'stars'}]);
        const growth=el('details',{class:'pet-ai pet-growth'},el('summary',{text:'成长与进化'}));
        const chart=el('p',{class:'muted',role:'status',text:'成长图鉴 · 启用这只桌宠后可查看当前进度'});
        growth.append(chart);
        let progress=null,minutes=0;
        function updateChart(){
          if(progress==null)return;
          let done=0;while(levels[done]&&levels[done].at<=progress&&minutes>=(levels[done].minutes||0))done++;const next=levels[done];
          chart.textContent='成长图鉴 · 已解锁 '+(1+done)+' / '+(1+levels.length)+' · 累计 '+progress+' 字'+(next?' · 距下一阶段 '+Math.max(0,next.at-progress)+' 字'+(next.minutes?'，还需 '+Math.max(0,next.minutes-minutes)+' 分钟':''):' · 已全部解锁');
        }
        growth.addEventListener('toggle',async()=>{
          if(!growth.open)return;
          try{const g=(await window.bt.healthSnapshot())?.gallery;
            if(g?.asset===asset.id){progress=g.typed;minutes=g.minutes||0;updateChart();}
          }catch{}
        });
        const cards=el('div');
        const info=el('p',{class:'muted',role:'status'});
        function changeLevel(){
          updateChart();behavior.stages=levels;
          commit(false);info.textContent='保存后生效。';feedback.textContent='已修改桌宠成长设置。';
        }
        const moreLevel=btn('添加进化阶段',()=>{
          const at=levels.at(-1).at;
          if(levels.length>=5||at>=100000000)return;
          levels.push({at:Math.min(100000000,at+1000),name:'进化 '+(levels.length+1),fx:'stars'});
          changeLevel();paintLevels();
        });
        const routeText=el('input',{type:'text',maxlength:320,placeholder:'从幼年到成熟，逐步长出金色羽翼','aria-label':'整条进化路线描述'});
        let drawing=false,pendingRoute=null;
        const route=btn('生成缺少的形象',async()=>{
          const todo=levels.filter(s=>!s.rgba),model=selectedModel(),service=imageService();
          if(drawing||model===null||!todo.length){if(!todo.length)info.textContent='所有阶段已有形象。';return;}
          if(!service&&!savedOpenAi){info.textContent='请先在首页添加图像服务密钥。';return;}
          if(!routeText.value.trim()){routeText.focus();return;}
          const ticket=JSON.stringify([service,model,routeText.value,levels.map(x=>[x.at,x.name,!!x.rgba])]);
          if(!pendingRoute||pendingRoute.key!==ticket||Date.now()>pendingRoute.until){
            pendingRoute={key:ticket,until:Date.now()+30000};
            route.textContent='确认生成 '+todo.length+' 个形象';
            info.textContent='将向所选服务发送初始形象和描述，最多调用 '+todo.length+' 次，可能产生费用。已有形象不会覆盖。';
            return;
          }
          pendingRoute=null;route.textContent='生成缺少的形象';
          const prompt=routeText.value.trim(),snapshot=levels.slice(),identity=asset.id;
          drawing=true;route.disabled=true;
          try{
            const source=new Image();source.src=asset.png;await source.decode();
            const ref=el('canvas',{width:192,height:208});
            ref.getContext('2d').drawImage(source,0,0,96,104,0,0,192,208);
            const valid=()=>service===imageService()&&model===selectedModel()&&growth.isConnected&&session.selectedAsset?.id===identity&&snapshot.length===levels.length&&snapshot.every((v,j)=>v===levels[j]);
            for(const stage of todo){
              if(!valid())return;
              if(stage.rgba)continue;
              const pos=levels.indexOf(stage)+2;
              info.textContent='正在生成第 '+pos+' 阶段…';
              const result=await window.bt.generatePetPortrait(service,ref.toDataURL('image/png'),'保留参考角色身份和主色，透明背景，每格均为同一形象。共 '+(levels.length+1)+' 阶段，当前第 '+pos+' 阶段「'+stage.name+'」。'+prompt,model);
              if(!result?.png)throw Error('生成中断，已完成的形象可以保存。');
              const img=new Image();img.src=result.png;await img.decode();
              if(!valid())return;
              if(stage.rgba)continue;
              const c=el('canvas',{width:96,height:104}),ctx=c.getContext('2d');
              ctx.drawImage(img,0,0,img.width/2,img.height/2,0,4,96,96);
              const data=ctx.getImageData(0,0,96,104).data;
              if(!data.some((x,j)=>j%4===3&&x>10))throw Error('未生成可见形象，已停止。');
              stage.rgba=btoa(String.fromCharCode(...data));changeLevel();paintLevels();
            }
            info.textContent='路线生成完毕，保存后生效。';
          }catch(e){info.textContent=e.message||'生成中断，已完成的形象可以保存。';}
          finally{drawing=false;route.disabled=false;}
        });
        function paintLevels(){
          cards.replaceChildren();
          moreLevel.disabled=levels.length>=5||levels.at(-1).at>=100000000;
          levels.forEach((stage,i)=>{
            const tag='第 '+(i+2)+' 阶段';
            const name=el('input',{type:'text',maxlength:12,value:stage.name,'aria-label':tag+' 名称',oninput:e=>{stage.name=e.target.value.trim();changeLevel();}});
            const at=el('input',{type:'text',inputmode:'numeric',maxlength:9,value:String(stage.at),'aria-label':tag+' 字数'});
            at.onchange=()=>{
              const n=Number(at.value),min=(levels[i-1]?.at||0)+1,max=(levels[i+1]?.at||100000001)-1;
              if(!Number.isInteger(n)||n<min||n>max){
                at.value=String(stage.at);info.textContent=tag+' 需填写 '+min+' 到 '+max+' 之间的整数。';return;
              }
              stage.at=n;changeLevel();moreLevel.disabled=levels.length>=5||levels.at(-1).at>=100000000;
            };
            const fx=el('select',{'aria-label':tag+' 动画'},...['星光绽放','光环扩散','关闭动画'].map((text,k)=>el('option',{text,value:['stars','ring','off'][k]})));
            fx.value=stage.fx;fx.onchange=()=>{stage.fx=fx.value;changeLevel();};
            const preview=el('canvas',{width:96,height:104});
            preview.style.cssText='width:48px;height:52px;flex:none';
            const ctx=preview.getContext('2d',{willReadFrequently:true});
            preview.hidden=!stage.rgba;
            if(stage.rgba)ctx.putImageData(new ImageData(Uint8ClampedArray.from(atob(stage.rgba),c=>c.charCodeAt(0)),96,104),0,0);
            const file=el('input',{type:'file',accept:'image/png,image/webp,image/jpeg',hidden:true,'aria-label':tag+' 图片'});
            file.style.display='none';
            const upload=btn('上传图片生成形象',()=>file.click());
            upload.title='用所选图像服务把图片里的角色做成透明背景的桌宠形象';
            // 换上的形象要能直接删掉（以前藏在“更多设置”里，找不到）
            const reset=btn('删除形象',()=>{delete stage.rgba;changeLevel();paintLevels();info.textContent=tag+' 已恢复默认形象，保存后生效。';});
            reset.title='删掉这个阶段换上的图片，恢复默认形象';reset.hidden=!stage.rgba;
            // 上传的图片不再原样贴上去：用所选图像服务把图里的角色做成透明背景的桌宠形象（和“照片生成桌宠”一样）
            file.onchange=async()=>{
              const pic=file.files[0];file.value='';if(!pic)return;
              const model=selectedModel(),service=imageService();
              if(model===null)return;
              if(!service&&!savedOpenAi?.mask){info.textContent='上传图片做成桌宠形象需要图像服务：请先在首页添加图像服务密钥。';return;}
              upload.disabled=true;
              try{
                if(pic.size>8388608||!['image/png','image/webp','image/jpeg'].includes(pic.type))throw Error('请选择 8 MB 以内的 PNG、WebP 或 JPG。');
                const image=await createImageBitmap(pic);
                let ref;
                try{
                  if(image.width*image.height>16777216)throw Error('请选择 1600 万像素以内的图片。');
                  const k=Math.min(1,768/Math.max(image.width,image.height));
                  ref=el('canvas',{width:Math.max(1,Math.round(image.width*k)),height:Math.max(1,Math.round(image.height*k))});
                  ref.getContext('2d').drawImage(image,0,0,ref.width,ref.height);
                }finally{image.close();}
                info.textContent='正在把图片做成'+tag+'桌宠形象，可能要一两分钟，按服务账号计费…';
                const result=await window.bt.generatePetPortrait(service,ref.toDataURL('image/png'),'把参考图片里的角色做成桌面宠物形象：只保留角色本身，去掉所有背景、光效和文字，透明背景。保留角色的身份、主色和特征，每格均为同一形象。当前是第 '+(i+2)+' 阶段「'+(stage.name||tag)+'」。',model);
                if(!result?.png)throw Error('生成失败，请确认所选模型支持图像编辑。');
                const img=new Image();img.src=result.png;await img.decode();
                if(!growth.isConnected||!cards.contains(preview)||session.selectedAsset?.id!==asset.id)return;
                ctx.clearRect(0,0,96,104);ctx.drawImage(img,0,0,img.width/2,img.height/2,0,4,96,96);
                const data=ctx.getImageData(0,0,96,104).data;
                if(!data.some((x,j)=>j%4===3&&x>10))throw Error('未生成可见形象。');
                stage.rgba=btoa(String.fromCharCode(...data));preview.hidden=false;reset.hidden=false;changeLevel();
                info.textContent=tag+' 的桌宠形象已生成，保存后生效。';
              }catch(e){paintLevels();info.textContent='未更换形象。'+(e.message||'');}
              finally{upload.disabled=false;}
            };
            const see=btn('预览进化',async()=>{
              if(!stage.rgba){
                const source=new Image();source.src=asset.png;await source.decode();
                ctx.clearRect(0,0,96,104);ctx.drawImage(source,0,0,96,104,0,0,96,104);
                ctx.font='20px sans-serif';ctx.fillStyle=['#cf8e49','#97a4be','#ffbc1c','#1abfaa','#c37eef'][i];ctx.fillText('♛',38,20);
              }
              preview.hidden=false;
              if(stage.fx!=='off'&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
                preview.animate([{transform:'scale(1)'},{transform:'scale(.72)',filter:'brightness(1.65)'},{transform:'scale(1)'}],1600);
                const spark=el('span',{text:stage.fx==='stars'?'✦ ✧ ✦':'◯','aria-hidden':'true'});
                spark.style.cssText='position:absolute;color:#efaa19;pointer-events:none;font-size:20px';
                preview.after(spark);spark.animate([{opacity:0,transform:'scale(.4)'},{opacity:1},{opacity:0,transform:'scale(1.45)'}],1600).onfinish=()=>spark.remove();
              }
            });
            const idea=el('input',{type:'text',value:stage.name,maxlength:480,'aria-label':tag+' 进化描述'});
            const form=el('div',{},label('进化特征',idea),el('p',{class:'muted',text:'确认生成会把初始形象和描述发给当前图像服务，可能产生费用。'}));
            form.hidden=true;
            const ai=btn('AI 生成形象',async()=>{
              const model=selectedModel(),service=imageService();
              if(model===null)return;
              if(!service&&!savedOpenAi){info.textContent='请先在首页添加图像服务密钥。';return;}
              if(form.hidden){form.hidden=false;ai.textContent='确认生成';idea.focus();return;}
              const style=idea.value;
              if(!style?.trim()||!growth.isConnected)return;
              ai.disabled=true;info.textContent='正在生成'+tag+'形象…';
              try{
                const source=new Image();source.src=asset.png;await source.decode();
                const ref=el('canvas',{width:192,height:208});
                ref.getContext('2d').drawImage(source,0,0,96,104,0,0,192,208);
                const result=await window.bt.generatePetPortrait(service,ref.toDataURL('image/png'),'保留参考角色的身份、主色和特征。每格为同一角色的第 '+(i+2)+' 阶段形象，透明背景。'+style.trim().slice(0,480),model);
                if(!result?.png)throw Error('生成失败，请确认模型支持图像编辑。');
                const img=new Image();img.src=result.png;await img.decode();
                if(!growth.isConnected||!cards.contains(preview)||session.selectedAsset?.id!==asset.id)return;
                const w=96,h=96;
                ctx.clearRect(0,0,96,104);ctx.drawImage(img,0,0,img.width/2,img.height/2,0,4,w,h);
                const data=ctx.getImageData(0,0,96,104).data;
                if(!data.some((x,j)=>j%4===3&&x>10))throw Error('未生成可见形象。');
                stage.rgba=btoa(String.fromCharCode(...data));preview.hidden=false;reset.hidden=false;changeLevel();
              }catch(e){info.textContent=e.message||'生成失败，原形象已保留。';}
              finally{ai.disabled=false;form.hidden=true;ai.textContent='AI 生成形象';}
            });
            const drop=btn('移除阶段',()=>{levels.splice(i,1);changeLevel();paintLevels();});
            drop.disabled=levels.length===1;
            function override(key,title){
              const options=key==='click'?entries.map(e=>[e.id,e.label||BUILT_IN_LABELS[e.id]||e.id]):Array.from({length:rows},(_,j)=>[String(j),entries.find(e=>e.row===j)?.label||'图集动作 '+(j+1)]);
              const select=el('select',{'aria-label':tag+' '+title},el('option',{value:'',text:'沿用基础设置'}),...options.map(([value,text])=>el('option',{value,text})));
              select.value=stage[key]??'';
              select.onchange=()=>{if(!select.value)delete stage[key];else stage[key]=key==='click'?select.value:Number(select.value);changeLevel();};
              return label(title,select);
            }
            const duration=el('input',{type:'text',inputmode:'numeric',maxlength:5,value:String(stage.minutes||0),'aria-label':tag+' 活跃分钟'});
            duration.onchange=()=>{stage.minutes=Math.min(60000,Math.max(0,Math.trunc(Number(duration.value)||0)));duration.value=String(stage.minutes);changeLevel();};
            cards.append(el('h4',{text:tag}),label('阶段名称',name),label('累计字数',at),label('进化动画',fx),
              el('div',{class:'appearance-actions'},preview,file,upload,reset,see),el('details',{class:'pet-ai'},el('summary',{text:'更多设置'}),label('累计活跃分钟（0 表示仅按字数）',duration),override('idle','待机'),override('click','点击'),override('drag','拖动'),form,el('div',{class:'appearance-actions'},ai,drop)));
          });
        }
        growth.append(el('p',{class:'muted',text:'第 1 阶段为原始形象。按这只桌宠的累计输入字数解锁，最多 6 个阶段。右键桌宠 → 显示外观，可换回已解锁形象。'}),
          el('p',{class:'muted',text:'默认沿用原动作并增加装饰。可上传透明背景图片作为新形象，静态图自带浮动，指定图集动作时展示原图集。'}),cards,moreLevel,el('details',{class:'pet-ai'},el('summary',{text:'AI 生成整条进化路线'}),routeText,route),info);
        paintLevels();
        const rowOptions=()=>Array.from({length:rows},(_,i)=>el('option',{value:String(i),text:ROW_NAMES[i]||('第 '+(i+1)+' 行')}));
        const list=el('div',{class:'pet-menu-list'},...entries.map((e,i)=>{
          const name=el('input',{type:'text',maxlength:16,value:e.label||BUILT_IN_LABELS[e.id]||'','aria-label':'菜单名字',oninput:ev=>{e.label=ev.target.value.trim();commit();}});
          const motion=el('select',{'aria-label':'做哪个动作',onchange:ev=>{e.row=Number(ev.target.value);commit();}},...rowOptions());
          motion.value=String(Number.isInteger(e.row)?e.row:(BUILT_IN_ROWS[e.id]??3));
          const line=el('input',{type:'text',maxlength:40,value:(e.say||[])[0]||'',placeholder:BUILT_IN_LABELS[e.id]?'说的话（不填用默认）':'说的话（可不填）','aria-label':'说的话',oninput:ev=>{e.say=ev.target.value.trim()?[ev.target.value.trim()]:[];commit();}});
          const move=(d)=>{const j=i+d;if(j<0||j>=entries.length)return;[entries[i],entries[j]]=[entries[j],entries[i]];commit(true);};
          const up=btn('↑',()=>move(-1)),down=btn('↓',()=>move(1)),drop=btn('删除',()=>{entries.splice(i,1);commit(true);});
          drop.title='仅移除菜单项，图集动作保留';up.disabled=i===0;down.disabled=i===entries.length-1;up.title='上移';down.title='下移';
          return el('div',{class:'pet-menu-row'},name,motion,line,el('span',{class:'pet-menu-move'},up,down,drop));
        }));
        const newId=()=>'a'+Math.random().toString(36).slice(2,10);
        // 左键点它做什么：菜单里任意一项（默认摸摸头）
        const clickSel=el('select',{'aria-label':'左键点它',onchange:e=>{clickId=e.target.value;commit();}},
          ...entries.map(e=>el('option',{value:e.id,text:e.label||BUILT_IN_LABELS[e.id]||e.id})));
        if(!entries.some(e=>e.id==='pat'))clickSel.prepend(el('option',{value:'pat',text:BUILT_IN_LABELS.pat}));
        clickSel.value=clickId;
        function preset(key,title){
          const sel=el('select',{'aria-label':title},el('option',{value:'',text:'默认'}),
            ...Array.from({length:rows},(_,i)=>el('option',{value:String(i),text:entries.find(e=>e.row===i)?.label||'图集动作 '+(i+1)})));
          sel.value=behavior[key]??'';
          sel.onchange=()=>{behavior[key]=sel.value===''?null:Number(sel.value);commit(false);};
          return label(title,sel);
        }
        const roam=el('input',{type:'checkbox','aria-label':'空闲时全屏漫游'});
        roam.checked=!!behavior.roam;
        roam.onchange=()=>{behavior.roam=roam.checked;commit(false);};
        const clicker=label('左键点击',clickSel);
        const add=btn('添加菜单项',()=>{entries.push({id:newId(),label:'新动作',row:3,seconds:1.5});commit(true);});
        // 做新动作：模板（免费、马上出来）或 AI 画（用自己的 OpenAI 密钥）。做好的动作接到图集后面，自动加进右键菜单
        const full=rows>=16;
        const target=el('select',{'aria-label':'图集动作位置'},el('option',{value:'',text:full?'已满，请选择旧动作':'追加新动作'}),
          ...Array.from({length:rows-9},(_,i)=>{
            const row=i+9,name=entries.filter(e=>e.row===row).map(e=>e.label||BUILT_IN_LABELS[e.id]).join('、');
            return el('option',{value:String(row),text:'第 '+(row+1)+' 行 · '+(name||'未加入菜单')});
          }));
        const status=el('p',{class:'muted'});
        let busy=false,confirmed='';
        const remove=btn('删除动作',()=>run(null,''));
        function refresh(){
          confirmed='';remove.textContent='删除动作';
          const chosen=!!target.value;
          fromTemplate.textContent=chosen?'用模板替换':'用模板做新动作';fromAi.textContent=chosen?'AI 替换动作':'AI 画动作';
          remove.disabled=!chosen;
          fromTemplate.disabled=fromAi.disabled=full&&!chosen;
          status.textContent=chosen?'制作将替换该行动画，保留绑定。删除会移除关联的自定义菜单，相关设置恢复默认。'+(Number(target.value)<11?'第 10、11 行可能用于视线跟随。':''):'图集 '+rows+' / 16 行。'+(full?'选择旧动作即可替换或删除。':'');
        }
        target.onchange=refresh;
        async function run(make,name){
          if(busy||!target.isConnected||session.selectedAsset?.id!==asset.id)return;
          const row=target.value?Number(target.value):null;
          if(row===null&&(full||!make))return;
          if(!make&&confirmed!==target.value){
            confirmed=target.value;remove.textContent='确认删除第 '+(row+1)+' 行';return;
          }
          if(make&&entries.length>=24&&!entries.some(e=>e.row===row)){
            feedback.textContent='菜单已满，请先移除一个菜单项。';return;
          }
          const source=session.selectedAsset;
          busy=true;save.disabled=true;target.disabled=remove.disabled=fromTemplate.disabled=fromAi.disabled=true;
          try{
            const res=make?await make({...source,replaceRow:row}):await PetLibrary.removeMotion(source,row);
            if(!target.isConnected||session.selectedAsset?.id!==source.id||session.selectedAsset.png!==source.png)return;
            if(!make){
              const shift=(obj,key)=>{
                if(obj[key]===row)delete obj[key];else if(obj[key]>row)obj[key]--;
              };
              for(let i=entries.length-1;i>=0;i--){
                const e=entries[i];
                if(e.row===row&&!BUILT_IN_LABELS[e.id])entries.splice(i,1);
                else shift(e,'row');
              }
              for(const item of [behavior,...(behavior.stages||[])]){
                shift(item,'idle');shift(item,'drag');
                if(item.click&&!BUILT_IN_LABELS[item.click]&&!entries.some(e=>e.id===item.click))delete item.click;
              }
            }else{
              const bound=entries.filter(e=>e.row===res.row);
              if(!bound.length)entries.push({id:newId(),label:name.slice(0,16),row:res.row,seconds:2});
              else if(bound.length===1&&!BUILT_IN_LABELS[bound[0].id])bound[0].label=name.slice(0,16);
            }
            session.selectedAsset={...session.selectedAsset,png:res.png,rows:res.rows};commit(true);
            feedback.textContent=(!make?'已腾出一行动作空间':row===null?'新动作「'+name.slice(0,16)+'」已加进右键菜单':'已替换第 '+(row+1)+' 行动作')+'，保存后生效。';
          }catch(e){feedback.textContent='没做成：'+e.message;}
          finally{busy=false;save.disabled=false;target.disabled=false;refresh();}
        }
        const kinds=el('select',{'aria-label':'动作模板'},...Object.entries(PetLibrary.motions).map(([k,v])=>el('option',{value:k,text:v})));
        const fromTemplate=btn('用模板做新动作',()=>run(a=>PetLibrary.addMotion(a,kinds.value),PetLibrary.motions[kinds.value]));
        const wish=el('input',{type:'text',maxlength:60,placeholder:'例如，展开翅膀绕屏飞行','aria-label':'AI 动作描述'});
        // 密钥：用指挥舱首页「AI 密钥」里保存的 OpenAI 密钥；没有就在这里填一次，自动存进去，以后不用再填
        const aiKey=savedOpenAi?null:el('input',{type:'password',autocomplete:'off',placeholder:'OpenAI API 密钥','aria-label':'AI 动作密钥'});
        if(aiKey)aiKey.hidden=!!activeImage;
        const fromAi=btn('AI 画动作',async()=>{
          const text=wish.value.trim(),model=selectedModel();
          if(model===null)return;
          if(aiKey&&!providerChoice.value&&(!savedOpenAi||aiKey.value.trim())){
            const key=aiKey.value.trim();
            if(!key){feedback.textContent='请填写 OpenAI API 密钥，填一次就会保存在指挥舱里。';return;}
            fromAi.disabled=true;
            const saved=await rememberOpenAi(key);
            fromAi.disabled=false;
            if(!saved||!fromAi.isConnected||activeImage||aiKey.value.trim()!==key||text!==wish.value.trim())return;
            aiKey.value='';
          }
          const service=imageService();
          feedback.textContent='AI 正在画 8 帧动作，可能要一两分钟，按你的 API 账号计费…';
          await run(a=>PetLibrary.addAiMotion(a,text,service,model),text||'新动作');
        },'primary');
        refresh();
        const makers=el('div',{class:'pet-menu-make'},
          el('div',{class:'appearance-actions'},el('b',{text:'图集动作'}),target,remove),status,
          el('div',{class:'appearance-actions'},el('b',{text:'做新动作'}),kinds,fromTemplate),
          el('div',{class:'appearance-actions'},el('b',{text:'AI 画动作'}),wish,aiKey,fromAi),
          el('p',{class:'muted',text:'动作名含「绕屏」或「喷火」可触发特效。待机图会发给所选服务，按账号计费。'},savedOpenAi?el('span',{class:'pet-saved-key',hidden:!!activeImage,text:'使用指挥舱里保存的 OpenAI 密钥（'+savedOpenAi.mask+'）。'}):null));
        const hidden=Object.keys(BUILT_IN_LABELS).filter(id=>!entries.some(e=>e.id===id));
        const restore=hidden.length?btn('加回内置动作',()=>{for(const id of hidden)entries.push({id});commit(true);}):null;
        return el('details',{class:'pet-ai pet-menu',open:true},el('summary',{text:'右键菜单和动作'}),
          el('p',{class:'muted',text:'关闭漫游时，桌宠会留在你放置的位置。'}),
          clicker,preset('idle','待机'),preset('drag','拖动'),label('空闲时全屏漫游',roam),
          growth,el('h4',{text:'右键菜单'}),el('p',{class:'muted',text:'这里删除的是菜单项。要腾出空间，请在下方「图集动作」中删除对应行。'}),list,el('div',{class:'appearance-actions'},add,restore),makers);
      }
      function adopt(asset){
        session.selectedAsset=asset;cacheAsset(asset);
        if(asset?.breed)draft.breed=asset.breed;
        draft.petSkin=asset?.breed?'':(asset?.id||'');draft.petImage='';
        draft.name=asset?asset.name.slice(0,24):defaultName;
        apply(draft);draw();
      }
      function importPet(title,kind,accept){
        const input=el('input',{type:'file',hidden:true,accept,'aria-label':title,onchange:async()=>{
          const file=input.files[0];if(!file)return;
          const ticket=++session.version;save.disabled=true;feedback.textContent='正在准备桌宠预览…';
          try{
            const asset=kind==='cartoon'?await PetLibrary.photo(file,draft.breed):await PetLibrary[kind](file);
            if(!session.alive||ticket!==session.version)return;
            staged.set(asset.id,asset);adopt(asset);feedback.textContent='桌宠已生成预览，保存后加入我的桌宠。';
          }catch(e){if(session.alive&&ticket===session.version)feedback.textContent='桌宠导入失败：'+e.message;}
          finally{if(session.alive&&ticket===session.version)save.disabled=false;input.value='';}
        }});
        return el('span',{},input,btn(title,()=>input.click()));
      }
      const choicesById=new Map(library.map(asset=>[asset.id,asset]));
      for(const [id,asset] of staged)choicesById.set(id,asset);
      const selector=el('select',{'aria-label':'我的桌宠',onchange:async e=>{
        const id=e.target.value,ticket=++session.version;save.disabled=true;
        try{const asset=staged.get(id)||(id?await PetLibrary.get(id):await PetLibrary.builtin(draft.breed));
          if(session.alive&&ticket===session.version)adopt(asset);
        }catch(err){if(session.alive&&ticket===session.version)feedback.textContent=err.message;}
        finally{if(session.alive&&ticket===session.version)save.disabled=false;}
      }},el('option',{value:'',text:draft.petImage?'原有桌宠':'Q 版 · '+PetLibrary.breeds[draft.breed]}),...[...choicesById.values()].filter(a=>!removed.has(a.id)).map(a=>el('option',{value:a.id,text:a.name})));
      selector.value=draft.petSkin||'';
      async function useBreed(breed){
        const ticket=++session.version;save.disabled=true;
        try{const asset=await PetLibrary.builtin(breed);if(session.alive&&session.version===ticket)adopt(asset);}
        catch(e){feedback.textContent=e.message;}
        finally{if(session.alive&&session.version===ticket)save.disabled=false;}
      }
      const choices=el('div',{class:'pet-choices'},...Object.entries(PetLibrary.breeds).map(([id,name])=>{
        const button=btn('',()=>useBreed(id));
        const art=el('span',{class:'pet-icon'});art.style.backgroundImage='url("pet-'+id+'.webp")';
        button.append(art,name);button.setAttribute('aria-pressed',String(!draft.petSkin&&!draft.petImage&&id===draft.breed));
        return button;
      }));
      const providerChoice=el('select',{'aria-label':'桌宠图像服务'},
        el('option',{value:'',text:'OpenAI'}),
        ...customImages.map(k=>el('option',{value:'@saved:'+k.id,text:k.provider==='venice'?'Venice AI · '+k.name:k.name,title:k.name+' · '+k.model+' · '+k.baseUrl})));
      providerChoice.value=activeImage;
      const modelSelect=el('select',{'aria-label':'桌宠图像模型'});
      const modelInput=el('input',{type:'text',maxlength:200,placeholder:'服务商提供的模型 ID','aria-label':'自定义图像模型 ID'});
      const manualRow=label('自定义模型 ID',modelInput);
      const refreshImages=btn('刷新模型',()=>loadImageModels(true));
      const imageHint=el('p',{class:'muted',role:'status'});
      async function loadImageModels(force){
        const service=imageService();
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
        if(session.alive&&draft.pet&&service===imageService()){
          if(modelSelect.isConnected&&modelSelect.value!=='@manual')showModels();
          for(const node of fields.querySelectorAll('[data-pet-refresh]'))node.disabled=false;
          for(const node of fields.querySelectorAll('[data-pet-model-hint]'))node.textContent=modelNote();
        }
      }
      refreshImages.dataset.petRefresh='';imageHint.dataset.petModelHint='';
      function modelNote(){
        const result=imageCatalog.get(imageService());
        return result?.error||(result?.models?.length?'已获取 '+result.models.length+' 个候选图像模型。':'');
      }
      function showModels(){
        refreshImages.disabled=loadingModels.has(imageService());
        imageHint.textContent=refreshImages.disabled?'正在查询图像模型…':modelNote();
        providerChoice.title=providerChoice.selectedOptions[0]?.title||'OpenAI';
        const profile=customImages.find(k=>'@saved:'+k.id===activeImage);
        const ids=imageCatalog.get(imageService())?.models || (profile?.provider==='venice'?['gpt-image-1-5-edit']:profile?[...new Set(customImages.filter(k=>k.baseUrl===profile.baseUrl).map(k=>k.model).filter(Boolean))]:['gpt-image-2.5-sunburst','gpt-image-2.6-sunburst']);
        const current=petModelChoices.get(activeImage)||'';
        modelSelect.replaceChildren(el('option',{value:'',text:profile?.provider==='custom'?'跟随密钥 · '+profile.model:'自动选择'}),
          ...ids.map(m=>el('option',{value:m,text:m})),el('option',{value:'@manual',text:'手动输入模型 ID…'}));
        modelSelect.value=current&&!ids.includes(current)?'@manual':current;
        modelInput.value=modelSelect.value==='@manual'?current:'';
        manualRow.hidden=modelSelect.value!=='@manual';
        modelSelect.title=modelSelect.selectedOptions[0].text;
      }
      function selectedModel(){
        const value=modelSelect.value==='@manual'?modelInput.value.trim():modelSelect.value;
        if(modelSelect.value==='@manual'&&(!value||/\s/.test(value)||value.includes('://'))){
          feedback.textContent='请填写服务商提供的图像模型 ID。';modelInput.focus();return null;
        }
        const provider=customImages.find(k=>'@saved:'+k.id===activeImage)?.provider;
        const ids=imageCatalog.get(imageService())?.models;
        return value||((!provider||provider==='venice')&&ids?.length?ids[0]:'');
      }
      modelSelect.onchange=()=>{
        manualRow.hidden=modelSelect.value!=='@manual';
        modelSelect.title=modelSelect.selectedOptions[0].text;
        petModelChoices.set(activeImage,manualRow.hidden?modelSelect.value:modelInput.value.trim());
        if(!manualRow.hidden)modelInput.focus();
      };
      modelInput.oninput=()=>petModelChoices.set(activeImage,modelInput.value.trim());
      showModels();
      if(draft.pet)loadImageModels(false);
      const effect=el('textarea',{maxlength:600,rows:3,placeholder:'效果描述，例如水彩写实、自然比例、待机时收起翅膀。留空使用默认 Q 版。','aria-label':'桌宠效果描述'});
      effect.value=description;effect.oninput=()=>description=effect.value;
      providerChoice.onchange=()=>{
        activeImage=providerChoice.value;showModels();loadImageModels(false);
        const actionKey=fields.querySelector('[aria-label="AI 动作密钥"]');
        for(const input of [secret,actionKey])if(input){input.hidden=!!activeImage;if(activeImage)input.value='';}
        const hint=fields.querySelector('.pet-saved-key');
        if(hint)hint.hidden=!!activeImage;
      };
      const secret=el('input',{type:'password',autocomplete:'off',placeholder:savedOpenAi?'已用指挥舱保存的密钥（'+savedOpenAi.mask+'），不用填':'OpenAI API 密钥（填一次就保存）','aria-label':'图像 API 密钥'});
      secret.hidden=!!activeImage;
      const reference=el('input',{type:'file',hidden:true,accept:'image/jpeg,image/png,image/webp','aria-label':'AI 参考照片'});
      const chooseReference=btn('选参考照片',()=>reference.click());
      reference.onchange=()=>{chooseReference.textContent=reference.files[0]?.name.slice(0,20)||'选参考照片';};
      const generate=btn('上传并生成',async()=>{
        const file=reference.files[0],model=selectedModel(),key=secret.value.trim();
        if(model===null||savingKey)return;
        if(!file||(!activeImage&&!secret.value.trim()&&!savedOpenAi)){feedback.textContent='请先选择参考照片并填写密钥。';return;}
        if(key){
          generate.disabled=true;
          const saved=await rememberOpenAi(key);
          generate.disabled=false;
          if(!saved||!session.alive||!generate.isConnected||activeImage||secret.value.trim()!==key||reference.files[0]!==file)return;
        }
        const service=imageService();
        const ticket=++session.version;save.disabled=generate.disabled=true;
        feedback.textContent='正在生成桌宠形象，可能需要几分钟。生成成功后会存入我的桌宠。';
        try{
          const pending=PetLibrary.portrait(file,service,description.trim(),model);secret.value='';
          const asset=await pending;
          try{await PetLibrary.commit([asset],[]);}
          catch{
            if(session.alive){
              // 入库失败也要保留已付费的结果，但不能替换等待期间选中的另一只桌宠。
              staged.set(asset.id,asset);
              if(ticket===session.version){
                adopt(asset);
                feedback.textContent='形象已生成，桌宠库写入失败。可重试保存或导出主题包，无需重新付费生成。';
              }else{
                fields.querySelector('[aria-label="我的桌宠"]')?.add(new Option(asset.name,asset.id));
                feedback.textContent='新形象尚未入库，已暂存到「我的桌宠」。当前选择未改变，请重试保存。';
              }
            }else status('形象已生成，但桌宠库存储失败。','warn');
            return;
          }
          if(!session.alive||ticket!==session.version){status('新形象已存入我的桌宠。');return;}
          library.push({id:asset.id,name:asset.name});adopt(asset);feedback.textContent='已生成，保存即可使用。';
        }catch(e){if(session.alive)feedback.textContent=e.message;else status(e.message,'warn');}
        finally{generate.disabled=false;if(session.alive&&ticket===session.version)save.disabled=false;}
      },'primary');
      const ai=el('details',{class:'pet-ai'},el('summary',{text:'AI 定制形象与风格'}),
        el('p',{class:'muted',text:'参考照片会发给所选服务。自定义接口需支持 /images/edits 和透明 PNG，按你的 API 账号计费。密钥保存在指挥舱首页「AI 密钥」里（加密），以后不用再填。'}),
        effect,el('div',{class:'appearance-actions'},secret,reference,chooseReference,generate));
      const preview=el('div',{class:'pet-preview',role:'img','aria-label':'桌宠待机预览'});
      if(session.selectedAsset){preview.style.backgroundImage='url("'+session.selectedAsset.png+'")';preview.style.backgroundSize='768px auto';}
      else preview.hidden=true;
      return [choices,label('我的桌宠',selector),preview,
            el('div',{class:'pet-tools'},importPet('原图做动效','photo','image/jpeg,image/png,image/webp'),
              importPet('照片配色 · '+PetLibrary.breeds[draft.breed],'cartoon','image/jpeg,image/png,image/webp'),
              importPet('导入宠物包','pack','.zip'),btn('导出桌宠和动作',async()=>{
                try{
                  const asset=session.selectedAsset;
                  if(!asset?.png)throw Error('请先选择桌宠');
                  const image=new Image();image.src=asset.png;await image.decode();
                  const atlas=document.createElement('canvas');atlas.width=1536;atlas.height=image.height*2;
                  const ctx=atlas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(image,0,0,atlas.width,atlas.height);
                  const png=await new Promise(resolve=>atlas.toBlob(resolve,'image/png'));
                  const meta={displayName:asset.name||draft.name,spritesheetPath:'spritesheet.png',...PetLibrary.cleanBehavior(asset.behavior,image.height/104)};
                  const zip=fflate.zipSync({'pet.json':new TextEncoder().encode(JSON.stringify(meta)),'spritesheet.png':new Uint8Array(await png.arrayBuffer())},{level:0});
                  const url=URL.createObjectURL(new Blob([zip],{type:'application/zip'}));
                  const a=document.createElement('a');a.download='桌宠.zip';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
                }catch(e){feedback.textContent='导出失败：'+e.message;}
              }),btn('下载更多桌宠',()=>window.bt.openPetGallery()),
              ...(draft.petSkin?[btn('移出我的桌宠',()=>{
              const id=draft.petSkin;staged.delete(id);removed.add(id);useBreed(draft.breed);
              feedback.textContent='保存后移除，取消可保留原来的桌宠。';
            })]:[])),
            el('p',{class:'muted',text:'左键摸摸，拖动挪位置，右键喂食、玩耍或休息。'}),label('图像与动作服务',providerChoice),label('图像模型',modelSelect),el('div',{class:'appearance-actions'},refreshImages,imageHint),manualRow,el('p',{class:'muted',text:'形象与动作共用此模型。手动指定后，生成失败不会自动切换模型。'}),petMenuEditor(),ai,label('名字',el('input',{type:'text',maxlength:24,value:draft.name,oninput:e=>{draft.name=e.target.value;apply(draft);}})),
            slider('大小','size',36,144),label('靠左停放',el('input',{type:'checkbox',checked:draft.left,onchange:e=>{draft.left=e.target.checked;apply(draft);}}))];
    }
    return {controls,savePreferences};
}
