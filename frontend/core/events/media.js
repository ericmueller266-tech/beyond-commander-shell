  // Native and overlay Enter both require the very same loaded images and
  // an empty editor. Only the final synchronous dispatch borrows focus.
  function sendImages(el, stillEmpty, handoff) {
    const images = btSite.stagedImages?.(el);
    if (!images && btSite.stagedReady?.(el)===false) return notify('图片尚未加载完成，请核对附件后重试');
    if (!images) return;
    const button=btSite.enterOnly ? null : composerAdapter.buttonFor(el);
    const targetReady=()=>{
      if (!button) return composerAdapter.isEnterOnly(el,handoff?.active());
      const action=composerAdapter.nativeAction(button);
      return action?.editor===el && !action.voice && !action.text && composerAdapter.buttonFor(el)===button;
    };
    if (!targetReady()) return;
    const rev = configRev, safe = watchComposer(el);
    const sources = images.map(node => node.currentSrc);
    void machine.releaseMedia(el, button, () => {
      const current = btSite.stagedImages(el);
      return current?.length === images.length &&
        images.every((node, i) => node === current[i] && node.currentSrc === sources[i]) &&
        targetReady() && !editorWrites.busy && !draftTask.busy && !machine.ime && !composing &&
        !document.hidden && strictGuardReady() && !offline() && configRev === rev &&
        (stillEmpty ? stillEmpty() && safe() : safe.body());
    }, '', handoff);
  }
