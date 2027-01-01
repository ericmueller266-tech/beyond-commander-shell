const assert=require('node:assert/strict');
// Observe the closed shadow via DevTools. Keep the production bundles intact;
// all actions go through real mouse/keyboard input, never element.click().
async function panel(page, session, measureEntry=false) {
  await page.locator('#bt-safe-composer').waitFor({state: 'attached'});
  const {root} = await session.send('DOM.getDocument');
  const {nodeId} = await session.send('DOM.querySelector', {nodeId: root.nodeId, selector: '#bt-safe-composer'});
  const {node} = await session.send('DOM.describeNode', {nodeId, pierce: true});
  const {object} = await session.send('DOM.resolveNode', {backendNodeId: node.shadowRoots[0].backendNodeId});
  async function snapshot() {
    const {result, exceptionDetails} = await session.send('Runtime.callFunctionOn', {
      objectId: object.objectId, returnByValue: true, arguments:[{value:measureEntry}],
      functionDeclaration: `function(measureEntry){
        if(!this.host.isConnected)throw Error('panel detached');
        const items=Object.fromEntries([...this.querySelectorAll('[data-safe]')].map(el=>{
          const b=el.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2;
          return [el.dataset.safe, {focused:this.activeElement===el,value:el.value??el.textContent, placeholder:el.placeholder, disabled:el.disabled, busy:el.ariaBusy==='true', readOnly:el.readOnly, x, y,
            width:b.width, height:b.height, scrollHeight:el.scrollHeight, scrollTop:el.scrollTop, label:el.ariaLabel,
            fontFamily:el.tagName==='TEXTAREA'?getComputedStyle(el).fontFamily:undefined,
            emojiVariant:measureEntry&&el.tagName==='TEXTAREA'?getComputedStyle(el).getPropertyValue('font-variant-emoji'):undefined,
            visible:b.width>0&&b.height>0&&getComputedStyle(el).visibility==='visible',
            clickable:el.contains(this.elementFromPoint(x,y))}];
        }));
        // 侧栏展开会改变原生输入框宽度，跨帧读取可能拿到两套坐标。
        const editor=measureEntry&&document.querySelector('#entry');
        if(editor)items.field.nativeRect=editor.getBoundingClientRect().toJSON();
        const mic=measureEntry&&document.querySelector('#mic');
        if(mic&&items.send)items.send.nativeRect=mic.getBoundingClientRect().toJSON();
        return items;
      }`
    });
    assert(!exceptionDetails, exceptionDetails?.exception?.description);
    return result.value;
  }
  async function until(predicate) {
    const deadline = Date.now() + 10000;
    let state;
    do {
      state = await snapshot();
      if (predicate(state)) return state;
      await page.waitForTimeout(40);
    } while (Date.now() < deadline);
    assert.fail(`Panel condition ${predicate} not reached: ${JSON.stringify(state)}`);
  }
  async function click(key, twice = false, marks) {
    const state = await until(s => s[key]?.clickable && !s[key].disabled);
    const {x,y} = state[key];
    if (marks) marks.ready = performance.now();
    if (twice) await page.mouse.dblclick(x,y);
    else await page.mouse.click(x,y);
  }
  // 记录驱动端实际经过的时间，不加浏览器往返。各段均包含自动化协议开销。
  async function fill(key, value, marks) {
    await click(key, false, marks);
    if (marks) marks.clicked = performance.now();
    await page.keyboard.press('Control+a');
    if (marks) marks.selected = performance.now();
    await page.keyboard.insertText(value);
    if (marks) marks.inserted = performance.now();
    await until(s => s[key].value === value);
  }
  // Keep a non-editable message menu focused for two paints. A check after
  // dismissal alone misses a native editor exposed for the menu's lifetime.
  async function checkActionMenu() {
    const before=await snapshot();
    await page.evaluate(()=>{
      const menu=document.createElement('div');
      menu.id='fixture-actions';
      menu.role='menu';
      menu.innerHTML='<button type="button" role="menuitem">Copy</button>';
      // The app routes keys to the focused menu before document-level chat
      // shortcuts. Keep the item mounted through keyup so it owns all three.
      menu.firstChild.onclick=()=>{menu.dataset.activated='1';};
      for(const type of ['keydown','keypress','keyup'])menu.addEventListener(type,e=>{
        if(e.key!=='Enter')return;
        e.stopPropagation();
        if(type==='keyup' && menu.dataset.activated)menu.remove();
      });
      document.body.append(menu);
      menu.firstChild.focus();
    });
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const current=await snapshot();
    assert(current.field.visible && current.shield.visible,'focused message actions keep the safe composer visible');
    assert.equal(current.field.value,before.field.value);
    assert(await page.locator('#fixture-actions button').evaluate(b=>b===document.activeElement));
    await page.keyboard.press('Enter');
    await page.locator('#fixture-actions').waitFor({state:'detached'});
    await until(s=>s.field.visible && s.field.value===before.field.value);
  }
  // Hold the host read so the site can reclaim focus during cleanup. No
  // picker click occurred, so this native emoji is not a user-confirmed draft.
  async function checkNativeResidue(hooks,selector,glyph) {
    const reached=Promise.withResolvers(),release=Promise.withResolvers();
    const inspect=hooks.inspectDraft;
    let checkedEmpty=false;
    hooks.inspectDraft=async d=>{
      if(d.text===glyph){reached.resolve(true);await release.promise;}
      if(d.text==='')checkedEmpty=true;
      return inspect?inspect(d):'match';
    };
    try {
      await click('field');
      await page.keyboard.press('Enter');
      assert(await Promise.race([reached.promise,page.waitForTimeout(3000).then(()=>false)]),'expected native residue inspection');
      const native=page.locator(selector);
      assert(await native.evaluate(n=>{n.focus();return document.activeElement===n;}),'test must target the native editor');
      await page.keyboard.press('Enter');
      assert.deepEqual(await page.evaluate(()=>sent),[]);
      release.resolve();
      // A blank DOM can precede the host's verification of the editor model.
      await until(s=>checkedEmpty && s.field.focused && !s.field.busy && !s.field.value);
      await page.waitForFunction(sel=>{
        const n=document.querySelector(sel);
        return n && !(n.value??n.innerText).trim() && !n.querySelector('img');
      },selector);
    } finally {
      release.resolve();
      if(inspect)hooks.inspectDraft=inspect;
      else delete hooks.inspectDraft;
    }
    assert.deepEqual(await page.evaluate(()=>sent),[],'native emoji residue must not be submitted by Enter');
  }
  // Take the first accessibility state at the mutation checkpoint, even on
  // machines where protocol polling would only see the following paint.
  async function watchReview(){
    const id=object.objectId;
    const {result,exceptionDetails}=await session.send('Runtime.callFunctionOn',{
      objectId:id,functionDeclaration:`function(){
        const send=this.querySelector('[data-safe=send]');
        const shield=this.querySelector('[data-safe=shield]');
        const state={label:null};
        const observer=new MutationObserver(()=>{
          if(send.ariaLabel!=='确认发送')return;
          observer.disconnect();
          state.label=shield.ariaLabel;
        });
        observer.observe(send,{attributes:true,attributeFilter:['aria-label']});
        return state;
      }`
    });
    assert(!exceptionDetails && result.objectId);
    return async()=>{
      try {
        const state=await session.send('Runtime.callFunctionOn',{objectId:result.objectId,
          functionDeclaration:'function(){return this.label}',returnByValue:true});
        assert(!state.exceptionDetails);
        return state.result.value;
      } finally { await session.send('Runtime.releaseObject',{objectId:result.objectId}); }
    };
  }
  return {snapshot, until, click, fill, checkActionMenu, checkNativeResidue, watchReview};
}


module.exports=panel;
