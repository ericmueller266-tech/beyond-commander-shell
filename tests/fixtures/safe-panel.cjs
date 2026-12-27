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
  async function click(key, twice = false) {
    const state = await until(s => s[key]?.clickable && !s[key].disabled);
    const {x,y} = state[key];
    if (twice) await page.mouse.dblclick(x,y);
    else await page.mouse.click(x,y);
  }
  async function fill(key, value) {
    await click(key);
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(value);
    await until(s => s[key].value === value);
  }
  return {snapshot, until, click, fill};
}


module.exports=panel;
