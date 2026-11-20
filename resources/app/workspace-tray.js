'use strict';

function createWorkspaceTray({ window, stopping, create, buildMenu, hideMembers, layout, quit, warn }) {
  let tray = null;
  let hidden = false;
  function restore() {
    const win = window();
    if (stopping() || !win || win.isDestroyed()) return false;
    hidden = false;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    layout();
    return true;
  }
  function dispose() {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  }
  function hide() {
    const win = window();
    if (stopping() || !win || win.isDestroyed()) return false;
    try {
      if (!tray || tray.isDestroyed()) {
        tray = create();
        tray.setToolTip('Beyond 出海指挥舱');
        tray.setContextMenu(buildMenu([
          { label: '打开指挥舱', click: restore },
          { type: 'separator' },
          { label: '退出指挥舱', click: () => { if (!stopping()) quit(); } },
        ]));
        tray.on('click', restore);
      }
      if (hidden) return true;
      hidden = true;
      hideMembers();
      win.hide();
      if (win.isVisible()) throw Error('workspace-still-visible');
      return true;
    } catch {
      hidden = false;
      if (!win.isVisible()) win.show();
      dispose();
      layout();
      warn();
      return false;
    }
  }
  return { hide, restore, dispose, hidden: () => hidden };
}
module.exports = { createWorkspaceTray };
