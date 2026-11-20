'use strict';
// A non-activating owned window can cover native child browsers as well as HTML.
// It is never topmost, never captures account data, and has no persistent storage.
function createThemeCurtain({ BrowserWindow, owner, file, sleep, native = () => null }) {
  let window = null, ready = null, active = false, generation = 0;
  const live = () => window && !window.isDestroyed();
  function sync() {
    if (!live() || !active) return;
    if (owner.isDestroyed() || !owner.isVisible() || owner.isMinimized()) return window.hide();
    window.setBounds(owner.getContentBounds(), false);
    if (!window.isVisible()) window.showInactive();
  }
  for (const event of ['move','resize','maximize','unmaximize','restore','show','hide','minimize']) owner.on(event, sync);
  const handle = () => Number(window.getNativeWindowHandle().readBigUInt64LE());
  function clearRegion() { const W = native(); if (W && live()) W.SetWindowRgn(handle(), 0, true); }
  async function bounded(promise,ms,code){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(code)),ms)})]);}finally{clearTimeout(timer);}}
  return {
    async begin(theme, options = {}) {
      const ticket = ++generation;
      const check = () => {
        if (options.signal?.aborted) throw options.signal.reason;
        if (ticket !== generation) throw Error('theme-curtain-cancelled');
      };
      check();
      if (!live()) {
        window = new BrowserWindow({ ...owner.getContentBounds(), parent: owner, show: false,
          frame: false, resizable: false, movable: false, focusable: false, skipTaskbar: true,
          hasShadow: false, backgroundColor: theme === 'dark' ? '#02050d' : '#e8eef7',
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
        window.setMenuBarVisibility(false);
        ready = window.loadFile(file);
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.webContents.on('will-navigate', event => event.preventDefault());
      }
      try{
        await bounded(ready,4000,'theme-curtain-timeout'); check();
        if (owner.isDestroyed() || !live()) throw Error('theme-owner-closed');
        window.setBackgroundColor(theme === 'dark' ? '#02050d' : '#e8eef7');
        await bounded(window.webContents.executeJavaScript(`document.documentElement.dataset.theme=${JSON.stringify(theme === 'dark' ? 'dark' : 'light')}`),1000,'theme-curtain-unresponsive');
      }catch(error){if(ticket===generation){if(live())window.destroy();window=null;ready=null;}throw error;}
      check(); active = true; sync();
      // Allow the compositor to show the cover before native browsers are parked.
      await sleep(40); check();
    },
    async sample(point, read, options = {}) {
      const ticket = generation;
      const check = () => { if (options.signal?.aborted) throw options.signal.reason; if (ticket !== generation) throw Error('theme-curtain-cancelled'); };
      check();
      const W = native();
      if (!W || !live() || !window.isVisible() || !point) return read();
      const rc = {}; W.GetWindowRect(handle(), rc);
      const x=Math.round(point.x-rc.left), y=Math.round(point.y-rc.top);
      if (x < 0 || y < 0 || x >= rc.right-rc.left || y >= rc.bottom-rc.top) return read();
      // Only the one screen pixel needed for the real browser caption is exposed.
      const full=W.CreateRectRgn(0,0,rc.right-rc.left,rc.bottom-rc.top), cut=W.CreateRectRgn(x,y,x+1,y+1);
      W.CombineRgn(full,full,cut,4); W.DeleteObject(cut);
      if (!W.SetWindowRgn(handle(),full,true)) W.DeleteObject(full);
      try { await sleep(40); check(); return read(); }
      finally { if(ticket===generation)clearRegion(); }
    },
    end() { generation++; active=false; try{clearRegion();}finally{if(live())window.hide();} },
    destroy() { generation++; active=false; if(live())window.destroy(); window=null; ready=null; },
  };
}
module.exports = { createThemeCurtain };
