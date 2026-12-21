/* Trusted-input text replace for framework editors (Messenger / Snapchat, Lexical/Draft/React).
 * Replaces the focused composer's text via chrome.debugger (select-all + type), which those editors
 * honor because it is indistinguishable from real typing — unlike DOM execCommand/paste, which they
 * intercept and append. Used only as forceSetText's last-resort fallback. (The former LAN remote-
 * operate / screencast feature was removed; this file now does only the write fallback.) */
(() => {
  'use strict';
  const PROTOCOL = '1.3';
  const dbg = (target, cmd, params) => new Promise((resolve, reject) =>
    chrome.debugger.sendCommand(target, cmd, params || {}, r => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(r); }));
  const attach = target => new Promise((resolve, reject) =>
    chrome.debugger.attach(target, PROTOCOL, () => { const e = chrome.runtime.lastError; e ? reject(new Error(e.message)) : resolve(); }));
  const detach = target => new Promise(resolve => chrome.debugger.detach(target, () => { void chrome.runtime.lastError; resolve(); }));

  // The fingerprint/proxy module keeps its own chrome.debugger attachment on each tab; only one
  // debugger per tab is allowed, so reuse that attachment when it already owns the tab (sendCommand
  // works extension-wide) and never detach it; otherwise attach and detach ourselves.
  async function cdpReplace(tabId, text, token) {
    let attempted = false;
    const check = async (after = false) => {
      const rows = await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',args:[token,after],func:(token,after)=>globalThis.__btTrustedWriteCheck?.(token,after) === true});
      if (rows.length !== 1 || rows[0].result !== true) { const error=Error('write-context-changed');error.contextChanged=true;throw error; }
    };
    const target = { tabId };
    let own = true;
    try { await attach(target); }
    catch (e) { if (/already attached/i.test(e.message || '')) own = false; else throw e; }
    try {
      await check();
      // R49：Messenger / Instagram 上偶尔 Ctrl+A 没把整段选中（焦点刚切过、编辑器还没接管选区），接着“打字”就接在原文后面，
      // 结果译文贴了两遍、还弹“替换失败”。现在：Ctrl+A 带上浏览器自己的“全选”命令；打字前先确认真的全选中了，
      // 没选中就再选一次；还不行就按退格把原文删掉再打，绝不在没选中的情况下往里打字。
      const keyA = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 }; // Ctrl+A
      const selectAll = async () => {
        await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyDown', ...keyA, commands: ['selectAll'] });
        await check();
        await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...keyA });
        await check();
      };
      const selected = async () => {
        const rows = await chrome.scripting.executeScript({target:{tabId,frameIds:[0]},world:'ISOLATED',func:()=>{
          const el=document.activeElement; if(!el) return null;
          const val=String(('value' in el ? el.value : el.innerText) || '').replace(/\s+/g,'');
          if('value' in el) return { all: el.selectionStart===0 && el.selectionEnd===el.value.length, len: el.value.length };
          const sel=String(getSelection()?.toString() || '').replace(/\s+/g,'');
          return { all: !val || sel===val, len: Array.from(String(el.innerText||'').replace(/\n$/,'')).length };
        }});
        return rows?.[0]?.result || null;
      };
      await selectAll();
      let st = await selected();
      if (st && !st.all) { await new Promise(r => setTimeout(r, 60)); await selectAll(); st = await selected(); }
      if (st && !st.all) {
        // 最后一招：光标放到最后，按退格把原文一个字一个字删掉
        const end = { key: 'End', code: 'End', windowsVirtualKeyCode: 35, modifiers: 2 };
        await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyDown', ...end }); await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...end });
        const bs = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
        for (let i = 0; i < Math.min(st.len + 2, 2000); i++) { await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyDown', ...bs }); await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...bs }); }
        const left = await selected(); if (left && left.len > 0) throw Error('write-not-selected');
        await check('empty');
      } else await check();
      if (text) {
        attempted = true;
        await dbg(target, 'Input.insertText', { text });
      } else {
        const del = { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 };
        attempted = true;
        await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyDown', ...del });
        await dbg(target, 'Input.dispatchKeyEvent', { type: 'keyUp', ...del });
      }
      await check(true);
      return { ok: true };
    } catch (error) { return {ok:false,unconfirmed:attempted,contextChanged:!!error.contextChanged,error:attempted?'trusted-write-unconfirmed':'trusted-write-unavailable'};
    } finally { if (own) { try { await detach(target); } catch {} } }
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg || msg.channel !== '__bt_remote' || msg.op !== 'write') return;
    const tabId = sender.tab?.id;
    (async () => {
      try {
        const url=new URL(sender.url||'');
        const allowed=['web.whatsapp.com','www.messenger.com','www.facebook.com','www.instagram.com','instagram.com','voice.google.com','www.textnow.com','web.snapchat.com','www.snapchat.com','www.pof.com','pof.com'];
        if(sender.id!==chrome.runtime.id||sender.frameId!==0||!Number.isInteger(tabId)||url.protocol!=='https:'||!(allowed.includes(url.hostname)||(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*badoo\.com$/i.test(url.hostname) && (/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?messages\/[^/]+/i.test(url.pathname))))||typeof msg.token!=='string'||msg.token.length<8||msg.token.length>128||typeof msg.text!=='string'||msg.text.length>200000)throw Error('invalid caller');
        reply(await cdpReplace(tabId,msg.text,msg.token));
      } catch { reply({ok:false,error:'trusted-write-unavailable'}); }
    })();
    return true; // async reply
  });
})();
