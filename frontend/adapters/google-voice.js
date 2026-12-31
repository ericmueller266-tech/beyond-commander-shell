function googleVoice() {
  // The MMS button and thumbnail strip are siblings of the input row.
  // Exclude the gallery launcher, avatars and images from the message list.
  function entry(n) {
    if (!n || n.closest('dialog,[role=dialog],gv-message-list')) return null;
    return n.closest('.message-entry-container,gv-message-compose') || n.closest('gv-message-entry');
  }
  const preview='gv-attachment-preview,gv-message-attachment,[class*=attachment-preview i],[class*=media-preview i],[class*=thumbnail i]';
  function thumbnails(area) {
    if (!area) return [];
    const tiles=new Set();
    const images=[...area.querySelectorAll('img,'+preview+',[style*="background-image"]')].filter(n=>{
      if(n.closest('gv-message-list,gv-avatar,gv-message-actions,[data-tr-owned],[data-emoji],.emoji,[hidden]'))return false;
      const wrapped=n.closest(preview);
      if(!wrapped && n.closest('button,[role=button]'))return false;
      if(!n.getClientRects().length || getComputedStyle(n).visibility!=='visible')return false;
      if(n.matches('img'))return !!(wrapped || n.currentSrc || n.getAttribute('src'));
      if(n.matches('gv-attachment-preview,gv-message-attachment'))tiles.add(n);
      return !!wrapped && getComputedStyle(n).backgroundImage.startsWith('url(');
    });
    // Only a visible preview accounts for a tile. A hidden img behind a spinner
    // must not make a new upload disappear from the approved attachment list.
    for(const tile of tiles)if(images.some(image=>tile.contains(image)))tiles.delete(tile);
    return tiles.size ? images.concat([...tiles]) : images;
  }
  const loaded=n=>n.matches('img') ? n.complete && n.naturalWidth>0 :
    getComputedStyle(n).backgroundImage.startsWith('url(');
  function mediaArea(n) {
    const area=entry(n);
    return thumbnails(area).length ? area : null;
  }
  return {
    enterOnly: false,
    emojiPicker: 'gv-emoji-picker',
    extra: true,
    secondary: chatDialogs('gv-message-entry,gv-message-compose,gv-message-list,main[data-conversation-id]',
      'textarea,gv-message-entry [contenteditable=true]'),
    active: () => location.pathname.includes('/messages'),
    mediaArea,
    isCaptionSend: b => /^(?:send\s*)?(?:MMS|彩信)$/i.test((b.innerText || '').trim()) && !!mediaArea(b),
// #messages
// #include adapters/google-voice/attachments.js
    messages() {
      const gvBubbleSelector =
        'gv-message-list :is(gv-message-item,gv-text-message-item) .message-row :is(.subject-content-container.bubble,.bubble-container > .bubble)';
// #include adapters/google-voice/message-body.js
      return {
        draftAddress(hasThread) {
          const path=location.pathname;
          if (hasThread) return [path,new URLSearchParams(location.search).getAll('itemId')];
          if (/^\/(?:u\/\d+\/)?messages\/t\/[^/]+\/?$/.test(path)) return path;
          const ids=new URLSearchParams(location.search).getAll('itemId');
          // Include the active Google account, even for an identical phone number.
          return /^\/(?:u\/\d+\/)?messages\/?$/.test(path) && ids.length===1 && ids[0] ?
            JSON.stringify([path,ids[0]]) : null;
        },
        voiceBody,
        primaryComposer: (el) => el.closest('gv-message-entry'),
        layout() {
          if (!document.getElementById('bt-gv-room')) {
            const style = document.createElement('style');
            style.id = 'bt-gv-room';
            style.textContent =
              '.content-container:has(> gv-threads-view gv-message-entry) > gv-call-sidebar:has(> .root:only-child > gv-in-call:only-child > gv-make-call-panel:only-child):not(:focus-within){display:none!important}';
            (document.head || document.documentElement).appendChild(style);
// #include adapters/google-voice/threads-width.js
// #include adapters/google-voice/escape.js
          }
        },
// #include adapters/google-voice/observers.js
// #include adapters/google-voice/message-rows.js
      };
    },
// #endmessages
  };
}
