'use strict';
const assert=require('node:assert/strict');

function sequence(seed){
  let state=seed>>>0;
  const pick=n=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state/4294967296*n);
  };
  const shuffle=items=>{
    for(let i=items.length-1;i>0;--i){
      const j=pick(i+1);
      [items[i],items[j]]=[items[j],items[i]];
    }
    return items;
  };
  return {pick,shuffle};
}

async function placeAtEnd(t){
  await t.ui.click('field');
  await t.page.keyboard.press('Control+End');
}

async function emoji(t){
  await placeAtEnd(t);
  await t.page.locator('#entry').evaluate((box,face)=>{
    const picker=document.createElement('div');
    picker.dataset.testid='emoji-picker';
    const button=document.createElement('button'),label=document.createElement('span');
    button.id='chooseFace';button.type='button';label.dataset.emoji=label.textContent=face;
    button.append(label);picker.append(button);
    picker.onclick=()=>box.chooseEmoji(face);
    document.body.append(picker);
  },t.face);
  const choice=t.page.locator('#chooseFace span');
  for(let i=0;i<2;++i){
    await choice.click();
    t.value+=t.face;
    t.native+=t.face;
    await t.ui.until(s=>s.field.value===t.value);
    assert.deepEqual(await t.page.evaluate(()=>[sent,draft]),[[],t.native],t.site+' persistent picker '+i);
  }
  await choice.evaluate(n=>n.closest('[data-testid="emoji-picker"]').remove());
}

async function compose(t){
  await placeAtEnd(t);
  await t.session.send('Input.imeSetComposition',{text:'ni',selectionStart:2,selectionEnd:2});
  // A physical IME selection sends key events but does not type a separate CR.
  // Playwright keyboard.press('Enter') also inserts a newline in a composing textarea.
  const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13};
  await t.session.send('Input.dispatchKeyEvent',{type:'rawKeyDown',...enter});
  await t.session.send('Input.dispatchKeyEvent',{type:'keyUp',...enter});
  assert.deepEqual(await t.page.evaluate(()=>[sent,draft]),[[],t.native],'IME selection must not submit');
  await t.session.send('Input.insertText',{text:'你'});
  // After committing a candidate, wait past the product's 100 ms IME guard
  // so the next generated action is a distinct user gesture.
  await t.page.waitForTimeout(130);
  t.value+='你';
}

function plan(t,index,rng){
  const faces=['👩🏽‍💻','😊','👍🏽','🤓'];
  const direct=rng.pick(2),resubmit=rng.pick(2);
  const ops=['source',...rng.shuffle(['emoji','ime','scroll','append']),'translate','review'];
  if(resubmit)ops.push('addHan','review');
  ops.push('edit',direct?'enter':'click','confirm');
  return Object.assign(t,{index,ops,face:faces[rng.pick(faces.length)],value:'',native:'你好',step:rng.pick(5200)+200});
}

module.exports=async function stress(tabs,errors,seed){
  assert(Number.isInteger(seed)&&seed>=0&&seed<=0xffffffff);
  const rng=sequence(seed);
  let pending=tabs.map((t,i)=>plan(t,i,rng));
  const steps=[];
  console.log('Seed',seed,'pages',pending.length);
  try{
    while(pending.length){
      // Shuffle at round boundaries, not on timers. Network and renderer timing may still vary.
      for(const t of rng.shuffle([...pending])){
        const {page,site,ui}=t;
        const op=t.ops.shift();
        steps.push(t.index+'='+op);
        await page.bringToFront();
        const read=()=>page.evaluate(()=>[sent,draft]);
        if(!['review','confirm','source'].includes(op)){
          const snap=await ui.snapshot();
          assert.equal(snap.field.value,t.value,site+' retained input');
          assert.deepEqual(await read(),[[],t.native],site+' native before '+op);
        }
        switch(op){
          case 'source': t.value='草稿'+t.index;await ui.fill('field',t.value);break;
          case 'emoji': await emoji(t);break;
          case 'ime': await compose(t);break;
          case 'append': await placeAtEnd(t);await page.keyboard.insertText('下一句');t.value+='下一句';break;
          case 'scroll':
            await page.locator('#conversation-message-list').evaluate((n,y)=>n.scrollTop=y,t.step);break;
          case 'translate': await placeAtEnd(t);await page.keyboard.press('Enter');continue;
          case 'review': t.value='Hello';t.native='';break;
          case 'addHan':
            await placeAtEnd(t);await page.keyboard.insertText('重新翻译');
            await ui.until(s=>s.field.value==='Hello重新翻译');
            await page.keyboard.press('Enter');continue;
          case 'edit': t.value=t.out;await ui.fill('field',t.out);break;
          case 'enter': await placeAtEnd(t);await page.keyboard.press('Enter');continue;
          case 'click': await ui.click('send');continue;
          case 'confirm':
            await ui.until(s=>s.field.value===''&&!s.field.busy);
            assert.deepEqual((await read())[0],[['click',t.out]],site+' one correct local submit');continue;
          default: throw Error('Unknown operation '+op);
        }
        await ui.until(s=>s.field.value===t.value);
        assert.deepEqual(await read(),[[],t.native],site+' native after '+op);
      }
      pending=pending.filter(t=>t.ops.length);
      assert.deepEqual(errors,[]);
    }
    for(const t of tabs)assert.deepEqual(await t.page.evaluate(()=>sent),[['click',t.out]],t.site+' no delayed duplicate');
    console.log('PASS',seed,steps.length,'operations',tabs.length,'independent simulated submissions');
  }catch(error){
    console.error('Seed',seed,'operations:',steps.join(' '));
    console.error('Last site',tabs[Number(steps.at(-1).split('=')[0])]?.site);
    throw error;
  }
};
