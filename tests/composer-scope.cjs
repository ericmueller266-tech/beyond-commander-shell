const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {watchComposer, modalBlocks, signalScope} = require('../tools/composer-scope.cjs');
const {cacheDescriptor} = require('../tools/translation-vault.cjs');

test('Signal cache requires a live matching bubble and skips ephemeral content',()=>{
  const row={id:'m',conversationId:'room',text:'hello'};
  const state={conversations:[{id:'room'}],messages:[row]};
  const get=()=>cacheDescriptor(state,'room','m','hello',true);
  assert.deepEqual(get(),{kind:'bubble',room:'room',messageId:'m',force:true,isViewOnce:false,disappearing:false});
  for(const key of ['isViewOnce','viewOnce','expireTimer','expiresAt','expirationStartTimestamp','ephemeral','deletedForEveryone','isErased']){
    row[key]=true;assert.equal(get(),null);delete row[key];
  }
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
