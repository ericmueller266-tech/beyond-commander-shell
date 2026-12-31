    stagedImages(el) {
      const images=thumbnails(entry(el));
      return images.length && images.every(loaded) ? images : null;
    },
    stagedReady: el=>thumbnails(entry(el)).every(loaded),
    watchStaged(el) {
      // The strip is outside the text row. Its absence is also part of the
      // approved draft, including a plain send waiting for the host.
      const area=entry(el);
      if (!area) return null;
      const key=n=>JSON.stringify([n.closest('[data-attachment-id]')?.dataset.attachmentId,
        n.matches('img') ? [n.src,n.srcset,n.currentSrc] : getComputedStyle(n).backgroundImage]);
      const url=location.href,images=thumbnails(area),sources=images.map(key);
      return ()=>{
        const now=thumbnails(area);
        return url===location.href && entry(el)===area && now.length===images.length &&
          now.every((n,i)=>n===images[i] && loaded(n) && key(n)===sources[i]);
      };
    },
    safeArea(el) {
      const staged=mediaArea(el);
      if (staged) return {footer:staged,staged:true};
      const footer=el.closest('gv-message-entry,gv-message-compose,footer,[data-testid*=compose i]') || (el.matches('textarea[placeholder*=message i]') &&
        el.parentElement);
      return footer && {footer};
    },
