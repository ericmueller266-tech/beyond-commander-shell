const fs = require('node:fs');
const path = require('node:path');

// Windows 10 圆角窗口：系统左右下那圈看不见的拖拽边被裁掉了，改由界面四周的细条拖大小（和顶边 #windowTopResize 一样，
// 交给主程序的 __resizeTop）。只在主程序报告 edgeResize（Windows 10、圆角开着、没最大化）时显示
module.exports = function prepareWindowEdges(ui) {
  const read = f => fs.readFileSync(path.join(ui, f), 'utf8').replace(/\r\n/g, '\n');
  const write = (f, s) => fs.writeFileSync(path.join(ui, f), s);
  let html = read('index.html');
  const top = '<div id="windowTopResize" aria-hidden="true"><i data-edge="top-left"></i><i data-edge="top-right"></i></div>';
  if (!html.includes('windowEdgeResize')) {
    if (!html.includes(top)) throw Error('index.html changed shape; update tools/prepare-window-edges.cjs');
    html = html.replace(top, top + '\n<div id="windowEdgeResize" aria-hidden="true"><i data-edge="left"></i><i data-edge="right"></i><i data-edge="bottom"></i><i data-edge="bottom-left"></i><i data-edge="bottom-right"></i></div>');
    write('index.html', html);
  }
  let css = read('app.css');
  if (!css.includes('#windowEdgeResize')) {
    css += `
/* Windows 10 圆角窗口：四周拖大小的细条（左、右、下和两个下角） */
#windowEdgeResize { display: none; }
body.win-edges #windowEdgeResize { display: block; }
#windowEdgeResize i { position: fixed; z-index: 2147483647; touch-action: none; user-select: none; -webkit-app-region: no-drag; }
#windowEdgeResize [data-edge="left"] { left: 0; top: 8px; bottom: 10px; width: 6px; cursor: ew-resize; }
#windowEdgeResize [data-edge="right"] { right: 0; top: 8px; bottom: 10px; width: 6px; cursor: ew-resize; }
#windowEdgeResize [data-edge="bottom"] { left: 10px; right: 10px; bottom: 0; height: 6px; cursor: ns-resize; }
#windowEdgeResize [data-edge="bottom-left"] { left: 0; bottom: 0; width: 12px; height: 12px; cursor: nesw-resize; }
#windowEdgeResize [data-edge="bottom-right"] { right: 0; bottom: 0; width: 12px; height: 12px; cursor: nwse-resize; }
body.win-max #windowEdgeResize { display: none; }
`;
    write('app.css', css);
  }
  let js = read('app.js');
  const at = "api.on('state', st => { document.body.classList.toggle('no-round', st?.roundWindow === false);";
  if (!js.includes("'win-edges'")) {
    if (js.split(at).length !== 2) throw Error('app.js changed shape; update tools/prepare-window-edges.cjs');
    js = js.replace(at, at + " document.body.classList.toggle('win-edges', st?.edgeResize === true);");
    write('app.js', js);
  }
};
