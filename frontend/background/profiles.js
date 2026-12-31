  const PROFILE_KEY = 'bt:chrome:profile-id';
  // 注入页各有独立的后台，标识由共享宿主分配。兼容扩展的所有标签共用一个 worker。
  let pending;
  async function loadProfile() {
    const host = globalThis.__btRuntime?.host;
    let id;
    if (host) id = await host('workspaceProfile', {});
    else {
      id = (await chrome.storage.local.get(PROFILE_KEY))[PROFILE_KEY];
      if (id == null || id === '') {
        id = crypto.randomUUID();
        await chrome.storage.local.set({ [PROFILE_KEY]: id });
      }
    }
    if (typeof id !== 'string' || !id) throw Error('无法确认分身标识，请重试');
    return { id, isOmitted: false };
  }
  if (!chrome.waveboxProfilesPrivate) chrome.waveboxProfilesPrivate = {
    getCurrentProfile() {
      return pending ??= loadProfile().finally(() => { pending = null; });
    }
  };
  if (!chrome.waveboxPrivate) chrome.waveboxPrivate = {
    async openFolderInPlatformExplorer() { throw new Error('此浏览器不能直接打开文件夹，请在资源管理器里手动打开该路径'); }
  };
})();
importScripts('drawer-service.js');
chrome.runtime.onMessage.addListener(handleDrawerRequest);
chrome.tabs.onRemoved.addListener(id=>{void chrome.storage.session.remove('drawer:'+id);});
