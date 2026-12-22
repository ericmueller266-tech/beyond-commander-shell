    function applyAppearanceAll() { for (const r of records.values()) styleText(r.text); }

    function openAppearance() {
        if (appearance?.isConnected) { appearance.remove(); appearance = null; return; }
        appearance = make('div', null, ui);
        appearance.id = 'ct-appearance'; appearance.className = 'ct-panel';
// #target web desktop
        btDesign.panel(appearance,()=>{appearance.remove();appearance=null});
// #endtarget
// #target compat
        make('b', '文字外观（对照译文）', appearance);
        selectField('译文字体', appearance, [['system', '系统默认'], ['yahei', '微软雅黑'], ['song', '宋体']], cfg.fontFamily || 'system', v => { cfg.fontFamily = v; save(); applyAppearanceAll(); });
        selectField('字号', appearance, [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28].map(v => [String(v), String(v)]), String(cfg.fontSize || 13), v => { cfg.fontSize = Number(v); save(); applyAppearanceAll(); });
        const colorLabel = make('label', '译文颜色', appearance), color = make('input', null, colorLabel);
        color.type = 'color';
        color.value = /^#[0-9a-f]{6}$/i.test(cfg.fontColor || '') ? cfg.fontColor : '#a6b1c1';
        color.addEventListener('input', () => { cfg.fontColor = color.value; applyAppearanceAll(); });
        color.addEventListener('change', () => save());
        const row = make('div', null, appearance);
        row.style.cssText = 'margin-top:14px;display:flex;gap:8px;justify-content:flex-end;';
        button('跟随主题', row, () => { cfg.fontColor = ''; save(); applyAppearanceAll(); });
        button('完成', row, () => { appearance.remove(); appearance = null; }).className = 'bt-primary';
// #endtarget
    }
// #target web desktop

    function decorateBubble(el,row,actions,incoming){
      let bubble=el.closest('.module-message__container,gv-message-item .subject-content-container.bubble');
      if (messageRules.paint) ({bubble,incoming}=messageRules.paint(el,row,incoming));
      if (!bubble && !messageRules.paint) {
        for(let n=el,level=0;n&&level<6&&n!==document.body;n=n.parentElement,level++){
          if(n.matches('[role=main],[role=log],main,section')||n.querySelectorAll('.ct-row').length>1)break;
          if(paintedBubble(n)&&n.contains(row)){bubble=n;break}
        }
      }
      btDesign.decorate(row,actions,incoming,bubble||row);
    }
// #endtarget
// #target compat

// #endtarget
