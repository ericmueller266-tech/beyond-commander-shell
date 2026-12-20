const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {watchComposer, modalBlocks, signalScope} = require('../tools/composer-scope.cjs');
const {cacheDescriptor,pageTranslations} = require('../tools/translation-vault.cjs');

test('Chinese bubble history uses the actual target language',()=>{
  const {patch}=require('../tools/translation-vault.cjs');
  // Keep the upstream fragments unrelated to the cache lookup as inert fixture lines.
  const fragments=[...patch.toString().matchAll(/^  swap\((['"])(.*?)\1,/gm)].map(m=>m[2]);
  const context='...(context.length?[contextSignature(context)]:[])';
  const lookup='k=cacheIdentity(account,id,message,text,to)';
  const generated=patch([...fragments.filter(s=>!s.includes('k=cacheIdentity')),context,context,lookup].join('\n'));
  const target=generated.match(/const core=globalThis\.__btTranslateCore,to=.*?done=.*?;/)[0];
  const key=generated.match(/^k=cacheIdentity.*$/m)[0];
  const env={__btTranslateCore:{isChineseText:()=>true,isCantoneseText:()=>false},
    chat:'room',msg:{id:'m'},configRev:1,account:'a',id:'room',message:'m',source:'你好',text:'你好',lane:'bubble',mode:'translate',
    nativeVariant:()=>null,bubbleContext:[],cacheIdentity:(...parts)=>JSON.stringify(parts)};
  const done=lang=>vm.runInNewContext(target+'done',{...env,cfg:{lang}});
  assert.notEqual(done('en'),done('fr'));
  const get=lang=>vm.runInNewContext(target+key,{...env,cfg:{lang}});
  assert.notEqual(get('en'),get('fr'));
  env.__btTranslateCore.isCantoneseText=()=>true;
  assert.equal(done('en'),done('fr'));
  assert.equal(get('en'),get('fr'));
});

test('Signal cache requires a live matching bubble and skips ephemeral content',()=>{
  const row={id:'m',conversationId:'room',text:'hello'};
  const state={conversations:[{id:'room'}],messages:[row]};
  const get=()=>cacheDescriptor(state,'room','m','hello',true);
  assert.deepEqual(get(),{kind:'bubble',room:'room',messageId:'m',force:true,isViewOnce:false,disappearing:false});
  for(const key of ['isViewOnce','viewOnce','expireTimer','expiresAt','expirationStartTimestamp','ephemeral','deletedForEveryone','isErased']){
    row[key]=true;assert.equal(get(),null);delete row[key];
  }
  state.conversations[0].viewOnce=true;assert.equal(get(),null);delete state.conversations[0].viewOnce;
  state.conversations[0].expireTimer=60;assert.equal(get(),null);
  state.conversations[0].expireTimer=0;row.conversationId='other';assert.equal(get(),null);
});

test('async draft write requires the same reply and an unobstructed composer',()=>{
  let quote=null,dialogs=[];
  const input={isConnected:true,value:'draft',closest:()=>({querySelector:()=>quote})};
  const state={replyTo:{messageId:'a'}};
  const [web,signal]=vm.runInNewContext(modalBlocks+'\n'+watchComposer+'\n'+signalScope+'\n[watchComposer,signalScope]',{
    document:{querySelectorAll:()=>dialogs},getComputedStyle:()=>({visibility:'visible'})
  });
  const plain=web(input);
  quote={dataset:{id:'a'},textContent:'first'};
  assert.equal(plain(),false);
  const reply=web(input),native=signal(state,input);
  assert.ok(reply()&&native());
  quote.dataset.id='b';state.replyTo.messageId='b';
  assert.ok(!reply()&&!native());
  const next=web(input),same=signal(state,input);
  dialogs=[{contains:()=>false,closest:()=>null,getClientRects:()=>[{}]}];
  assert.ok(!next()&&!same());
  dialogs[0].contains=()=>true;
  assert.ok(next()&&same());
  input.value='edited';assert.equal(same(),false);
  quote=null;assert.equal(next(),false);
});

test('Signal page cache drops expired, deleted and edited messages and rejects view-once',()=>{
  const page=pageTranslations(),row={id:'1',conversationId:'room',text:'hello'};
  const state={activeId:'room',messages:[row]};
  const put=()=>page.put('key',state,'room','1','hello','translated');
  for(const flag of ['viewOnce','isViewOnce','isErased','deletedForEveryone']){
    row[flag]=true;put();assert.equal(page.get('key'),undefined);delete row[flag];
  }
  put();assert.equal(page.get('key'),'translated');
  assert.equal(pageTranslations().get('key'),undefined);
  row.expiresAt=Date.now()-1;page.reconcile(state);assert.equal(page.get('key'),undefined);
  delete row.expiresAt;put();row.text='edit';page.reconcile(state);assert.equal(page.get('key'),undefined);
});
