      // WhatsApp 侧边栏拖动
      let resizeHandle = null;
      let sidebarContainer = null;
      let borderStyle, sidebarSize;

      function findSidebarContainer() {
        const side = document.querySelector('#side');
        if (!side) return null;
        const two = document.querySelector('.two');
        if (two) {
          for (const child of two.children) {
            if (child.contains(side) && child !== side) return child;
          }
        }
        return side.parentElement;
      }

      function applyWidth(w) {
        if (!sidebarContainer) return;
        sidebarContainer.style.setProperty('width', w + 'px', 'important');
        sidebarContainer.style.setProperty('min-width', w + 'px', 'important');
        sidebarContainer.style.setProperty('max-width', w + 'px', 'important');
        sidebarContainer.style.setProperty('flex', '0 0 ' + w + 'px', 'important');
        positionHandle();
      }

      function setupSidebarResize() {
        const next = findSidebarContainer();
        if (next === sidebarContainer && resizeHandle?.isConnected && borderStyle?.isConnected) return;
        sidebarSize?.disconnect();
        sidebarContainer = next;
        if (!next) {
          resizeHandle?.remove();
          return;
        }
        // The site may remount either the contact column or its sibling handle.
        // Keep a single set of document listeners across both replacements.
        if (!resizeHandle) createSidebarHandle();
        if (!borderStyle.isConnected) document.head.append(borderStyle);
        if (!resizeHandle.isConnected) document.body.append(resizeHandle);
        sidebarSize.observe(next);
        if (cfg.sidebarWidth >= 180) applyWidth(cfg.sidebarWidth);
        else positionHandle();
      }
      function positionHandle() {
        if (sidebarContainer?.isConnected) {
          resizeHandle.style.left = sidebarContainer.getBoundingClientRect().right - 4 + 'px';
        }
      }
      function createSidebarHandle() {
        sidebarSize = new ResizeObserver(positionHandle);
        borderStyle = document.createElement('style');
        borderStyle.id = 'ct-border-style';
        borderStyle.textContent = `
            /* 只收起空占位。个人资料、联系人表单和附件面板也会复用这些抽屉。 */
            [data-testid="drawer-left"]:empty,
            [data-testid="drawer-middle"]:empty {
                border: none !important;
                border-inline-start: none !important;
                border-left: none !important;
                width: 0 !important;
                min-width: 0 !important;
                padding: 0 !important;
                margin: 0 !important;
            }
            /* 空白文本会阻止 :empty 匹配。没有子控件的占位层只去掉分界线，
               不收窄文本，也不改变联系人、资料或附件面板的布局。 */
            [data-testid="drawer-middle"]:not(:has(> *)),
            [data-testid="drawer-left"]:not(:has(> *)) {
                border-inline-start: none !important;
                border-left: none !important;
            }
            /* 关闭后的两列抽屉可能各留一个空挂载点。只隐藏旧列边界，
               保留几何尺寸，抽屉重新挂载内容时自动恢复原来的边框。 */
            :is([data-testid="drawer-left"],[data-testid="drawer-middle"]):has(> div:only-child > span:only-child:empty) {
                border-inline-color: transparent !important;
            }
        `;
        resizeHandle = make('div');
        resizeHandle.id = 'ct-resize-handle';
        resizeHandle.dataset.trOwned = '1';
        resizeHandle.style.cssText =
          'position:fixed;top:0;width:10px;height:100vh;cursor:col-resize;z-index:99999;background:transparent;';
        let dragging = false;
        resizeHandle.addEventListener('pointerdown', (e) => {
          if (dragging || e.button !== 0 || !sidebarContainer?.isConnected) return;
          const sx = e.clientX, sw = sidebarContainer.getBoundingClientRect().width;
          const { pointerId } = e;
          resizeHandle.setPointerCapture(pointerId);
          e.preventDefault();
          e.stopPropagation();
          dragging = true;
          const { style } = document.body;
          const { cursor, userSelect } = style;
          style.cursor = 'col-resize';
          style.userSelect = 'none';
          // 拖动途中手柄可被卸载，浏览器会把 lostpointercapture 发给文档。
          // 只在拖动期间监听，退出时避免覆盖网站新写的样式。
          const events = new AbortController();
          const options = { capture: true, signal: events.signal };
          const end = event => {
            if (event.type !== 'blur' && event.pointerId !== pointerId) return;
            events.abort();
            dragging = false;
            if (resizeHandle.hasPointerCapture(pointerId)) resizeHandle.releasePointerCapture(pointerId);
            if (style.cursor === 'col-resize') style.cursor = cursor;
            if (style.userSelect === 'none') style.userSelect = userSelect;
            save();
          };
          for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
            document.addEventListener(type, end, options);
          window.addEventListener('blur', end, { signal: events.signal });
          document.addEventListener('pointermove', event => {
            if (event.pointerId !== pointerId || !resizeHandle.hasPointerCapture(pointerId)) return;
            const width = Math.max(180, Math.min(sw + event.clientX - sx, innerWidth * 0.55));
            applyWidth(width);
            cfg.sidebarWidth = Math.round(width);
          }, options);
        });
        window.addEventListener('resize', positionHandle);
      }
