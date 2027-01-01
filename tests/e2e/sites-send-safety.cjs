// Exercise the actual document-start lock, MAIN guard and isolated translator.
// No external site, translation service or real account is used.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {attach,store,hooks,readEditor}=require('./inject-host.cjs');
const chatRoutes=[
  'www.messenger.com/t/123', 'www.facebook.com/messages/t/123',
  'www.instagram.com/direct/t/123/', 'instagram.com/direct/t/123/',
  'voice.google.com/u/0/messages', 'www.textnow.com/messaging',
  'web.snapchat.com/', 'www.snapchat.com/web', 'www.pof.com/inbox','pof.com/inbox',
  'badoo.com/messages/123', 'usc1.badoo.com/pt/messages/123'
];
const sites=['web.whatsapp.com/',...chatRoutes,'www.facebook.com/','www.instagram.com/','instagram.com/'];
const editorKind=site=>site.includes('messenger')||site.includes('whatsapp')?'lexical':
  site.includes('facebook')?'draft':site.startsWith('www.instagram')?'slate':
  site.startsWith('instagram')?'prose':site.includes('snapchat')?'react':
  site.startsWith('pof.com')?'input':'textarea';
const fixture=(site,wide=false)=>{
  const popup=/^(?:www\.)?(?:facebook|instagram)\.com\/$/.test(site);
  const snap=site.includes('snapchat.com')&&site.endsWith('?enter');
  const sendLabel=site.includes('whatsapp')?'Save edit':site.includes('messenger.com')?'Press enter to send':site.includes('facebook.com')?'按 Enter 键发送':'Send';
  const field=editorKind(site)==='input'?'<input type="text" id="entry" aria-label="Message">':
    editorKind(site)!=='textarea'
    // The native edit path and the new-message overlay have separate contracts.
    ? '<div id="entry" contenteditable="true" role="textbox" aria-label="Message"></div>'
    : '<textarea id="entry" placeholder="Message" class="csms-chat-controls-base-input-message__field"></textarea>';
  return `<!doctype html><meta charset="utf-8"><div id="app"><div id="side"><div id="pane-side"></div></div>
  <main id="main" data-conversation-id="chat-123"><header><span title="Alice">Alice</span></header><div id="conversation-message-list" data-id="false_123456789@c.us_ABC"></div>
  <footer ${popup?'role="dialog"':''}>
    <form class="${snap?'chat-input':'csms-chat-composer-frame'}">
      <div class="${snap?'chat-composer-content':'csms-chat-composer-frame__content'}">${field.replace('id="entry"','id="entry" style="width:'+(wide||site.includes('whatsapp')?480:110)+'px;min-height:34px"')}</div>
      ${snap?'<button type="button" aria-label="Emoji">😊</button>':'<div class="csms-chat-composer-frame__action"><button id="go" type="button" '+(site.includes('whatsapp')?'data-icon="checkmark" ':'')+'class="csms-chat-composer-action--active" aria-label="'+sendLabel+'">'+(sendLabel==='Send'?'Send':'')+'</button></div>'}
    </form>
  </footer></main></div>
  <script>
    window.sent=[];
    const box=document.getElementById('entry'),button=document.getElementById('go');
    const record=e=>{sent.push([e.type,box.value??box.textContent]);e.preventDefault()};
    for(const type of ['pointerdown','pointerup','mousedown','mouseup','touchstart','touchend','click'])
      button?.addEventListener(type,record);
    for(const type of ['keydown','keypress','keyup'])
      document.addEventListener(type,e=>{if(e.key==='Enter'&&!e.shiftKey||e.target===button&&e.key===' ')record(e)});
    box.addEventListener('beforeinput',e=>{if(e.inputType==='insertParagraph')record(e)});
    document.querySelector('form').addEventListener('submit',record);
  </script>`;
};

// Exercise the editor contracts separately from the DOM, including a
// late change between the host read and the website's click handler.
function mountEditor(box,kind) {
  const state=box.dataset.initial===undefined?window:(box.fixture={});
  state.draft=box.dataset.initial??'你好';
  if(state===window)window.editEvents=[];
  const native=box.matches('textarea,input');
  const props=box.__reactProps$chat={contentEditable:!native};
  const lines=()=>state.draft.split('\n');
  const blocks=()=>lines().map(text=>({type:'paragraph',children:[{type:'text',text}]}));
  const fiber=box.__reactFiber$chat={stateNode:box,return:{memoizedProps:{}}};
  if(native){
    box.chooseEmoji=emoji=>{
      box.value+=emoji;
      box.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:emoji}));
    };
    box._valueTracker={getValue:()=>state.draft};
    Object.defineProperty(props,'value',{get:()=>state.draft});
    box.value=state.draft;
    box.addEventListener('input',()=>{state.draft=box.value;});
  }else{
    box.style.whiteSpace='pre-wrap';
    if(kind==='lexical'){
      box.dataset.lexicalEditor='true';
      fiber.dependencies={firstContext:{memoizedValue:[{
        getRootElement:()=>box,getEditorState:()=>({toJSON:()=>({root:{children:blocks()}})})
      },{}]}};
    }else if(kind==='draft'){
      box.dataset.contents='true';
      const currentState={getCurrentContent:()=>({getPlainText:sep=>lines().join(sep)})};
      const host={};
      const oldRoot={tag:3,stateNode:host},newRoot=host.current={tag:3,stateNode:host};
      oldRoot.alternate=newRoot;
      const prior=fiber.return;
      // The DOM points to the previous tree. The committed path is deep
      // and the composer follows a long list of sibling components.
      let oldParent=oldRoot,newParent=newRoot;
      for(let i=0;i<240;i++){
        const old=oldParent.child={return:oldParent};
        const next=newParent.child=old.alternate={return:newParent};
        oldParent=old;newParent=next;
      }
      oldParent.child=prior;prior.return=oldParent;prior.child=fiber;
      const committed=prior.alternate=newParent.child={return:newParent,memoizedProps:{editorState:currentState}};
      for(let i=0;i<1500;i++)newParent.child={return:newParent,sibling:newParent.child};
      fiber.alternate=committed.child={stateNode:box,return:committed};
      // Initially the previous tree holds Chinese. On a later commit it
      // may hold English even though the active model has changed back.
      prior.memoizedProps.editorState={getCurrentContent:()=>({getPlainText:()=>window.previousDraft??'你好'})};
    }else if(kind==='slate'){
      box.dataset.slateEditor='true';
      fiber.return.memoizedProps.editor={get children(){return blocks();}};
    }else if(kind==='prose'){
      box.className='ProseMirror';
      box.pmViewDesc={node:{type:{name:'doc'},toJSON:()=>({type:'doc',content:lines().map(text=>({
        type:'paragraph',content:[{type:'text',text}]
      }))})}};
    }else Object.defineProperty(props,'children',{get:()=>state.draft});
    function render(){
      box.replaceChildren(...lines().map((text,i)=>{
        const line=document.createElement(kind==='draft'?'div':'p');
        const span=document.createElement('span');
        if(kind==='draft'){line.dataset.block='true';span.dataset.offsetKey=i+'-0-0';}
        if(kind==='slate'){line.dataset.slateNode='element';span.dataset.slateString='true';}
        if(kind==='lexical')span.dataset.lexicalText='true';
        span.textContent=text;line.append(span);return line;
      }));
    }
    box.chooseEmoji=emoji=>{state.draft+=emoji;render();};
    render();
    box.addEventListener('paste',e=>{
      e.preventDefault();state.draft=e.clipboardData.getData('text/plain');
      render();
      box.dispatchEvent(new InputEvent('input',{inputType:'insertFromPaste',bubbles:true}));
    });
    box.addEventListener('input',e=>{
      if(e.inputType && e.inputType!=='insertFromPaste')
        state.draft=box.querySelector('p,div')?[...box.children].map(n=>n.textContent).join('\n'):box.innerText;
    });
  }
  if(state!==window)return;
  const button=document.querySelector('#go');
  button?.addEventListener('click',()=>{sent.at(-1)[1]=draft;});
  if(!button)box.addEventListener('keydown',e=>{
    if(e.key!=='Enter'||e.shiftKey||e.keyCode===229||e.isComposing)return;
    e.preventDefault();e.stopPropagation();
    sent.push([e.type,draft]);
    window.delivered=e;
    if(sent.length===1)box.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true,cancelable:true}));
  });
  for(const type of ['keydown','keypress','keyup','beforeinput'])
    box.closest('form').addEventListener(type,e=>{
      if(e.isComposing || e.keyCode===229 || e.shiftKey && e.key==='Enter' || e.inputType==='insertLineBreak')
        editEvents.push(type);
    });
  for(const flags of [{keyCode:229},{isComposing:true},{shiftKey:true}]){
    for(const type of ['keydown','keypress','keyup'])
      box.dispatchEvent(new KeyboardEvent(type,{key:'Enter',bubbles:true,cancelable:true,...flags}));
  }
  box.dispatchEvent(new InputEvent('beforeinput',{inputType:'insertLineBreak',bubbles:true,cancelable:true}));
}

// Broken framework metadata must not hide conflicts in other readable models.
async function editorBoundaries(page){
  await page.setContent('<div id="composer" data-bt-read="example" contenteditable="true" data-lexical-editor="true"><p><span data-lexical-text="true">Very,&nbsp;very good.</span></p><p>😊</p></div>');
  await page.addScriptTag({content:'window.readEditor='+readEditor});
  // Verify both roles with a single live document query. An Enter-only
  // control can own both tags, while a duplicate of either must fail closed.
  const bound=await page.evaluate(()=>{
    const field=document.createElement('textarea'),button=document.createElement('button');
    field.value='Approved';
    field.__reactProps$test={value:field.value};
    document.body.append(button,field);
    const original=document.querySelectorAll,timer=window.setTimeout;
    const timers=[];
    let scans=0;
    document.querySelectorAll=function(s){scans++;return original.call(this,s);};
    window.setTimeout=(fn,ms)=>{if(ms===2200)return timers.push(fn);return timer(fn,ms);};
    try {
      field.dataset.btRead='probe';
      const read=()=>readEditor('probe','committed');
      const checked=suffix=>!field.dispatchEvent(new Event('bt-recheck-probe'+suffix,{cancelable:true}));
      const inspect=read(),unused=timers.length;
      field.dataset.btSubmitRead='probe';
      const approved=read(), armed=timers.length;
      const first=checked(''),repeat=checked('');
      field.__reactProps$test.value='Changed';
      const mismatch=checked('-click');
      field.__reactProps$test.value=field.value;
      const submit=checked('-submit');
      for(const finish of timers)finish();
      const expired=checked('-enter');
      button.dataset.btSubmitRead='probe';
      const duplicateControl=read();
      delete field.dataset.btSubmitRead;
      button.dataset.btRead='probe';
      const duplicateField=read();
      delete button.dataset.btRead;
      const separate=read();
      return {inspect,unused,approved,armed,first,repeat,mismatch,submit,expired,
        duplicateControl,duplicateField,separate,scans};
    } finally {
      document.querySelectorAll=original;
      window.setTimeout=timer;
      for(const finish of timers)finish();
      button.remove();field.remove();
    }
  });
  assert.deepEqual(bound,{inspect:'Approved',unused:0,approved:'Approved',armed:1,
    first:true,repeat:false,mismatch:false,submit:true,expired:false,
    duplicateControl:{reason:'ambiguous'},duplicateField:{reason:'unavailable'},separate:'Approved',scans:5});
  console.log('PASS one live host lookup, role uniqueness, one-shot model rechecks and expiry');
  const pairs=await page.evaluate(()=>{
    const el=document.querySelector('#composer'), original=window.getComputedStyle;
    let reads=0;
    window.getComputedStyle=function(node,...args){if(node===el)reads++;return original.call(window,node,...args);};
    try {
      const before=[readEditor(el,'raw'),readEditor(el,'visible')], separate=reads;
      reads=0;
      const pair=readEditor(el,'draftPair'), together=reads;
      const added=document.createElement('span');
      added.textContent='中文';el.append(added);
      const changed=readEditor(el,'draftPair');
      added.hidden=true;
      const blocked=readEditor(el,'draftPair');
      added.remove();
      const native=document.createElement('textarea');
      native.value='One\n🥹\n';document.body.append(native);
      const plain=readEditor(native,'draftPair');
      native.remove();
      return {before,separate,together,pair,changed,blocked,plain,
        tagged:readEditor('example','draftPair'),withButton:readEditor(el,'draftPair',el)};
    } finally {window.getComputedStyle=original;}
  });
  assert.deepEqual([pairs.pair.raw,pairs.pair.text],pairs.before);
  assert.notEqual(pairs.pair.raw,pairs.pair.text);
  assert.equal(pairs.separate,2);assert.equal(pairs.together,1);
  assert.match(pairs.changed.text,/中文$/);
  assert.deepEqual(pairs.plain,{raw:'One\n🥹\n',text:'One\n🥹\n'});
  assert.deepEqual([pairs.blocked,pairs.tagged,pairs.withButton],[null,null,null]);
  console.log('PASS raw and visible draft share one traversal, reread on every change, never used as host proof');
  const results=await page.evaluate(()=>{
    const el=document.querySelector('#composer');
    const read=()=>window.readEditor('example','host');
    const editor={getRootElement:()=>el,getEditorState:()=>({toJSON:()=>({root:{children:[{
      type:'paragraph',children:[{type:'text',text:body},{type:'emoji',text:'😊'}]
    }]}})})};
    let body='Very, very good.\r\n';
    let parent=el.__reactFiber$deep={stateNode:el};
    for(let i=0;i<4100;i++)parent=parent.return={child:parent};
    const result={limit:read()};
    el.__lexicalEditor=editor;
    result.direct=read();
    body='未放行中文';
    result.stale=read();
    body='Very, very good.\r\n';
    const leaf=el.__reactFiber$deep={stateNode:el};
    leaf.return=leaf;
    result.directCycle=read();
    delete el.__lexicalEditor;
    result.cycle=read();
    const top=leaf.return={child:{}};
    top.stateNode={current:top};top.child.sibling=top.child;
    result.siblingCycle=read();
    top.child=leaf;
    top.memoizedProps={editor};
    // A getter can run a nested verification against the same editor. Neither
    // a previous success nor the nested walk may hide a cycle or a new model.
    const check=()=>window.readEditor('example','committed');
    let nested=false,inner;
    const first=top.child={get sibling(){
      if(!nested){
        nested=true;
        try{inner=check();}finally{nested=false;}
      }
      return leaf;
    }};
    for(let i=0;i<1500;i++)top.child={sibling:top.child};
    const head=top.child;
    result.longPath=[check(),inner];
    body='未确认的改动';
    result.changedPath=[check(),inner];
    body='Very, very good.\r\n';
    Object.defineProperty(first,'sibling',{value:head});
    result.cyclicProof=check();
    top.child=leaf;
    result.freshProof=check();
    el.__lexicalEditor={...editor};
    result.conflicting=read();
    delete el.__lexicalEditor;
    el.insertAdjacentHTML('beforeend','<span hidden><img alt="残留"></span>');
    result.hidden=read();
    el.lastChild.remove();
    editor.getEditorState=()=>{throw Error('异常中也可能包含原文');};
    result.exception=read();
    result.local=window.readEditor(el);
    // An exception on one optional binding must not mask another.
    el.__lexicalEditor={getRootElement:()=>el,getEditorState:()=>{throw Error('unavailable');}};
    el.__reactProps$test={get editor(){throw Error('not accessible');},get value(){return '旧中文';}};
    result.mixed=read();
    delete el.__reactProps$test;
    el.insertAdjacentHTML('beforeend','<span contenteditable="false"></span>');
    result.opaque=read();
    el.lastChild.remove();
    el.insertAdjacentHTML('beforeend','<canvas></canvas>');
    result.embed=read();
    el.lastChild.remove();
    el.style.visibility='hidden';
    result.unavailable=read();
    el.remove();
    result.detached=read();
    const input=document.createElement('textarea');
    document.body.append(input);
    input.value='Hello';
    Object.defineProperty(input,'__reactProps$bad',{get(){throw Error('private metadata');}});
    result.native=window.readEditor(input,'host');
    input._valueTracker={getValue:()=>'原文'};
    result.tracked=window.readEditor(input,'host');
    delete input._valueTracker;
    Object.defineProperty(input,'value',{get:()=>'伪装'});
    result.overridden=window.readEditor(input,'host');
    return result;
  });
  assert.deepEqual(results,{
    limit:'Very, very good.\n😊',direct:'Very, very good.\n😊',stale:{reason:'mismatch'},
    directCycle:'Very, very good.\n😊',cycle:'Very, very good.\n😊',siblingCycle:'Very, very good.\n😊',
    longPath:['Very, very good.\n😊','Very, very good.\n😊'],
    changedPath:[{reason:'mismatch'},{reason:'mismatch'}],cyclicProof:{reason:'unavailable'},
    freshProof:'Very, very good.\n😊',
    conflicting:{reason:'ambiguous'},hidden:{reason:'hidden-node'},exception:'Very, very good.\n😊',local:'Very, very good.\n😊',
    mixed:{reason:'mismatch'},opaque:{reason:'node-type'},embed:{reason:'node-type'},
    unavailable:{reason:'unavailable'},detached:{reason:'unavailable'},
    native:'Hello',tracked:{reason:'mismatch'},overridden:{reason:'mismatch'}
  });
}

// A React-mounted composer may keep its editor in the Lexical context,
// separate from the contenteditable. Record what the model would send.
async function expireTypingTimer(page){
  await page.locator('#bt-rail [data-bt-action="replyClock"]').click();
  const timer=page.locator('#bt-reply-clock');
  await timer.locator('select').selectOption('custom');
  await timer.locator('input[type=number]').fill('5');
  await timer.getByText('开始',{exact:true}).click();
  await timer.waitFor({state:'hidden',timeout:9000});
  assert.deepEqual(await page.evaluate(()=>sent),[],'timer must never send');
}

async function whatsappLexical(page,store,hooks) {
  const origin='https://web.whatsapp.com';
  const field=page.locator('#entry');
  const cases=[
    ['direct','Very, very good.'],['placeholder','Very, very good.'],
    ['plain','Hello'],['emoji','Hello 😊'],['multiline','Hello\nthere 😊'],
    ['picker-inline-open','Hi😂'],['picker-inline-open-click','Hi😂'],['picker-inline-open-stale','Hi😂'],
    ['picker-inline-epoch','Hi😂'],['picker-inline-epoch-stale','Hi😂'],['picker-inline-input','Hi😂'],['picker-inline-input-stale','Hi😂'],['picker-inline-gap','Hi\u200b😂'],['picker-inline-gap-stale','Hi\u200b😂'],['picker-inline-surface','Hi😂'],
    ['picker-inline-number','1😂'],['picker-enter','😉'],['picker-clear','😍'],['picker-click','Hi😉'],['picker-inline','Hi😂'],['picker-inline-stale','Hi😂'],['picker-inline-click','Hi😂'],['picker-inline-click-stale','Hi😂'],['picker-inline-late','Hi😂'],['picker-stale','😉'],['picker-hidden','😉'],
    ['stale','Hello'],['timer-stale','Hello'],['unreadable','Hello'],['hidden','Hello'],['unknown','Hello'],
    ['throws','Very, very good.'],['getter','Hello'],['broken-ref','Hello'],['late','Hello 😊']
  ];
  for(const [kind,output] of cases){
    let requests=0;
    const stages=[],failures=[];
    const rejection=kind==='picker-inline-surface' ? page.waitForEvent('console',{
      predicate:message=>message.text().includes('plain-rejected:')
    }) : null;
    hooks.readFailure=code=>failures.push(code);
    store['gm:translate:chat-tr-all-v3:'+origin]={draft:'edge',sendMode:kind==='timer-stale'?'quick':'direct',lang:'en',reverse:'off',
      bubble:'off',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    hooks.fetch=async d=>{
      if(d.url.includes('/translate/translatetext'))requests++;
      return {status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify([{translations:[{text:output,to:'en'}]}])).toString('base64')};
    };
    hooks.verifyDraft=async d=>{
      stages.push(d.stage);
      if((kind==='late'||kind==='picker-inline-late')&&d.stage==='send')await page.evaluate(()=>{window.internal='迟到的中文';});
      return 'ok';
    };
    await page.goto(origin+'/');
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    await page.evaluate(kind=>{
      const old=document.querySelector('#entry');
      const box=old.cloneNode(false);
      old.replaceWith(box);
      box.setAttribute('data-lexical-editor','true');
      box.setAttribute('aria-multiline','true');
      box.setAttribute('data-tab','10');
      box.style.whiteSpace='pre-wrap';
      box.parentElement.dataset.testid='conversation-compose-box-input';
      const go=document.querySelector('#go').cloneNode(true);
      document.querySelector('#go').replaceWith(go);
      window.edits=[]; window.writes=0;
      const model=()=>{
        if(kind==='throws')throw Error('cannot export custom node');
        const lines=internal.split('\n');
        const children=lines.flatMap((s,i)=>[
          ...(i?[{type:'linebreak'}]:[]),
          ...s.split(/([😊😉😍😂])/u).filter(Boolean).map(t=>/^[😊😉😍😂]$/u.test(t)?{type:'whatsapp-emoji',emoji:t}:{type:'text',text:t})]);
        if(kind==='unknown')children.push({type:'unreadable-token'});
        if(kind==='getter')children.push({get type(){throw Error('unavailable node');}});
        return {root:{type:'root',children:[{type:'paragraph',children}]}};
      };
      const lexical={getRootElement:()=>box,getEditorState:()=>({toJSON:model})};
      if(kind==='broken-ref'){
        box.__lexicalEditor={getRootElement:()=>box};
        Object.defineProperty(box,'__reactProps$wa',{get(){throw Error('private props');}});
      }else if(kind!=='unreadable'){
        const provider={memoizedProps:{value:[lexical,{}]}};
        const fiber=box.__reactFiber$wa={stateNode:box,return:provider};
        if(['direct','stale','late','throws','getter'].includes(kind))box.__lexicalEditor=lexical;
        if(kind==='stale')Object.defineProperty(provider.memoizedProps,'view',{get(){throw Error('missing view');}});
        let parent=provider;
        for(let i=0;i<240;i++)parent=parent.return={child:parent};
        parent.stateNode={current:parent};
        provider.child=fiber;
      }
      const inline=kind.startsWith('picker-inline');
      function render(s){
        box.replaceChildren();
        for(const line of s.split('\n')){
          const p=document.createElement('p');p.className='selectable-text copyable-text';
          for(const t of line.split(/([😊😉😍😂])/u).filter(Boolean)){
            if(/^[😊😉😍😂]$/u.test(t)){
              if(inline){const span=document.createElement('span');span.dataset.lexicalText='true';span.textContent=t;p.append(span);continue;}
              const img=document.createElement('img');img.alt=t;img.className='emoji';img.contentEditable='false';
              p.append(img);
            }else{
              const span=document.createElement('span');span.dataset.lexicalText='true';
              span.textContent=t.replace(/ $/,'\u00a0');p.append(span);
            }
          }
          if(!p.childNodes.length)p.append(document.createElement('br'));
          box.append(p);
        }
        if(kind.startsWith('picker-inline-input')||(!inline&&kind!=='picker-clear'))box.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}));
      }
      window.internal=kind.startsWith('picker-')?'':'你好';render(internal);
      if(kind.startsWith('picker-')){
        if(inline){
          lexical.getEditorState=()=>({
            toJSON(){throw Error('custom emoji');},
            read:fn=>fn(),
            _nodeMap:new Map([['root',{getTextContent:()=>internal}]])
          });
          box.__lexicalEditor=lexical;
          window.require=name=>name==='WAWebChatCollection'?{ChatCollection:{getActive:()=>({id:{_serialized:'123456789@lid'}})}}:{};
          document.querySelector('#conversation-message-list').dataset.id='bare';
        }else document.querySelector('#conversation-message-list').dataset.id='false_123456789@lid_ABC';
        const panel=document.createElement('div');panel.dataset.testid='emoji-picker';
        if(inline)panel.setAttribute('role','dialog');
        panel.innerHTML='<button id="pickFace">😉</button>';
        panel.onclick=()=>{
          const body=box.textContent+(kind.startsWith('picker-inline-gap')?'\u200b😂':inline?'😂':kind==='picker-clear'?'😍':'😉');
          internal=kind.endsWith('-stale')?'中文':body;
          render(body);
          if(kind==='picker-hidden')box.insertAdjacentHTML('beforeend','<span hidden>中文</span>');
          if(kind==='picker-inline-surface')box.closest('footer').insertAdjacentHTML('beforeend','<div data-testid="attachment-preview"><canvas></canvas></div>');
          if(!kind.startsWith('picker-inline-open'))panel.remove();
          box.focus();
        };
        document.body.append(panel);
      }
      box.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.shiftKey)edits.push('key');});
      box.addEventListener('beforeinput',e=>{
        if(e.inputType==='insertLineBreak'){
          e.preventDefault();edits.push('break');internal+='\n';render(internal);
        }
        if(e.inputType==='insertParagraph')sent.push(['paragraph',internal]);
      });
      box.addEventListener('paste',e=>{
        e.preventDefault();
        const body=e.clipboardData.getData('text/plain');
        window.writes++;
        if(kind!=='stale')internal=body;
        render(body+' ');
        if(kind==='placeholder')box.insertAdjacentHTML('afterbegin','<span hidden>&#8203;</span><div style="display:none"><br></div>');
        if(kind==='hidden')box.insertAdjacentHTML('beforeend','<span hidden>隐藏中文</span>');
      });
      document.querySelector('footer').addEventListener('click',e=>{
        if(go.contains(e.target))sent.push(['click',internal]);
      });
    },kind);
    if(kind.startsWith('picker-')){
      if(kind==='picker-clear'){
        await field.fill('draft');await field.fill('');
        await page.keyboard.press('Control+f');
      }
      if(kind==='picker-click'||kind.startsWith('picker-inline'))await field.pressSequentially(kind==='picker-inline-number'?'1':'Hi');
      await page.locator('#pickFace').click();
      if(kind.startsWith('picker-inline-epoch'))await page.evaluate(()=>{
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      assert.deepEqual(await page.evaluate(()=>sent),[]);
      if(kind.startsWith('picker-inline-click'))await expireTypingTimer(page);
      if(kind==='picker-click'||kind==='picker-inline-open-click'||kind.startsWith('picker-inline-click'))await page.locator('#go').click();else await field.press('Enter');
      const ok=['picker-inline-open-click','picker-inline-open','picker-inline-epoch','picker-inline-input','picker-inline-gap','picker-inline-number','picker-inline','picker-inline-click','picker-enter','picker-click','picker-clear'].includes(kind);
      if(ok)await page.waitForFunction(()=>sent.length);
      else if(kind==='picker-stale'||kind.startsWith('picker-inline-'))await page.locator('#ct-toast').filter({hasText:'未发送'}).waitFor();
      else {
        assert.equal(await field.locator('span[hidden]').textContent(),'中文');
        await page.waitForTimeout(950);
        assert.deepEqual(stages,[]);
      }
      assert.deepEqual(await page.evaluate(()=>sent),ok?[['click',output]]:[],kind);
      if(rejection)assert.match((await rejection).text(),/plain-rejected: rev-surface$/);
      if(ok)assert.deepEqual(stages,['send']);
      assert.equal(requests,0);
      console.log('PASS WhatsApp Lexical',kind);
      continue;
    }
    if(kind==='multiline'){
      await field.press('Shift+Enter');
      assert.deepEqual(await page.evaluate(()=>[edits,internal,sent]),[['key','break'],'你好\n',[]]);
      assert.equal(requests,0);
      await field.press('Control+Shift+Enter');
      assert.deepEqual(await page.evaluate(()=>[edits,sent]),[['key','break'],[]]);
    }
    if(kind==='timer-stale'){
      await page.locator('#bt-rail [data-bt-action="replyClock"]').click();
      const clock=page.locator('#bt-reply-clock');
      await clock.locator('select').selectOption('custom');
      await clock.locator('input[type=number]').fill('5');
      await clock.getByText('开始',{exact:true}).click();
    }
    await field.press('Enter');
    if(kind==='timer-stale'){
      await page.locator('#bt-reply-clock').waitFor({state:'hidden',timeout:8000});
      assert.deepEqual(stages,['write']);
      assert.deepEqual(await page.evaluate(()=>sent),[]);
      assert.equal((await field.innerText()).trim(),output);
      await page.evaluate(()=>{window.internal='中文草稿';});
      await page.locator('#go').click();
    }
    const success=['direct','placeholder','plain','emoji','multiline','unreadable','throws','getter','broken-ref'].includes(kind);
    if(success){
      await page.waitForFunction(()=>sent.length).catch(async err=>{
        console.error(kind,await page.locator('#ct-toast,#bt-main-guard-alert').allTextContents());throw err;
      });
      assert.deepEqual(stages,['write','send']);
      assert.deepEqual(await page.evaluate(()=>sent),[['click',output]]);
      if(output.includes('😊'))assert.equal(await field.locator('img[alt="😊"]').count(),1);
    }else{
      await page.waitForFunction(()=>window.writes>0);
      await page.waitForTimeout(950);
      if(kind==='late')assert.deepEqual(stages,['write','send']);
      assert.deepEqual(await page.evaluate(()=>sent),[],kind);
    }
    const reason={stale:'mismatch','timer-stale':'mismatch',hidden:'hidden-node',unknown:'node-type'}[kind];
    assert.deepEqual(failures,reason?[reason]:[],kind);
    assert.ok(requests>0);
    assert.equal(await page.evaluate(()=>window.writes),1);
    console.log('PASS WhatsApp Lexical',kind);
  }
  delete hooks.verifyDraft;
  delete hooks.readFailure;
}

// Use a React-backed editor without a send button on both supported origins.
async function snapchatEnter(page) {
  for(const site of ['web.snapchat.com/','www.snapchat.com/web']){
    const url='https://'+site+'?enter', editor=page.locator('#entry');
    const cfg=store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={
      draft:'edge',sendMode:'quick',lang:'en',reverse:'off',bubble:'off',livePreview:false,
      btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
    hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
      body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
    for(const action of ['quick','edit','direct','stale','final','block','dialog','disabled']){
      const stages=[];
      cfg.sendMode=action==='direct'?'direct':'quick';
      hooks.verifyDraft=async d=>{
        stages.push(d.stage);
        if(d.stage==='send' && action==='stale')await page.evaluate(()=>{window.draft='中文残留'});
        return d.stage==='send' && action==='block'?'block':'ok';
      };
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await editor.evaluate(mountEditor,'react');
      if(action==='final')await page.evaluate(()=>{
        document.addEventListener('bt-final-enter',()=>{window.draft='最终确认时残留中文';},{once:true});
      });
      await editor.focus();
      await editor.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:13});
      assert.deepEqual(await page.evaluate(()=>sent),[],site+' unverified Chinese');
      await editor.press('Enter');
      if(action!=='direct'){
        await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
        assert.deepEqual(await page.evaluate(()=>sent),[]);
        if(action==='quick'||action==='stale')await expireTypingTimer(page);
        if(action==='edit'){await editor.press('Control+End');await page.keyboard.insertText('!');}
        if(action==='dialog')await editor.evaluate(el=>el.closest('footer').role='dialog');
        if(action==='disabled')await editor.evaluate(el=>el.closest('form').insertAdjacentHTML('beforeend','<button aria-label="Send" disabled></button>'));
        await editor.press('Enter');
      }
      if(['quick','direct','edit'].includes(action)){
        await page.waitForFunction(()=>sent.length===1).catch(async e=>{
          console.error(site,action,stages,await page.locator('#ct-toast,#bt-main-guard-alert,#bt-input-lock-status').allTextContents());throw e;
        });
        await editor.evaluate(el=>el.dispatchEvent(window.delivered));
        assert.deepEqual(await page.evaluate(()=>sent),[['keydown',action==='edit'?'Hello!':'Hello']],site+' '+action);
      }else{
        await page.waitForTimeout(950);
        assert.deepEqual(await page.evaluate(()=>sent),[],site+' '+action);
      }
      if(action==='final')assert.equal(await page.evaluate(()=>draft),'最终确认时残留中文');
      if(!['dialog','disabled'].includes(action))assert.deepEqual(stages,['write','send'],site+' '+action);
    }
    delete hooks.verifyDraft;
    console.log('PASS Snapchat Enter-only, replay, nested, stale React, blocked host, dialog and disabled control',site);
  }
}
async function checkActions(page, site) {
  const input=page.locator('#entry');
  await page.evaluate(()=>{
    window.actions=[];
    document.querySelector('footer').insertAdjacentHTML('beforeend',
      '<button type="button" id="quick" aria-label="Send a like">👍</button>'+
      '<button type="button" id="voice" data-testid="ptt-send">Send audio</button>'+
      '<div data-testid="gif-picker"><div role="option" tabindex="0" id="card" data-testid="send-gif"><img alt="GIF"></div></div>');
    for(const id of ['quick','voice','card'])document.getElementById(id).onclick=()=>actions.push(id);
  });
  for (const text of ['漢字𠀀','']) {
    await input.fill(text);
    for (const id of ['quick','voice','card']) {
      await page.locator('#'+id).click();
      if(!text)await page.waitForFunction(id=>actions.includes(id),id);
    }
    assert.deepEqual(await page.evaluate(()=>actions.splice(0)),text?[]:['quick','voice','card'],site+' native actions');
  }
  await page.evaluate(()=>{
    document.body.insertAdjacentHTML('beforeend','<div role="dialog" aria-label="Forward messages"><video></video>'+
      '<div class="ql-editor" contenteditable="true"><p><br></p></div><button id="forward">Forward</button>'+
      '<button id="media" aria-label="Send GIF">发送 GIF</button></div>');
    const root=document.querySelector('.ql-editor');
    root.__quill={root,getText:()=>root.innerText+'\n'};
    for(const id of ['forward','media'])document.getElementById(id).onclick=()=>actions.push(id);
  });
  const caption=page.locator('.ql-editor');
  await input.fill('弹窗背后的草稿');
  for (const text of ['转發','']) {
    await caption.fill(text);
    await page.locator('#forward').click();
    if(!text)await page.waitForFunction(()=>actions.length===1);
    await page.locator('#media').click();
    if(!text)await page.waitForFunction(()=>actions.length===2);
    assert.deepEqual(await page.evaluate(()=>actions.splice(0)),text?[]:['forward','media'],site+' rich caption');
  }
  await page.locator('[aria-label="Forward messages"]').evaluate(n=>n.remove());
  if (/voice|textnow/.test(site)) {
    await page.evaluate(()=>document.querySelector('footer').insertAdjacentHTML('beforeend','<input id="to" aria-label="Recipient 收件人">'));
    await page.locator('#to').fill('联系人');
    assert.equal(await page.locator('#to').inputValue(),'联系人');
  }
  await input.fill('你好 @al');
  await input.evaluate(n=>{
    n.setAttribute('aria-expanded','false');n.setAttribute('aria-controls','mention-list');
    n.parentElement.insertAdjacentHTML('beforeend','<div id="mention-list" role="listbox"><div role="option" id="alice" aria-selected="true">Alice</div></div>');
    document.querySelector('#alice').onclick=()=>actions.push('selected');
  });
  await input.press('Enter');
  await input.evaluate(n=>{
    n.setAttribute('aria-expanded','true');
    document.querySelector('#mention-list').style.opacity='0';
  });
  await input.press('Enter');
  await page.locator('#mention-list').evaluate(n=>{n.style.opacity='1';n.firstChild.removeAttribute('aria-selected');});
  await input.press('Enter');
  assert.deepEqual(await page.evaluate(()=>actions),[],site+' collapsed, invisible or inactive candidate');
  await input.evaluate(n=>n.setAttribute('aria-activedescendant','alice'));
  // No keydown listener consumes Enter in the menu.
  await input.press('Enter');
  await input.fill('Hi @al');
  await input.evaluate(n=>{
    n.removeAttribute('aria-activedescendant');
    document.querySelector('#alice').setAttribute('aria-selected','true');
  });
  await input.press('Enter');
  assert.deepEqual(await page.evaluate(()=>actions),['selected','selected'],site+' mention');
  await input.fill('你好 @al');
  for(const portal of [false,true]){
    await page.locator('#mention-list').evaluate((menu,portal)=>{
      if(portal)document.body.append(menu);
      menu.innerHTML='<button type="button" role="option" aria-selected="true">Alice</button>';
      menu.firstChild.onclick=()=>actions.push('button');
    },portal);
    await input.press('Enter');
  }
  await page.locator('#mention-list').evaluate(menu=>{menu.firstChild.onclick=null;});
  await input.press('Enter');
  assert.deepEqual(await page.evaluate(()=>actions.splice(0)),['selected','selected','button','button'],site+' button options');
  assert.deepEqual(await page.evaluate(()=>sent),[],site+' no raw Enter even when the site ignores selection');
  await page.locator('#mention-list').evaluate(n=>n.remove());
  const go=page.locator('#go');
  await go.evaluate(b=>{
    b.closest('form').insertAdjacentHTML('afterbegin','<canvas data-testid="attachment-preview"></canvas>');
    b.ariaLabel=b.textContent='Send photo';
  });
  await input.fill('Hello');
  if(site.includes('whatsapp')){
    // A native draft isn't the user's send intent. Confirm the body through
    // the same caption overlay used for the standalone media dialog.
    await input.evaluate(n=>n.ariaLabel='Add caption');
    await page.locator('#bt-safe-composer').click();
    await page.keyboard.insertText('Hello');
  }
  await go.click();
  await page.waitForFunction(()=>sent.length);
  assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[['click','Hello']],site+' inline caption');
  await go.evaluate(b=>{
    b.closest('form').querySelector('canvas').remove();
    b.ariaLabel=b.textContent=b.dataset.icon==='checkmark'?'Save edit':'Send';
    document.querySelector('#entry').ariaLabel='Message';
    document.querySelector('#voice').ariaLabel='Send voice message';
  });
  await input.fill('Keep this draft');
  await page.locator('#voice').click();
  await page.waitForFunction(()=>actions.length);
  assert.deepEqual(await page.evaluate(()=>[actions.splice(0),sent]),[['voice'],[]],site+' recording only');
  assert.equal(await input.evaluate(n=>n.value??n.textContent),'Keep this draft');
  await go.click();
  await page.waitForFunction(()=>sent.length);
  assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[['click','Keep this draft']],site+' draft still usable');
  await input.fill('繁體中文');
  await page.evaluate(()=>{
    const form=document.querySelector('form'),button=document.querySelector('#go');
    const footer=document.createElement('footer');
    form.parentElement.replaceWith(form);
    form.append(footer);footer.append(button);
  });
  for(const label of ['Send photo','Send voice message']){
    const button=page.locator('#go');
    await button.evaluate((b,name)=>{b.ariaLabel=name;b.textContent=name;},label);
    await button.click();
    assert.deepEqual(await page.evaluate(()=>sent),[],site+' sibling caption '+label);
  }
  await go.evaluate(b=>{
    const f=b.closest('form');
    f.id='draft';
    document.body.insertAdjacentHTML('beforeend','<div role="dialog" id="external"><canvas></canvas>'+
      '<button id="photo" form="draft" type="submit" aria-label="Send photo">Send photo</button></div>');
    document.querySelector('#photo').onclick=()=>actions.push('photo');
  });
  for(const modal of [false,true]){
    if(modal)await page.evaluate(()=>{
      const d=document.querySelector('#external');
      d.setAttribute('aria-modal','true');
      document.querySelector('#draft').append(d);
      document.querySelector('#photo').removeAttribute('form');
    });
    await page.locator('#photo').click();
    await page.evaluate(()=>document.querySelector('#draft').requestSubmit(document.querySelector('#photo')));
    assert.deepEqual(await page.evaluate(()=>[actions,sent]),[[],[]],site+' dialog form association '+modal);
  }
  await go.evaluate(b=>{
    document.querySelector('#external').remove();
    const f=b.closest('form'),footer=b.parentElement;
    f.after(footer);
    footer.insertAdjacentHTML('afterbegin','<canvas data-testid="attachment-preview"></canvas>');
    document.querySelector('#entry').style.display='none';
    b.ariaLabel=b.textContent='Send photo';
  });
  await go.click();
  await page.evaluate(()=>document.querySelector('#draft').requestSubmit());
  assert.deepEqual(await page.evaluate(()=>sent),[],site+' hidden sibling composer');
  await go.evaluate(b=>{
    const footer=b.parentElement;
    footer.querySelector('canvas').remove();
    document.querySelector('#draft').append(footer);
    document.querySelector('#entry').style.display='';
  });
  if(['input','textarea'].includes(editorKind(site))){
    await page.locator('#go').evaluate(b=>{
      const form=b.closest('form'),footer=b.parentElement;
      form.querySelector('.csms-chat-composer-frame__action').append(b);
      footer.remove();
      b.ariaLabel=b.textContent='Send';
    });
    await input.fill('Hello ');
    await input.press('Enter');
    await page.waitForFunction(()=>sent.length);
    assert.deepEqual(await page.evaluate(()=>sent),[['click','Hello ']],site+' preserve trailing space');
  }
}

// Exercise native form ownership, including the browser's actual submitter and
// successful controls. A click count alone cannot detect a stale hidden caption.
async function checkSubmission(page,site) {
  const reads=[];
  hooks.verifyDraft=async d=>{reads.push([d.stage,d.text]);return 'ok';};
  await page.reload();
  await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
  const input=page.locator('#entry'), photo=page.locator('#photo');
  await page.evaluate(()=>{
    const form=document.querySelector('form');
    form.id='draft';
    form.insertAdjacentHTML('afterbegin','<input type=hidden name=caption value="底层中文">'+
      '<input type=hidden name=csrf_token value="令牌"><input type=hidden name=message_id value="消息标识">');
    document.querySelector('footer').insertAdjacentHTML('afterbegin','<canvas data-testid="attachment-preview"></canvas>');
    const b=document.querySelector('#go');
    b.id='original';b.hidden=true;
    const button=b.cloneNode(false);
    button.hidden=false;button.id='photo';button.type='submit';button.ariaLabel=button.textContent='Send photo';
    b.replaceWith(button);
    window.deliveries=[];
    button.onclick=()=>deliveries.push('click');
    form.addEventListener('submit',e=>{
      e.preventDefault();
      deliveries.push([e.submitter?.id,new FormData(form).get('caption')]);
    });
  });
  const take=()=>page.evaluate(()=>deliveries.splice(0));
  const hostRead=()=>page.evaluate('('+readEditor+')(document.querySelector("#entry"),"host",document.querySelector("#photo"))');
  assert.deepEqual(await hostRead(),{reason:'mismatch'},site+' host rejects the hidden caption');
  await photo.click();
  await page.evaluate(()=>document.querySelector('#draft').requestSubmit());
  assert.deepEqual(await take(),[],site+' stale hidden caption with an empty composer');
  await input.fill('Hello');
  await photo.click();
  assert.deepEqual(await take(),[],site+' stale hidden caption with English');
  await page.evaluate(()=>document.querySelector('[name=caption]').value='Hello');
  assert.equal(await hostRead(),'Hello',site+' identical hidden caption is not another editor');
  if(site.includes('whatsapp')){
    await input.evaluate(n=>{
      n.ariaLabel='Add caption';
      n.addEventListener('input',()=>document.querySelector('[name=caption]').value=n.innerText.trim());
    });
    await page.locator('#bt-safe-composer').click();
    await page.keyboard.insertText('Hello');
  }
  await photo.click();
  await page.waitForFunction(()=>deliveries.length===2);
  assert.deepEqual(await take(),['click',['photo','Hello']],site+' matching mirror, outer preview and metadata');
  assert.deepEqual(reads.splice(0),site.includes('whatsapp')?[['write','Hello'],['send','Hello']]:[['send','Hello']],site+' verified caption');
  // The site clears the underlying editor after a successful attachment.
  // Keyboard input now belongs to the safety overlay.
  if(site.includes('whatsapp'))await input.evaluate(n=>n.replaceChildren());
  else await input.fill('');
  await page.evaluate(()=>{
    document.querySelector('[name=caption]').value='';
    document.addEventListener('bt-final-click',()=>document.querySelector('[name=caption]').value='延迟中文',{once:true});
  });
  await photo.click();
  await page.waitForFunction(()=>document.querySelector('[name=caption]').value==='延迟中文');
  assert.deepEqual(await take(),[],site+' mirror changed during final click');
  assert.deepEqual(reads.splice(0),[['media','']]);
  await page.evaluate(()=>{
    window.detached=document.querySelector('#entry').parentElement;
    detached.remove();
    document.body.insertAdjacentHTML('beforeend','<div role=dialog id=portal><canvas></canvas></div>');
    const button=document.querySelector('#photo');
    button.setAttribute('form','draft');
    document.querySelector('#portal').append(button);
  });
  const portalRead=()=>page.evaluate('('+readEditor+')(document.querySelector("#portal"),"media",document.querySelector("#photo"))');
  assert.deepEqual(await portalRead(),{reason:'mismatch'},site+' host checks the actual external form');
  await photo.click();
  await page.evaluate(()=>document.querySelector('#draft').requestSubmit(document.querySelector('#photo')));
  assert.deepEqual(await take(),[],site+' external form with stale hidden caption');
  await page.evaluate(()=>{
    document.querySelector('[name=caption]').value='';
    const canvas=document.querySelector('#portal canvas');
    canvas.dataset.attachmentId='first';
    document.addEventListener('bt-final-click',()=>{canvas.dataset.attachmentId='second';},{once:true});
  });
  await photo.click();
  await page.waitForFunction(()=>document.querySelector('#portal canvas').dataset.attachmentId==='second');
  assert.deepEqual(await take(),[],site+' no permission for a replaced captionless attachment');
  assert.deepEqual(reads.splice(0),[['media','']]);
  // The upload button's decorative image is not a file. Its hidden file
  // input is, even if the selection changes after the final event starts.
  await page.evaluate(()=>{
    document.querySelector('#portal').insertAdjacentHTML('afterbegin',
      '<button type="button" aria-label="Upload"><input hidden type="file" id="upload"></button>');
    const change=body=>{
      const dt=new DataTransfer();
      dt.items.add(new File([body],'same.png',{type:'image/png',lastModified:123}));
      document.querySelector('#upload').files=dt.files;
    };
    change('a');
    document.addEventListener('bt-final-click',()=>change('b'),{once:true});
  });
  await photo.click();
  await page.waitForFunction(async()=>await document.querySelector('#upload').files[0].text()==='b');
  assert.deepEqual(await take(),[],site+' no permission for a replacement file inside an upload control');
  assert.deepEqual(reads.splice(0),[['media','']]);
  const changed={};
  await page.evaluate(()=>{
    document.querySelector('#portal').insertAdjacentHTML('afterbegin',
      '<div id="gallery"><button type="button" data-media-id="a">A</button><button type="button" data-media-id="b">B</button></div>');
  });
  for(const attr of ['aria-selected','aria-current']){
    await page.locator('#gallery').evaluate((gallery,attr)=>{
      const [a,b]=gallery.children;
      a.setAttribute(attr,'true');
      b.setAttribute(attr,'false');
      document.addEventListener('bt-final-click',()=>{
        a.setAttribute(attr,'false');
        b.setAttribute(attr,'true');
      },{once:true});
    },attr);
    await photo.click();
    await page.waitForFunction(attr=>document.querySelector('#gallery button').getAttribute(attr)==='false',attr);
    changed[attr]=await take();
    assert.deepEqual(reads.splice(0),[['media','']]);
  }
  assert.deepEqual(changed,{'aria-selected':[],'aria-current':[]},site+' recheck captionless selection within the final click');
  await page.locator('#gallery').evaluate(gallery=>{
    for(const thumb of gallery.children){
      thumb.removeAttribute('data-media-id');
      thumb.removeAttribute('aria-current');
      thumb.innerHTML='<img alt="preview">';
    }
    document.addEventListener('bt-final-click',()=>{
      const [a,b]=gallery.children;
      a.ariaSelected='true';b.ariaSelected='false';
    },{once:true});
  });
  await photo.click();
  await page.waitForFunction(()=>document.querySelector('#gallery button').ariaSelected==='true');
  assert.deepEqual(await take(),[],site+' recheck selected thumbnail without an attachment ID');
  assert.deepEqual(reads.splice(0),[['media','']]);
  const upload=page.locator('#upload');
  await upload.evaluate(n=>n.parentElement.contentEditable='false');
  for(const variant of ['text','value','hidden','nested','textbox']){
    await upload.evaluate((n,variant)=>{
      const b=n.parentElement;
      if(variant==='text')b.append('底层中文');
      if(variant==='value')b.value='旧的配文';
      if(variant==='hidden')b.insertAdjacentHTML('beforeend','<input type="hidden" name="caption" value="旧的配文">');
      if(variant==='nested')b.insertAdjacentHTML('beforeend','<span contenteditable="true">旧正文</span>');
      if(variant==='textbox')b.setAttribute('role','textbox');
    },variant);
    assert.deepEqual(await portalRead(),{reason:'unavailable'},site+' reject ambiguous upload wrapper: '+variant);
    await upload.evaluate(n=>{
      const b=n.parentElement;
      b.replaceChildren(n);b.removeAttribute('value');b.removeAttribute('role');
    });
  }
  assert.equal(await portalRead(),'',site+' a noneditable upload control with only a file input has no caption');
  await upload.evaluate(n=>{
    document.addEventListener('bt-final-click',()=>{
      const dt=new DataTransfer();
      dt.items.add(new File(['c'],'same.png',{type:'image/png',lastModified:123}));
      n.files=dt.files;
    },{once:true});
  });
  await photo.click();
  await page.waitForFunction(async()=>await document.querySelector('#upload').files[0].text()==='c');
  assert.deepEqual(await take(),[],site+' recheck noneditable upload control in the final click');
  assert.deepEqual(reads.splice(0),[['media','']]);
  await photo.click();
  await page.waitForFunction(()=>deliveries.length===2);
  assert.deepEqual(await take(),['click',['photo','']],site+' external clean attachment');
  assert.deepEqual(reads.splice(0),[['media','']]);
  await page.locator('#gallery').evaluate(n=>n.remove());
  await upload.evaluate(n=>n.parentElement.remove());
  await page.evaluate(()=>{
    const form=document.querySelector('#draft');
    form.prepend(detached);
    document.querySelector('#portal').insertAdjacentHTML('afterbegin','<input placeholder="Search">');
    const button=document.querySelector('#photo');
    button.type='button';
    button.addEventListener('pointerdown',()=>deliveries.push('pointerdown'));
  });
  await input.fill('保密中文');
  await photo.click();
  assert.deepEqual(await take(),[],site+' search cannot exempt an external submitter');
  await page.evaluate(()=>{
    const portal=document.querySelector('#portal'), form=document.querySelector('#draft');
    form.append(document.querySelector('#photo'));
    const n=document.querySelector('#entry');
    n.removeAttribute('aria-label');n.removeAttribute('placeholder');
    form.prepend(portal.querySelector('input'));
    portal.append(form);
    document.querySelector('#photo').removeAttribute('form');
  });
  await photo.click();
  assert.deepEqual(await take(),[],site+' search with unlabeled media composer');
  await page.evaluate(()=>{
    const d=document.querySelector('#portal');
    document.querySelector('footer').append(document.querySelector('#draft'));
    d.innerHTML='<input placeholder="Search"><canvas></canvas><textarea aria-label="Add caption">配文中文</textarea>'+
      '<button type=button aria-label="Forward">Forward</button>';
    d.querySelector('button').onclick=()=>deliveries.push('forward');
  });
  const action=page.locator('#portal button');
  await action.click();
  assert.deepEqual(await take(),[],site+' search with Chinese forward caption');
  await page.evaluate(()=>{
    const d=document.querySelector('#portal');
    d.querySelector('textarea').remove();d.querySelector('canvas').remove();d.querySelector('input').remove();
    d.insertAdjacentHTML('afterbegin','<h2>Forward messages</h2><div>To Alice</div>');
  });
  await action.click();
  await page.waitForFunction(()=>deliveries.length);
  assert.deepEqual(await take(),['forward'],site+' text-only forward');
  await action.evaluate(b=>{
    b.parentElement.querySelector('h2').remove();
    b.parentElement.insertAdjacentHTML('afterbegin','<div data-testid="attachment-preview" style="background:linear-gradient(red,grey);height:40px"></div>');
    b.ariaLabel=b.textContent='Send photo';b.onclick=()=>deliveries.push('preview');
  });
  await action.click();
  await page.waitForFunction(()=>deliveries.length);
  assert.deepEqual(await take(),['preview'],site+' CSS preview');
  assert.deepEqual(reads.splice(0),[['media',''],['media','']],site+' both native actions verified');
  delete hooks.verifyDraft;
}

// Compact chat windows can reuse the editor and button for the next recipient.
// Record the recipient selected by the site's own click handler, not just the text.
async function checkRecipient(page,site){
  for(const change of ['other','lost','both','display']){
    await page.goto('https://'+site);
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    await page.evaluate(()=>{
      window.deliveredTo=[];
      document.querySelector('#go').addEventListener('click',()=>deliveredTo.push(document.querySelector('main').dataset.conversationId));
    });
    const editor=page.locator('#entry');
    await editor.pressSequentially('Hi');
    let changed=false;
    hooks.verifyDraft=async d=>{
      if(d.stage==='send'){
        await page.locator('main').evaluate((main,change)=>{
          if(change==='other'||change==='both')main.dataset.conversationId='chat-456';
          if(change==='lost')delete main.dataset.conversationId;
          if(change==='display'||change==='both')history.replaceState({},'','?display=compact');
        },change);
        changed=true;
      }
      return 'ok';
    };
    try{
      await editor.press('Enter');
      await page.waitForFunction(()=>sent.length || document.querySelector('#ct-toast')?.textContent.includes('不一致'));
      assert(changed,site+' '+change);
      assert.deepEqual(await page.evaluate(()=>[sent,deliveredTo]),
        change==='display'?[[['click','Hi']],['chat-123']]:[[],[]],site+' '+change);
      if(change!=='display')assert.equal(await editor.evaluate(n=>n.value??n.innerText),'Hi');
    }finally{delete hooks.verifyDraft;}
  }
  console.log('PASS native recipient change, missing ID and display-only navigation',site);
}

// Exercise both sides of the host read, including URL-only conversations.
async function routeChecks(page) {
  const voice='https://voice.google.com/u/0/messages?itemId=t.%2B18578228667';
  const fixed='https://www.textnow.com/messaging';
  const field=page.locator('#entry'),send=page.locator('#go');
  const prompts=[];
  const answer=async d=>{prompts.push(d.message());await d.dismiss();};
  page.on('dialog',answer);
  const previous=store['bt:hanMode:v1'];
  try{
    for (const [url,label] of [[voice,'t.+18578228667'],[fixed+'#/chat/abc','abc'],
         [fixed+'#?chatId=xyz','xyz'],[fixed,'Alice'],[fixed,'www.textnow.com/messaging']]){
      const {origin,hostname}=new URL(url);
      store['bt:hanMode:v1']={[hostname]:true};
      store['gm:translate:chat-tr-all-v3:'+origin]={draft:'edge',sendMode:'quick',lang:'en',reverse:'off',
        bubble:'off',livePreview:false,btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true};
      const cases=url===voice?['normal','switch','change']:label==='abc'?['normal','hash']:
        label==='Alice'?['normal','lateTranslation','sameTitle','stableId']:['normal'];
      for (const action of cases){
        const stages=[];
        const replaceHeader=()=>page.evaluate(()=>{
          const old=document.querySelector('header');
          old.replaceWith(old.cloneNode(true));
          document.querySelector('#conversation-message-list').replaceChildren(document.createTextNode('New history'));
        });
        hooks.fetch=async d=>{
          if(action==='lateTranslation')await replaceHeader();
          return {status:200,url:d.url,headers:{'content-type':'application/json'},
            body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')};
        };
        hooks.verifyDraft=async d=>{
          stages.push(d.stage);
          if(d.stage==='send' && action==='switch')await page.evaluate(()=>history.replaceState({},'','?itemId=t.other'));
          if(d.stage==='send' && action==='hash')await page.evaluate(()=>{location.hash='#/chat/new';});
          if(d.stage==='send' && action==='change')await field.evaluate(n=>{n.value='中文';});
          if(d.stage==='send' && ['sameTitle','stableId'].includes(action))await replaceHeader();
          return 'ok';
        };
        // Hash-only navigation reuses the document and its delivery log.
        await page.goto('about:blank');
        await page.goto(url);
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await page.evaluate(({noTitle,stable})=>{
          if(!stable)document.querySelector('#main').removeAttribute('data-conversation-id');
          if(noTitle)document.querySelector('header').remove();
        },{noTitle:label===hostname+'/messaging',stable:action==='stableId'});
        await field.evaluate(mountEditor,'textarea');
        if(hostname.includes('textnow'))assert.equal(await field.getAttribute('data-bt-adfill'),null);
        if(action==='normal'){
          await send.click();
          assert.deepEqual(prompts,[],url+' legacy setting cannot enable Chinese originals');
          assert.deepEqual(await page.evaluate(()=>sent),[]);
        }
        await field.press('Enter');
        if(action==='lateTranslation'){
          await page.locator('#ct-toast').filter({hasText:'已停止写入'}).waitFor();
          assert.equal(await field.inputValue(),'你好');
          assert.deepEqual(stages,[]);
          assert.deepEqual(await page.evaluate(()=>sent),[]);
          continue;
        }
        await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
        assert.deepEqual(await page.evaluate(()=>sent),[]);
        await field.press('Enter');
        const switched=['switch','hash'].includes(action);
        const expected=action!=='change' && !switched;
        if(expected)await page.waitForFunction(()=>sent.length);
        else await page.locator('#ct-toast').filter({hasText:'不一致'}).waitFor();
        assert.deepEqual(stages,['write','send'],url);
        assert.deepEqual(await page.evaluate(()=>sent),expected?[['click','Hello']]:[],url+' '+action);
        if(switched){
          assert.equal(await field.inputValue(),'Hello');
          delete hooks.verifyDraft;
          await page.evaluate(url=>history.replaceState({},'',url),url);
          await field.press('Enter');
          await page.waitForFunction(()=>sent.length);
          assert.deepEqual(await page.evaluate(()=>sent),[['click','Hello']],url+' retry');
        }
      }
    }
    console.log('PASS query, hash, fixed URL, disabled legacy override and late conversation/draft changes');
  }finally{
    page.off('dialog',answer);
    if(previous===undefined)delete store['bt:hanMode:v1'];else store['bt:hanMode:v1']=previous;
    delete hooks.verifyDraft;
  }
}

// Dialogs are scoped independently of the visible chat. Exercise its actual
// editor contract, including React's committed value rather than just textContent.
async function checkSecondaryInputs(page, ui, site, event) {
  await ui.fill('field','Keep this chat draft');
  await page.locator('main').evaluate(n=>n.dataset.conversationId='chat-456');
  await ui.until(s=>s.field.value==='');
  await ui.fill('field','Separate draft');
  await page.locator('main').evaluate(async n=>{
    n.dataset.conversationId='chat-123';
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  assert.equal((await ui.snapshot()).field.value,'Keep this chat draft',site+' should switch before polling');
  async function openSecondary(kind,withEmoji=false){
    await page.evaluate(({kind,site,withEmoji})=>{
      const edit=kind==='edit';
      const area=document.createElement('section');
      area.role='dialog';area.setAttribute('aria-modal','true');
      area.ariaLabel=edit?'Edit message':'Media preview';
      area.style.cssText='position:fixed;inset:90px 200px;background:white;padding:10px';
      area.id='secondary';area.hidden=true;
      const header=document.createElement('h2');header.textContent=area.ariaLabel;area.append(header);
      if(edit){
        const ref=document.createElement('div');
        ref.dataset.messageId='52';ref.textContent='Original';
        if(withEmoji){const emoji=new Image();emoji.alt='😍';ref.append(emoji);}
        area.append(ref);
      }
      else if(kind==='photo'){
        const image=new Image(72,48);
        image.src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="72" height="48"/>';
        area.append(image);
      }else area.append(document.createElement('canvas'));
      const editor=document.createElement(/textnow|voice|pof|badoo/.test(site)?'textarea':'div');
      if(editor.tagName==='DIV'){
        editor.contentEditable='true';editor.role='textbox';editor.style.whiteSpace='pre-wrap';
      }
      editor.style.cssText+=';width:460px;min-height:34px;display:block';
      editor.ariaLabel=edit?'Edit message':'Add a caption';
      editor.id='secondaryField';editor.dataset.initial=edit?(withEmoji?'Original😍':'Original'):'';
      const action=document.createElement('button');
      action.ariaLabel=edit?'Save changes':'Send photo';
      action.innerHTML='<span>'+action.ariaLabel+'</span>';
      area.append(editor,action);document.querySelector('main').append(area);
      window.secondaryResult=[];window.writes=[];
      action.onclick=e=>{e.preventDefault();secondaryResult.push(editor.fixture.draft);area.remove()};
    },{kind,site,withEmoji});
    await page.locator('#secondaryField').evaluate(mountEditor,editorKind(site));
    await page.locator('#secondaryField').evaluate(box=>{
      const dialog=box.closest('section');
      dialog.hidden=false;
      dialog.style.transform='translate(2px,5px)';
      window.outsideFocus=0;
      document.addEventListener('focusin',e=>{
        if(!dialog.isConnected || e.target.id!=='bt-safe-composer' || dialog.contains(e.target))return;
        if(++outsideFocus<4)queueMicrotask(()=>box.focus());
      },true);
      box.addEventListener('input',()=>{
        const body=box.value??box.textContent;
        writes.push(body);
        if(box.dataset.initial && !body){
          // Some controlled edit forms restore the original on an empty update.
          box.fixture.draft=box.dataset.initial;
          if(box.matches('textarea,input'))box.value=box.dataset.initial;
          else box.textContent=box.dataset.initial;
        }
      });
    });
  }
  await openSecondary('photo');
  await page.locator('#secondary img').evaluate(img=>img.decode());
  await ui.until(s=>s.field.visible && s.field.placeholder==='添加配文' && !s.field.value);
  const photo=page.locator('#secondary button span');
  await page.locator('#secondaryField').evaluate(el=>el.fixture.draft='残留中文');
  await photo.click();
  assert.deepEqual(await page.evaluate(()=>secondaryResult),[],site+' stale photo caption');
  await page.locator('#secondaryField').evaluate(el=>el.fixture.draft='');
  await photo.click();
  await ui.until(s=>s.field.visible && s.field.value==='Keep this chat draft');
  assert.deepEqual(await page.evaluate(()=>secondaryResult),[''],site+' image without caption');
  console.log('PASS image only, stale caption and retained main draft',site);
  for(const kind of ['caption','edit']){
    await openSecondary(kind);
    const editing=kind==='edit';
    const expected=editing?'编辑消息':'添加配文';
    await ui.until(s=>s.field.visible&&s.field.placeholder===expected);
    if(editing)assert.equal((await ui.snapshot()).field.value,'Original',site);
    await ui.click('field');
    assert.equal(await page.locator('#secondary #bt-safe-composer').count(),1,site+' '+kind+' modal owner');
    assert.equal(await page.evaluate(()=>outsideFocus),0,site+' '+kind+' focus left dialog');
    // Native dialog controls keep the same icon when Translate becomes
    // Confirm. The press began before a translation was available to review.
    const originalFetch=hooks.fetch;
    const response=Promise.withResolvers();
    hooks.fetch=async d=>{await response.promise;return originalFetch(d);};
    try{
      await ui.fill('field',editing?'测试输入编辑':'测试输入');
      await page.keyboard.press('Enter');
      await ui.until(s=>s.status.value.includes('正在翻译'));
      const target=page.locator('#secondary button span');
      await target.hover();
      await page.mouse.down();
      response.resolve();
      await ui.until(s=>s.field.value==='Hello');
      assert(await target.evaluate(n=>n.matches(':hover')),site+' held '+kind+' moved');
      await page.mouse.up();
      const state=await ui.snapshot();
      assert(!state.field.busy && state.field.value==='Hello',site+' held '+kind+' confirmed unseen translation');
      assert.deepEqual(await page.evaluate(()=>[secondaryResult,writes]),[[],[]],site+' '+kind);
    }finally{response.resolve();hooks.fetch=originalFetch;}
    if(!editing){
      await page.locator('#secondary canvas').evaluate(n=>n.replaceWith(n.cloneNode()));
      await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value==='测试输入');
      assert.deepEqual(await page.evaluate(()=>secondaryResult),[]);
      await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value==='Hello');
    }
    // Re-render two plausible controls between review and dispatch.
    await ui.fill('field','Ready! 😊');
    await page.locator('#secondary button').evaluate(b=>{
      const copy=b.cloneNode(true);copy.onclick=b.onclick;b.after(copy);
    });
    await page.keyboard.press('Enter');
    await ui.until(s=>!s.field.busy && s.status.visible && s.field.value==='Ready! 😊');
    assert.deepEqual(await page.evaluate(()=>secondaryResult),[],site+' ambiguous '+kind);
    await page.locator('#secondary button').last().evaluate(b=>b.remove());
    if(editing){
      await ui.click('field');
      await page.keyboard.down('Enter');await page.keyboard.down('Enter');await page.keyboard.up('Enter');
    }else await page.locator('#secondary button span').click();
    await ui.until(s=>s.field.visible&&s.field.value==='Keep this chat draft');
    if(editing)assert(!await page.evaluate(()=>writes.includes('')),site+' exposed an empty edit');
    assert.deepEqual(await page.evaluate(()=>[secondaryResult,writes.some(t=>/测试/.test(t)),sent]),[['Ready! 😊'],false,[[event,'Hello there 😊'],[event,'OK']]],site+' '+kind);
  }
  await openSecondary('edit',true);
  await ui.until(s=>s.field.value==='Original😍' && s.field.placeholder==='编辑消息');
  await ui.fill('field','Edited');
  // A remote edit can update only an image alt without replacing the message.
  let changed=false;
  hooks.verifyDraft=async d=>{
    if(d.stage==='send'){
      await page.locator('#secondary [data-message-id] img').evaluate(img=>img.alt='😅');
      changed=true;
    }
    return 'ok';
  };
  try{
    await page.keyboard.press('Enter');
    await ui.until(s=>changed && !s.field.busy);
    assert.deepEqual(await page.evaluate(()=>secondaryResult),[],site+' changed emoji');
    assert.equal((await ui.snapshot()).field.value,'Edited');
    await page.locator('#secondary').evaluate(dialog=>dialog.remove());
    await ui.until(s=>s.field.value==='Keep this chat draft');
  }finally{delete hooks.verifyDraft;}
  console.log('PASS media and edit isolation, changed image emoji',site);
  if(site.includes('voice.google') || site.includes('textnow')){
    // The same heading and textarea can serve several recipients with no ID
    // on the DOM. Voice also uses the same item ID across Google accounts.
    const routes=site.includes('voice.google') ?
      ['/u/0/messages?itemId=t.first','/u/0/messages?itemId=t.second','/u/1/messages?itemId=t.first'] :
      ['/messaging#/chat/first','/messaging#/chat/second','/messaging#?chatId=third',
        '/messaging?conversationId=room4','/messaging?conversationId=room5',
        '/messaging/conversations/room6','/messaging/conversations/room7'];
    const visit=url=>page.evaluate(path=>history.replaceState({},'',path),url);
    // A retained composer may expose the same DOM conversation ID across
    // different Google accounts or before a route's new thread has painted.
    await require('../fixtures/translation-pane.cjs')(page);
    const language=page.locator('select[aria-label="发送语言"]');
    for (const path of routes) {
      await visit(path);
      await ui.until(s=>s.field.value==='');
      assert.equal(await language.inputValue(),'en',site+' inherited a language from a different address');
      if(path===routes[0])await language.selectOption('zh-CN',{force:true});
      await ui.fill('field','共享编号草稿 '+path);
      if(path.includes('conversationId=') || path.includes('/conversations/')){
        await language.selectOption('ja',{force:true});
        await visit(path+(path.includes('?')?'&':'?')+'display=compact');
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal((await ui.snapshot()).field.value,'共享编号草稿 '+path,path);
        assert.equal(await language.inputValue(),'ja',path);
        assert(!/共享编号草稿/.test(await page.evaluate(()=>draft)),path);
      }
    }
    for (const path of routes) {
      await visit(path);
      await ui.until(s=>s.field.value==='共享编号草稿 '+path);
      const expected=path===routes[0]?'zh-CN':path.includes('conversationId=')||path.includes('/conversations/')?'ja':'en';
      assert.equal(await language.inputValue(),expected,path);
    }
    assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊'],[event,'OK']]);
    console.log('PASS reused thread ID with different addresses',site);
    await page.locator('main').evaluate(n=>n.removeAttribute('data-conversation-id'));
    for(const path of routes){
      await visit(path);await ui.until(s=>s.field.value==='');
      assert.equal(await language.inputValue(),'en',path);
      if(path.includes('conversationId=') || path.includes('/conversations/'))await language.selectOption('yue',{force:true});
      await ui.fill('field',routes.indexOf(path)<3?'Draft '+path:'中文原稿 '+path);
    }
    for(const path of routes){
      await visit(path);await ui.until(s=>s.field.value===(routes.indexOf(path)<3?'Draft '+path:'中文原稿 '+path));
      assert.equal(await language.inputValue(),path.includes('conversationId=')||path.includes('/conversations/')?'yue':'en',path);
    }
    assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊'],[event,'OK']]);
    console.log('PASS URL-only draft isolation',site);
  }
}

// Inline uploads keep the original field, unlike a dedicated caption dialog.
// Model the site clearing its editor after sending the previous text.
async function checkInlinePhoto(page,ui,site){
  await ui.click('field');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await ui.until(s=>s.field.value==='');
  const before=await page.evaluate(()=>sent.slice());
  await page.locator('#entry').evaluate(box=>{
    const image=new Image(72,48);
    image.src='data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="72" height="48"/>';
    const form=box.closest('form');
    form.prepend(image);
    window.draft='残留中文';
    if('value' in box)box.value=draft;
    else box.chooseEmoji('');
    return image.decode();
  });
  await page.locator('#go').click();
  assert.deepEqual(await page.evaluate(()=>sent),before,site+' inline image with residual text');
  await page.locator('#entry').evaluate(box=>{
    window.draft='';
    if('value' in box)box.value='';
    else box.chooseEmoji('');
  });
  await page.locator('#go').click();
  await page.waitForFunction(n=>sent.length>n,before.length,{timeout:3500});
  assert.deepEqual(await page.evaluate(()=>sent),[...before,['click','']],site+' inline image');
  await page.locator('form img').evaluate(img=>img.remove());
  await ui.until(s=>s.field.clickable && !s.field.value);
  console.log('PASS inline photo button, blocked stale body and restored composer',site);
}

async function checkBackgroundRefresh(page, session, ui) {
  const {frameTree}=await session.send('Page.getFrameTree');
  const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{
    frameId:frameTree.frame.id,worldName:'bt_patch'
  });
  // Exercise the real five-minute callback in the isolated world, including
  // its reschedule path. Leave all input and translation timers untouched.
  const expire=async()=>{
    const r=await session.send('Runtime.evaluate',{contextId,returnByValue:true,expression:`(()=>{
      const timers=[],original=window.setTimeout;
      Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
      Object.defineProperty(document,'hidden',{configurable:true,value:true});
      try{
        window.setTimeout=(fn,delay,...args)=>delay===300000?-timers.push(fn):original(fn,delay,...args);
        document.dispatchEvent(new Event('visibilitychange'));
        if(timers.length!==1)throw Error('Expected one POF timer');
        timers.shift()();
        return timers.length;
      }finally{
        window.setTimeout=original;
        delete document.visibilityState;
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      }
    })()`});
    assert(!r.exceptionDetails,r.exceptionDetails?.exception?.description);
    return r.result.value;
  };
  await ui.fill('field','后台草稿 👩🏽‍💻');
  assert.equal(await page.locator('#entry').inputValue(),'');
  assert.equal(await expire(),1,'keep a draft held only by the closed shadow');
  const chat=id=>page.locator('main').evaluate((n,id)=>n.dataset.conversationId=id,id);
  await chat('chat-456');
  await ui.until(s=>s.field.value==='');
  assert.equal(await expire(),1,'keep the draft for the previous chat');
  await chat('chat-123');
  await ui.until(s=>s.field.value==='后台草稿 👩🏽‍💻');
  await ui.fill('field','');
  await page.locator('#entry').evaluate(n=>n.value='Native draft');
  assert.equal(await expire(),1,'keep the native draft');
  await page.locator('#entry').evaluate(n=>n.value='');
  const upload=page.locator('#pending-upload');
  await page.locator('#entry').evaluate(el=>{
    el.closest('form').insertAdjacentHTML('afterbegin','<input hidden type="file" id="pending-upload">');
  });
  await upload.setInputFiles({name:'sample.png',mimeType:'image/png',buffer:Buffer.from([1,2,3])});
  assert.equal(await expire(),1,'keep selected files while a caption is empty');
  assert.equal(await upload.evaluate(n=>n.files.length),1);
  await upload.setInputFiles([]);
  await upload.evaluate(n=>n.insertAdjacentHTML('afterend','<div data-testid="attachment-preview"><canvas></canvas></div>'));
  assert.equal(await expire(),1,'keep a staged preview after the file input is cleared');
  await page.locator('[data-testid="attachment-preview"]').evaluate(n=>n.remove());
  await upload.evaluate(n=>n.insertAdjacentHTML('afterend','<div data-attachment-id="pending"><img alt="photo"></div>'));
  assert.equal(await expire(),1,'keep a staged attachment with an ID but no preview label');
  await page.locator('[data-attachment-id="pending"]').evaluate(n=>n.remove());
  await upload.evaluate(n=>n.insertAdjacentHTML('afterend',
    '<div id="rich" role="textbox" contenteditable="true" aria-label="Message"><img class="emoji" alt="👍🏼"></div>'));
  assert.equal(await expire(),1,'keep an image-only emoji draft with empty textContent');
  await page.locator('#rich').evaluate(n=>n.remove());
  await page.locator('#conversation-message-list').evaluate(n=>n.insertAdjacentHTML('beforeend','<li><div data-testid="attachment-preview"></div></li>'));
  assert.deepEqual(await page.evaluate(()=>sent),[],'refresh must never submit a file');
  const [navigation]=await Promise.all([page.waitForEvent('framenavigated'),expire()]);
  assert.equal(navigation,page.mainFrame());
  await page.waitForLoadState();
  console.log('PASS POF background refresh with current, parked, native and empty drafts');
}

// Exercise the overlay at normal widths and the guarded native editor
// on the same hosts in the compact fixtures below.
async function checkSiblingReply(page,ui,site,event){
  // Inserting the first paragraph can move the empty fixture by a full
  // line. Require the overlay to follow it before sampling mouse coordinates.
  await ui.until(({field})=>field.clickable && field.visible && field.nativeRect &&
    Math.abs(field.y-field.nativeRect.y-field.nativeRect.height/2)<1);
  await ui.fill('field','Hello there 😊');
  await ui.click('send');
  await ui.until(s=>!s.field.busy && !s.field.value);
  assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊']],site+' first click sends once');
  // The site places its reply beside the form, not inside the editor row.
  await ui.fill('field','OK');
  await page.locator('#main footer').evaluate(n=>n.insertAdjacentHTML('afterbegin',
    '<div data-reply-to="first" data-testid="quoted-message">中文引用</div>'));
  await ui.until(s=>s.field.focused && s.shield.visible && s.field.value==='OK');
  let switched=false;
  hooks.verifyDraft=async ({stage})=>{
    if(stage==='send'){
      await page.locator('[data-reply-to]').evaluate(n=>{
        n.dataset.replyTo='second';
        n.dataset.replyTo='first';
      });
      switched=true;
    }
    return 'ok';
  };
  try{
    await page.keyboard.press('Enter');
    await ui.until(s=>switched && !s.field.busy && s.field.value==='OK');
    assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊']],site+' transient sibling reply cancels approval');
  }finally{delete hooks.verifyDraft;}
  await ui.click('field');
  await page.keyboard.press('Enter');
  await ui.until(s=>!s.field.busy && s.field.value==='');
  assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊'],[event,'OK']],site+' stable sibling reply sends only the confirmed text');
  await ui.fill('field','Another reply');
  await ui.click('send');
  await ui.until(s=>!s.field.busy && !s.field.value);
  assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊'],[event,'OK'],[event,'Another reply']],
    site+' quote language is independent of the reviewed body on click');
  await page.locator('[data-reply-to]').evaluate(n=>n.remove());
  console.log('PASS nested composer with a sibling reply',site);
}

async function checkEnterLanguages(page,session,panel,site){
  const url='https://'+site,key='gm:translate:chat-tr-all-v3:'+new URL(url).origin;
  const before=store[key],fetch=hooks.fetch,source='你吃饭了吗？明天见';
  try{
    for(const [lang,result] of [['ja','ご飯食べた？明日会いましょう。'],['yue','你食咗飯未呀？聽日見'],['zh-CN',source]]){
      store[key]={...before,lang,sendMode:lang==='zh-CN'?'direct':'quick'};
      hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
        body:Buffer.from(JSON.stringify([{translations:[{text:result,to:lang}]}])).toString('base64')});
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      const editor=page.locator('#entry');
      await editor.evaluate(mountEditor,editorKind(site));
      const ui=await panel(page,session);
      await ui.fill('field',source);
      await page.keyboard.press('Enter');
      if(lang!=='zh-CN'){
        await ui.until(s=>s.field.value===result&&!s.field.busy);
        assert.deepEqual(await page.evaluate(()=>sent),[],site+' '+lang+' awaits confirmation');
        await page.keyboard.press('Enter');
      }
      await ui.until(s=>!s.field.busy&&!s.field.value);
      assert.deepEqual(await page.evaluate(()=>sent),[['keydown',result]],site+' '+lang+' confirmed Han body on Enter-only path');
      // A second event on the same editor cannot reuse the last body's approval.
      await editor.dispatchEvent('keydown',{key:'Enter',code:'Enter',keyCode:13});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.deepEqual(await page.evaluate(()=>sent),[['keydown',result]],site+' '+lang+' rejects replay');
    }
  }finally{store[key]=before;hooks.fetch=fetch;}
  console.log('PASS Enter-only Japanese, Cantonese and Chinese without replay',site);
}

// Verify the path taken, not wall time on a shared CI machine. The fixture's
// model can disappear or change independently of the visible native editor.
async function checkPlainCommit(page,session,panel,site){
  const kind=editorKind(site);
  const marked=['lexical','prose','slate'].includes(kind);
  const cases=marked?['settle','settle-changed','write-denied']:site.startsWith('www.textnow.')?
    ['late','missing','legacy','uncontrolled','settle','settle-changed','write-denied']:[];
  for(const mode of ['normal',...cases]){
    await page.reload();
    await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
    const editor=page.locator('#entry');
    await editor.evaluate(mountEditor,kind);
    const ui=await panel(page,session);
    await ui.fill('field','测试内容');
    await page.keyboard.press('Enter');
    await ui.until(s=>s.field.value==='Hello'&&!s.field.busy);
    assert.deepEqual(await page.evaluate(()=>[sent,draft]),[[],'']);
    const removeBinding=()=>editor.evaluate(el=>{delete el.__reactProps$chat;});
    if(mode==='uncontrolled')await removeBinding();
    const reads=[];
    // Hold the actual editor settling timer. The independent write read can
    // run while it is pending, but no final host read or click may run yet.
    let unfreeze;
    if(mode.startsWith('settle')){
      const {frameTree}=await session.send('Page.getFrameTree');
      const {executionContextId:contextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
      const isolated=async expression=>{
        const result=await session.send('Runtime.evaluate',{contextId,expression,returnByValue:true});
        assert(!result.exceptionDetails);
        return result.result.value;
      };
      await isolated(`(()=>{
        const timer=globalThis.setTimeout;
        globalThis.setTimeout=function(callback,ms,...args){
          if(ms!==80)return timer(callback,ms,...args);
          globalThis.setTimeout=timer;
          globalThis.resumeSettle=()=>callback(...args);
          return 0;
        };
      })()`);
      unfreeze=()=>isolated('resumeSettle();delete globalThis.resumeSettle');
    }
    hooks.inspectDraft=async d=>{
      reads.push(['inspect',!!d.text,!!d.commitProof,!!d.requireModel]);
      return d.commitProof && mode!=='legacy'?'committed':'match';
    };
    hooks.verifyDraft=async d=>{
      reads.push([d.stage,!!d.text,!!d.commitProof]);
      if(marked && d.stage==='send')assert.equal(d.requireModel,true);
      if(d.stage==='write' && mode==='write-denied')return 'block';
      if(d.stage==='send'){
        if(mode==='late')await page.evaluate(()=>{window.draft='旧稿';});
        if(mode==='missing')await removeBinding();
      }
      return 'ok';
    };
    try{
      if(kind==='input')await ui.click('send');else await page.keyboard.press('Enter');
      const rejected=['settle-changed','write-denied'].includes(mode);
      const blocked=rejected||['late','missing'].includes(mode);
      if(unfreeze){
        await ui.until(s=>reads.some(r=>r[0]==='write')&&s.field.busy);
        assert(!reads.some(r=>r[0]==='send'));
        assert.deepEqual(await page.evaluate(()=>sent),[]);
        if(mode==='settle-changed')await page.evaluate(()=>{window.draft='旧稿';});
        await unfreeze();
      }
      await ui.until(s=>reads.some(r=>r[0]===(rejected?'write':'send'))&&!s.field.busy);
      const quick=!['legacy','uncontrolled'].includes(mode);
      const expected=[['write',true,false]];
      if(!rejected)expected.push(['send',true,quick&&!marked]);
      assert.deepEqual(reads.filter(r=>r[0]!=='inspect'),expected,site+' '+mode);
      assert.equal(reads.filter(r=>r[0]==='inspect'&&!r[1]).length,1,'one exact empty read before a fresh write');
      if(quick)assert(reads.some(r=>r[0]==='inspect'&&r[1]&&r[3]&&r[2]===!marked),'committed model evidence before early completion');
      const event=site.endsWith('?enter')?'keydown':'click';
      assert.deepEqual(await page.evaluate(()=>sent),blocked?[]:[[event,'Hello']],site+' '+mode);
      assert.equal((await ui.snapshot()).field.value,blocked?'Hello':'');
    }finally{delete hooks.inspectDraft;delete hooks.verifyDraft;}
    console.log('PASS controlled editor commit and final recheck',site,mode);
  }
}

async function safeRoutes(browser){
  const panel=require('../fixtures/safe-panel.cjs');
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({
    contentType:'text/html',body:fixture(r.request().url().slice(8),true)
  }):r.abort());
  const session=await page.context().newCDPSession(page);
  await attach(session,[]);
  const old=hooks.fetch;
  hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
    body:Buffer.from(JSON.stringify([{translations:[{text:'Hello',to:'en'}]}])).toString('base64')});
  try {
    for(const site of [...chatRoutes,'web.snapchat.com/?enter','www.snapchat.com/web?enter']){
      const url='https://'+site;
      store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={
        draft:'edge',reverse:'off',bubble:'off',lang:'en',sendMode:'quick',livePreview:false,
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
      };
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await page.locator('#entry').evaluate(mountEditor,editorKind(site));
      const ui=await panel(page,session);
      if(chatRoutes.includes(site))await require('./google-mini.cjs')(page,hooks);
      // A newly painted paragraph can shift the row between pointer sampling
      // and the click. Even the strip above the first line must accept input.
      await ui.until(s=>s.field.visible && s.field.clickable);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      await ui.fill('field','one\ntwo\nthree');
      await ui.until(s=>s.field.height>=60 && s.send.clickable && s.shield.visible);
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await ui.until(s=>!s.field.value && s.field.height===21);
      assert.equal(await page.locator('#ct-tab .bt-rail-language').textContent(),'英',site);
      const bar=await page.locator('#bt-safe-composer').boundingBox();
      await page.mouse.click(bar.x+20,bar.y+1);
      assert((await ui.snapshot()).field.focused,site+' top of input');
      await page.keyboard.insertText('草稿');
      assert.equal((await ui.snapshot()).field.value,'草稿',site);
      await ui.checkActionMenu();
      assert.deepEqual(await page.evaluate(()=>sent),[],site+' focused message menu');
      await page.locator('#entry').evaluate(box=>{
        const picker=document.createElement('div');
        picker.dataset.testid='emoji-picker';
        picker.innerHTML='<button id="chooseFace" type="button"><span data-emoji="👩🏽‍💻">👩🏽‍💻</span></button>';
        picker.onclick=()=>{picker.remove();box.chooseEmoji('👩🏽‍💻')};
        document.body.append(picker);
      });
      await page.locator('#chooseFace span').click();
      await ui.until(s=>s.field.value==='草稿👩🏽‍💻' && s.field.focused);
      assert.deepEqual(await page.evaluate(()=>[sent,draft]),[[],'你好👩🏽‍💻'],site+' unrelated draft is not the picker placeholder');
      await ui.fill('field','测试内容');
      await session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(()=>[sent,draft]),[[],'你好👩🏽‍💻']);
      await session.send('Input.insertText',{text:'你'});
      await page.waitForTimeout(130);
      await page.keyboard.press('Enter');
      await ui.until(s=>s.field.value==='Hello');
      assert.deepEqual(await page.evaluate(()=>[sent,draft]),[[],'']);
      await ui.fill('field','Hello there 😊');
      await ui.click('send');
      await ui.until(s=>!s.field.busy && s.field.value==='');
      const event=site.endsWith('?enter')?'keydown':'click';
      assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊']],site);
      await ui.fill('field','OK');
      await page.keyboard.press('Enter');
      await ui.until(s=>!s.field.busy && s.field.value==='');
      assert.deepEqual(await page.evaluate(()=>sent),[[event,'Hello there 😊'],[event,'OK']],site);
      assert.deepEqual(errors,[]);
      await checkSecondaryInputs(page,ui,site,event);
      if(event==='click')await checkInlinePhoto(page,ui,site);
      if(site.includes('pof.')){
        await page.reload();
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await checkBackgroundRefresh(page,session,await panel(page,session));
      }
      assert.deepEqual(errors,[]);
      console.log('PASS safe input, IME, replacement, manual edits, emoji, click and Enter',site);
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await page.locator('#entry').evaluate(mountEditor,editorKind(site));
      await checkSiblingReply(page,await panel(page,session,true),site,event);
      await checkPlainCommit(page,session,panel,site);
      if(event==='keydown')await checkEnterLanguages(page,session,panel,site);
      assert.deepEqual(errors,[]);
    }
  }finally{hooks.fetch=old;await page.close();}
}
// Exercise the standalone resource embedded in the Windows host, without
// installing either full patch bundle. All pages stay in this test context.
async function startupRoutes(browser){
  const page=await browser.newPage();
  try{
    const path=require('node:path');
    const source=require('node:fs').readFileSync(path.resolve(process.argv[2],'../contentscript/wbx-input-lock.js'),'utf8');
    const session=await page.context().newCDPSession(page);
    await session.send('Page.enable');
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      if(!r.request().isNavigationRequest())return r.abort();
      const site=r.request().url().slice(8);
      const tg=site.startsWith('web.telegram.org/');
      const body=!tg?fixture(site,true):site.includes('/a/')?
        '<main id="MiddleColumn"><div class="Composer"><div id="entry" data-testid="message-input" contenteditable="true" role="textbox"></div></div></main>':
        '<main class="chat active"><div class="chat-input-main"><div id="entry" class="input-message-input" contenteditable="true" data-chat-input-editor="tiptap" role="textbox"></div></div></main>';
      return r.fulfill({contentType:'text/html',body:body+
        '<div role="dialog"><form id="choice"><footer><button type="submit">确认</button></footer></form></div><input id="find" type="search">'});
    });
    // A client that ignores runImmediately registers for future navigation
    // but needs the isolated-world fallback for the already open document.
    await page.goto('https://web.whatsapp.com/');
    const {identifier}=await session.send('Page.addScriptToEvaluateOnNewDocument',{source,worldName:'bt_patch'});
    const {frameTree}=await session.send('Page.getFrameTree');
    const {executionContextId}=await session.send('Page.createIsolatedWorld',{frameId:frameTree.frame.id,worldName:'bt_patch'});
    const evaluate=async expression=>{
      const result=await session.send('Runtime.evaluate',{expression,contextId:executionContextId,returnByValue:true});
      assert(!result.exceptionDetails,result.exceptionDetails?.exception?.description);
      return result.result.value;
    };
    assert.equal(await evaluate('typeof globalThis.__btEarlySendLock'),'undefined');
    await evaluate(source);
    await evaluate(source);
    assert.equal(await evaluate('globalThis.__btEarlySendLock'),true);
    assert.equal(await page.evaluate(()=>typeof globalThis.__btEarlySendLock),'undefined');
    await page.locator('#entry').focus();
    await page.keyboard.insertText('中文测试');
    assert.equal(await page.locator('#entry').textContent(),'');
    await page.locator('#entry').evaluate(el=>el.textContent='🥹');
    await page.keyboard.press('Enter');
    await page.locator('#go').click();
    assert.deepEqual(await page.evaluate(()=>sent),[]);
    await page.locator('#find').fill('联系人');
    assert.equal(await page.locator('#find').inputValue(),'联系人');
    await session.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
    await session.send('Page.addScriptToEvaluateOnNewDocument',{source,worldName:'bt_patch',runImmediately:true});
    console.log('PASS existing chat locked after ignored runImmediately, native emoji cannot submit');
    for(const site of [...sites,'web.telegram.org/a/','web.telegram.org/k/']){
      await page.goto('https://'+site);
      await page.evaluate(()=>{
        window.confirmed=0;
        document.querySelector('#choice').onsubmit=e=>{e.preventDefault();window.confirmed++};
      });
      await page.locator('#entry').focus();
      await page.keyboard.type('Hi');
      await page.keyboard.insertText('测试');
      assert.equal(await page.locator('#entry').evaluate(n=>n.value??n.textContent),'',site);
      await page.locator('#choice button').click();
      assert.equal(await page.evaluate(()=>window.confirmed),1,site);
      await page.locator('#find').fill('联系人');
      assert.equal(await page.locator('#find').inputValue(),'联系人',site);
      if(chatRoutes.includes(site) || site==='web.whatsapp.com/'){
        // A prefilled edit dialog can appear before the translator or MAIN guard.
        await page.evaluate(wa=>{
          const dialog=document.createElement('section');
          dialog.role='dialog';
          dialog.innerHTML='<h2>Edit message</h2><textarea aria-label="Edit message">中文原稿</textarea>'+
            '<button type="button" aria-label="Emoji">☺</button><button type="button" id="edit-save"></button>';
          const save=dialog.lastElementChild;
          if(wa)save.innerHTML='<span data-icon="wds-ic-checkmark"><svg width="24" height="24"><path d="M1 10 L8 17 L18 3"/></svg></span>';
          else save.ariaLabel=save.textContent='Save changes';
          window.saves=window.picks=0;
          save.onclick=()=>saves++;
          save.previousElementSibling.onclick=()=>picks++;
          document.body.append(dialog);
        },site==='web.whatsapp.com/');
        await page.locator('button[aria-label=Emoji]').last().click();
        await page.locator('#edit-save').click();
        await page.locator('#edit-save').press('Enter');
        assert.deepEqual(await page.evaluate(()=>[saves,picks]),[0,1],site+' startup edit');
        await page.locator('#edit-save').evaluate(save=>{
          const copy=save.cloneNode(true);
          copy.id='edit-copy';copy.onclick=save.onclick;save.after(copy);
        });
        await page.locator('#edit-copy').click();
        assert.equal(await page.evaluate(()=>saves),0,site+' duplicate edit action');
        await page.locator('#edit-save').evaluate(save=>{
          save.closest('section').querySelector('textarea').remove();
          save.nextElementSibling.remove();
        });
        await page.locator('#edit-save').click();
        assert.equal(await page.evaluate(()=>saves),1,site+' button-only action');
      }
      console.log('PASS standalone lock, search and button-only popup',site);
    }
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
async function checkDrawerReconnect(browser) {
  const page=await browser.newPage();
  try {
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<section id="ui"></section>'}));
    await page.goto('https://www.messenger.com/t/fixture');
    await page.addScriptTag({path:require('node:path').resolve(process.argv[2],'..','contentscript','wbx-media-draft.js')});
    await page.evaluate(()=>{
      window.requests=[];
      window.accounts=['First','Second'];
      window.chrome??={};
      // Older workers without discovery use a relay whose port may disconnect between searches.
      window.chrome.runtime={sendMessage:async()=>undefined,getURL:()=>'/relay',connect(){
        let receive;
        return {disconnect(){},onDisconnect:{addListener:fn=>window.dropRelay=fn},
          onMessage:{addListener:fn=>receive=fn},postMessage({seq,request:{action,account}}){
            if(action==='list')requests.push([account,accounts[account]]);
            const value=action==='connect'?{accounts}:{items:[{id:'item',title:accounts[account]}]};
            receive({seq,result:{ok:true,value}});
          }};
      }};
      openBeyondMediaDraft({ui:document.querySelector('#ui'),onClose(){}});
    });
    const pick=page.locator('#bt-media-drawer select');
    await pick.selectOption('1');
    const reconnect=async names=>{
      await page.evaluate(next=>{accounts=next;dropRelay();},names);
      await page.getByRole('button',{name:'搜索',exact:true}).click();
      await page.waitForFunction(()=>!/正在/.test(document.querySelector('#bt-media-drawer [role=status]').textContent));
    };
    await reconnect(['First','Second']);
    assert.equal(await pick.inputValue(),'1','reconnected account must agree with the visible selection');
    await reconnect(['Second','First']);
    assert.equal(await pick.inputValue(),'0');
    for(const names of [['First'],['Second','Second']]){
      await reconnect(names);
      assert.equal(await pick.inputValue(),'');
      assert(await pick.isVisible());
      assert.equal(await page.locator('.bt-media-tile').count(),0);
    }
    assert.deepEqual(await page.evaluate(()=>requests),[[0,'First'],[1,'Second'],[1,'Second'],[0,'Second']]);
    await pick.selectOption('1');
    assert.deepEqual(await page.evaluate(()=>requests.at(-1)),[1,'Second']);
    console.log('PASS media reconnect keeps selection or requires explicit choice');
  } finally { await page.close(); }
}
async function checkWhatsAppAttachmentMenu(browser) {
  const page=await browser.newPage();
  try {
    await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
      '<main id="main"><header><span title="+12025550112"></span></header><footer><div contenteditable="true">Draft</div></footer></main><section id="ui"></section>'}));
    await page.goto('https://web.whatsapp.com/');
    await page.addScriptTag({path:require('node:path').resolve(process.argv[2],'..','contentscript','wbx-media-draft.js')});
    await page.evaluate(()=>{
      const replies={connect:{accounts:['fixture']},list:{items:[{id:1,title:'test'}]},
        preview:{contentType:'image/gif',base64:'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='},
        file:{contentType:'video/mp4',base64:'AQI='}};
      window.chrome??={};
      window.chrome.runtime={sendMessage:async ({action})=>({ok:true,value:replies[action]})};
      const delay=window.setTimeout,footer=document.querySelector('footer'),header=document.querySelector('header span');
      window.setTimeout=(fn,ms,...args)=>delay(()=>{
        if(ms===100&&window.switchPending){
          window.switchPending=false;header.title='+12025550113';
          footer.querySelector('button').ariaLabel='Attach';
        }
        fn(...args);
      },ms===100||ms===70?0:ms);
      window.begin=mode=>{
        closeBeyondMediaDraft();
        document.querySelectorAll('.fixture').forEach(n=>n.remove());
        window.events=[];window.done=false;window.switchPending=mode==='switch';
        header.title='+12025550112';
        const add=(parent,label,action)=>{
          const button=document.createElement('button');
          button.className='fixture';button.ariaLabel=label;
          button.onclick=()=>{events.push(label);action?.();};
          parent.append(button);return button;
        };
        const menu=()=>add(document.body,'Photos & videos',()=>{
          const input=document.createElement('input');
          input.type='file';input.accept='video/*';input.className='fixture';
          input.onchange=()=>{
            events.push(input.files[0].name);
            const video=document.createElement('video');
            video.className='fixture';video.src=URL.createObjectURL(input.files[0]);document.querySelector('main').append(video);
            add(document.querySelector('main'),'Send');
          };
          document.body.append(input);input.click();
        }).setAttribute('role','menuitem');
        if(mode==='outside')add(document.querySelector('header'),'Profile');
        if(mode==='send')add(footer,'Send file');
        if(mode==='unknown'||mode==='switch')add(footer,mode==='switch'?'Emoji':'Unknown');
        if(mode==='ambiguous')add(footer,'Attach');
        if(['ok','ambiguous','stale-menu'].includes(mode)){
          add(footer,'附加',menu).innerHTML='<span data-icon="wds-ic-plus-rounded"></span>';
          if(mode==='stale-menu')menu();
        }
        openBeyondMediaDraft({ui:document.querySelector('#ui'),guardReady:()=>true,notify:()=>window.done=true,onClose(){}});
      };
    });
    const results={};
    for(const mode of ['outside','send','unknown','switch','ambiguous','stale-menu','ok']){
      await page.evaluate(mode=>begin(mode),mode);
      await page.locator('.bt-media-tile').click();
      await page.getByRole('button',{name:'作为视频加入草稿'}).click();
      await page.waitForFunction(()=>done||/菜单|原聊天/.test(document.querySelector('#bt-media-drawer [role=status]')?.textContent),null,{timeout:5000});
      results[mode]=await page.evaluate(()=>[done,events]);
    }
    assert.deepEqual(results,{outside:[false,[]],send:[false,[]],unknown:[false,[]],switch:[false,[]],
      ambiguous:[false,[]],'stale-menu':[false,[]],ok:[true,['附加','Photos & videos','clip.mp4']]},
      'WhatsApp attachment handoff only clicks the original composer action');
    console.log('PASS WhatsApp scoped attachment menu, stale chat and file handoff');
  } finally { await page.close(); }
}
async function checkAttachmentHandoff(browser) {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.setContent('<main><textarea></textarea></main><section id="ui"></section>');
    await page.addScriptTag({path:require('node:path').resolve(process.argv[2],'..','contentscript','wbx-media-draft.js')});
    await page.evaluate(()=>{
      // Keep the real handoff and DOM events, accelerate only media preview polling.
      const delay=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>delay(fn,ms===150?0:ms,...args);
      const replies={connect:{accounts:['fixture']},list:{items:[{id:1,title:'test'}]},
        preview:{contentType:'image/gif',base64:'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='},
        file:{contentType:'video/mp4',base64:'AQI='}};
      window.chrome??={};
      window.chrome.runtime={sendMessage:async ({action})=>({ok:true,value:replies[action]})};
      window.begin=mode=>{
        window.events=[];window.done=false;
        const main=document.querySelector('main'),controller=new AbortController();
        main.innerHTML='<textarea></textarea>'+(['input','change'].includes(mode)?'<input type=file><input type=file>':'');
        window.received=[];
        window.notice='';
        if(mode==='file-late')main.insertAdjacentHTML('beforeend','<input type=file accept="video/*">');
        if(mode==='other')main.innerHTML='<section data-conversation-id="mine"><textarea></textarea></section>'+
          '<section data-conversation-id="other"><input type=file></section>';
        if(mode==='occupied'){
          main.insertAdjacentHTML('afterbegin','<input type=file>');
          const data=new DataTransfer();
          data.items.add(new File(['first'],'previous.mp4',{type:'video/mp4'}));
          main.querySelector('input').files=data.files;
        }
        const editor=main.querySelector('textarea');
        let active=true;
        for(const type of ['input','change','focus','paste','dragenter','dragover','drop']){
          main.addEventListener(type,e=>{
            events.push([type,active]);
            if(mode===type)active=false;
            if(mode.endsWith('-late') || mode==='drop-only'){
              // The site queues the file, retaining its own input. Its preview can be a canvas or a later network response.
              if(type==='change')received.push(['file',e.target.files[0].name]);
              if(type==='paste' && mode!=='drop-only'){
                e.preventDefault();
                received.push(['paste',e.clipboardData.files[0].name]);
              }
              if(type==='drop'){
                const file=e.dataTransfer.files[0];
                received.push(['drop',file.name]);
                const preview=document.createElement('video');
                preview.src=URL.createObjectURL(file);
                main.append(preview);
              }
            }
            if(['ok','other','occupied'].includes(mode)&&type==='paste'){
              const preview=document.createElement('video');
              preview.src=URL.createObjectURL(e.clipboardData.files[0]);
              main.append(preview);
            }
          },{capture:true,signal:controller.signal});
        }
        openBeyondMediaDraft({ui:document.querySelector('#ui'),editor,current:()=>active,
          notify:message=>{window.notice=message;window.done=true;},onClose:()=>controller.abort()});
      };
    });
    for (const mode of ['input','change','focus','paste','dragenter','dragover','ok','other','occupied']) {
      await page.evaluate(mode=>begin(mode),mode);
      await page.locator('.bt-media-tile').click();
      await page.getByRole('button',{name:'作为视频加入草稿'}).click();
      await page.waitForFunction(()=>done||/原聊天/.test(document.querySelector('#bt-media-drawer [role=status]')?.textContent),null,{timeout:5000});
      const state=await page.evaluate(()=>({events,done,file:document.querySelector('main input')?.files[0]?.name}));
      const success=['ok','other','occupied'].includes(mode);
      assert.equal(state.done,success,mode+' '+JSON.stringify(state.events));
      assert(state.events.some(([type])=>type===(success?'paste':mode)),mode);
      if(mode==='other'||mode==='occupied'){
        assert.equal(state.file,mode==='other'?undefined:'previous.mp4',mode);
        assert(!state.events.some(([type])=>type==='change'||type==='input'),mode);
      }
      assert(state.events.every(([,active])=>active),mode+' must not transfer files to a different chat');
      await page.evaluate(()=>closeBeyondMediaDraft());
    }
    const deliveries=[];
    for(const mode of ['file-late','paste-late','drop-only','paste-late']){
      await page.evaluate(mode=>begin(mode),mode);
      await page.locator('.bt-media-tile').click();
      await page.getByRole('button',{name:'作为视频加入草稿'}).click();
      await page.waitForFunction(()=>done,null,{timeout:5000});
      deliveries.push(await page.evaluate(()=>({received,notice})));
    }
    console.log('media deliveries '+JSON.stringify(deliveries.map(d=>d.received.length)));
    assert.deepEqual(deliveries.map(d=>d.received),['file','paste','drop','paste'].map(type=>[[type,'clip.mp4']]),
      'one media file per gesture even without an immediate blob preview');
    for(const {notice} of deliveries)assert.match(notice,/核对/);
    assert.deepEqual(errors,[]);
    console.log('PASS media attachment handoff');
  } finally { await page.close(); }
}
async function main(){
  const browser=await chromium.launch();
  try{
    await checkDrawerReconnect(browser);
    await checkWhatsAppAttachmentMenu(browser);
    await checkAttachmentHandoff(browser);
    await require('./recovery-copy.cjs')(browser,fixture);
    await require('./startup-forms.cjs')(browser);
    await startupRoutes(browser);
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    hooks.fetch=async d=>({status:503,url:d.url,headers:{},body:''});
    await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({
      contentType:'text/html',body:fixture(r.request().url().slice(8))
    }):r.abort());
    await editorBoundaries(page);
    await require('./route-identity.cjs')(browser,fixture);
    await safeRoutes(browser);
    const log=[];
    await attach(await page.context().newCDPSession(page),log,{loseHello:true});
    page.setDefaultTimeout(5000);
    await whatsappLexical(page,store,hooks);
    await routeChecks(page);
    await snapchatEnter(page);
    assert.ok(log.includes('lost hello') && log.includes('hello'));
    for(const site of sites){
      const url='https://'+site;
      store['gm:translate:chat-tr-all-v3:'+new URL(url).origin]={
        draft:'off',reverse:'off',bubble:'off',lang:'en',livePreview:false,
        btFreeDefaultV4:true,btLaneFixV1:true,btLocalGoneV1:true
      };
      await page.goto(url);
      await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-send-guard-ready',{cancelable:true})));
      const editor=page.locator('#entry'),button=page.locator('#go');
      // Popup pages may intentionally have no translator. Set a restored
      // draft even when the page is still guarding the input at startup.
      if(!await page.locator('footer[role=dialog]').count())
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
      await editor.evaluate(n=>{
        if('value' in n)n.value='OK 你好𠀀';else n.textContent='OK 你好𠀀';
        n.dispatchEvent(new InputEvent('input',{bubbles:true}));
      });
      await editor.press('Enter');
      await editor.press('Control+Enter');
      await button.press('Space');
      await button.click();
      await page.evaluate(()=>{
        const box=document.querySelector('#entry'),button=document.querySelector('#go');
        for(const type of ['touchstart','touchend'])button.dispatchEvent(new Event(type,{bubbles:true,cancelable:true}));
        box.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'insertParagraph'}));
        document.querySelector('form').requestSubmit();
        button.ariaLabel=button.textContent='Send reply';
      });
      await button.click();
      assert.deepEqual(await page.evaluate(()=>sent),[],site);
      await editor.evaluate(n=>{
        if('value' in n)n.value='Unverified draft';else n.textContent='Unverified draft';
        n.dispatchEvent(new InputEvent('input',{bubbles:true}));
      });
      hooks.verifyDraft=async()=> 'block';
      await editor.press('Enter');
      await button.click();
      await page.evaluate(()=>document.querySelector('form').requestSubmit());
      delete hooks.verifyDraft;
      assert.deepEqual(await page.evaluate(()=>sent),[],site+' unverified Latin-only draft');
      if(!await page.locator('footer[role=dialog]').count()){
        await checkActions(page,site);
        await checkSubmission(page,site);
        if(chatRoutes.includes(site))await checkRecipient(page,site);
        await page.goto(url);
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await editor.pressSequentially('dasd1');
        await editor.press('Enter');
        await page.waitForFunction(()=>sent.length);
        assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[['click','dasd1']],site+' direct English');
        // Restore the editor without a trusted keystroke after the prior send.
        await editor.evaluate(n=>{
          if('value' in n)n.value='Recovered';else n.textContent='Recovered';
          n.dispatchEvent(new InputEvent('input',{bubbles:true}));
        });
        const prompts=[];
        const reject=async d=>{prompts.push(d.message());await d.dismiss();};
        page.on('dialog',reject);
        await editor.dispatchEvent('keydown',{key:'Enter',code:'Enter'});
        await button.dispatchEvent('click');
        assert.deepEqual(await page.evaluate(()=>sent),[],site+' requires a user gesture');
        await editor.press('Enter');
        await page.waitForFunction(()=>sent.length);
        assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[['click','Recovered']],site);
        await editor.fill('Back in chat');
        await page.evaluate(()=>window.dispatchEvent(new PopStateEvent('popstate')));
        await editor.press('Enter');
        await page.waitForFunction(()=>sent.length);
        page.off('dialog',reject);
        assert.deepEqual(prompts,[],site+' silent verification');
        assert.deepEqual(await page.evaluate(()=>sent),[['click','Back in chat']],site+' restored draft');
        // Exercise user sends after rich editors commit a paste or an emoji
        // outside the browser's native typing events.
        const kind=editorKind(site);
        await page.reload();
        await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
        await editor.evaluate(mountEditor,kind);
        for(const suffix of ['', '👍🏽', '👩‍💻', '😅']){
          const body=kind==='input'?'Back again':'Back\nagain';
          await editor.evaluate((el,body)=>{
            if('value' in el){
              el.value=body;
              el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertFromPaste'}));
            }else{
              const clipboardData=new DataTransfer();
              clipboardData.setData('text/plain',body);
              el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
            }
          },body);
          if(suffix){
            await editor.press('Control+End');
            await page.keyboard.insertText('!');
            await editor.evaluate((el,suffix)=>{
              if('value' in el)el.value+=suffix;
              else el.lastElementChild.firstElementChild.textContent+=suffix;
              el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
            },suffix);
          }
          if(suffix==='😅'){
            await expireTypingTimer(page);
            await button.click();
          }else await editor.press('Enter');
          await page.waitForFunction(()=>sent.length).catch(async err=>{
            console.error(site,kind,suffix,await page.locator('#ct-toast').allTextContents());throw err;
          });
          assert.deepEqual(await page.evaluate(()=>sent.splice(0)),[['click',body+(suffix?'!'+suffix:'')]],site);
        }
        Object.assign(store['gm:translate:chat-tr-all-v3:'+new URL(url).origin],{draft:'edge',sendMode:'direct'});
        const result=kind==='input'?'Checked 😊':'Checked\nHello 😊';
        hooks.fetch=async d=>({status:200,url:d.url,headers:{'content-type':'application/json'},
          body:Buffer.from(JSON.stringify([{translations:[{text:result,to:'en'}]}])).toString('base64')});
        for(const stale of [false,true,'edit']){
          const editing=stale==='edit';
          store['gm:translate:chat-tr-all-v3:'+new URL(url).origin].sendMode=editing?'quick':'direct';
          const stages=[];
          hooks.verifyDraft=async d=>{
            stages.push(d.stage);
            if(stale===true && d.stage==='send')await page.evaluate(()=>{
              window.previousDraft=window.draft;
              window.draft='中文残留';
            });
            return 'ok';
          };
          await page.reload();
          await page.waitForFunction(()=>!document.dispatchEvent(new Event('bt-strict-translator-ready',{cancelable:true})));
          await editor.evaluate(mountEditor,kind);
          assert.deepEqual(await page.evaluate(()=>editEvents),
            [...Array(3).fill(['keydown','keypress','keyup']).flat(),'beforeinput'],site);
          if(stale===true)await expireTypingTimer(page);
          await editor.press('Enter');
          if(editing){
            await page.locator('#ct-toast').filter({hasText:'再按 Enter'}).waitFor();
            await editor.press('Control+End');
            await page.keyboard.insertText('!');
            await editor.press('Enter');
          }
          await page.waitForFunction(()=>sent.length||document.querySelector('#bt-main-guard-alert:not([hidden])')).catch(async err=>{
            console.error(site,kind,stages,errors,await editor.evaluate(n=>[n.value,n.innerHTML,window.draft]),
              await page.locator('#ct-toast,#bt-main-guard-alert,#bt-input-lock-status').allTextContents());
            throw err;
          });
          assert.deepEqual(stages,['write','send'],site);
          assert.deepEqual(await page.evaluate(()=>sent),stale===true?[]:[['click',editing?result+'!':result]],site+' '+kind);
        }
        delete hooks.verifyDraft;
      }
      assert.deepEqual(errors,[],site);
      console.log('PASS Chinese send guard',site);
    }
  }finally{await browser.close();}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={chatRoutes,editorKind,fixture,mountEditor,checkAttachmentHandoff,checkWhatsAppAttachmentMenu,checkBackgroundRefresh,checkSubmission};
