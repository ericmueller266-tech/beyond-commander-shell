'use strict';
const path = require('node:path');

module.exports = function prepareTimeline(app,edit) {
  edit(path.join(app,'src/page-api.js'),[
    // 桌面导出必须确认历史起点，不能把虚拟列表暂时丢失的边界当成已读完。
    ['var metrics = mbc && mbc.metrics ? mbc.metrics : null;',`var metrics = mbc && mbc.metrics ? mbc.metrics : null;
      if(opts.desktopExport && (!ids.length || !metrics?.oldest?.id || ids.some(mid=>!lookup[mid])))
        return {error:'load-failed'};`],
    // A bottom-pinned Signal timeline may discard the older page before
    // loadOlderMessages resolves. Recenter only on a verified overlapping row.
    ['if (oldestId && !(opts.limit > 0 && have0 >= opts.limit)) await conv.loadOlderMessages(oldestId);',`if (oldestId && (opts.desktopExport || !(opts.limit > 0 && have0 >= opts.limit))) {
            await conv.loadOlderMessages(oldestId);
            if(opts.desktopExport){
              const state=()=>window.reduxStore.getState().conversations;
              const loaded=()=>state().messagesByConversation[id];
              const current=loaded();
              if(current?.messageIds?.length && (current.messageIds[0]===oldestId || !current.messageIds.includes(oldestId)) &&
                 current.metrics?.oldest?.id!==oldestId &&
                 typeof conv.loadAndScroll==='function' && st0.messageIds[0]===oldestId &&
                 (!state().selectedConversationId || state().selectedConversationId===id)){
                await conv.loadAndScroll(oldestId,{shouldHighlight:false});
                if(!loaded()?.messageIds?.includes(oldestId) || state().messagesLookup[oldestId]?.conversationId!==id)return {error:'load-failed'};
              }
            }
          }`],
    ['if (opts.peek) {\n          // Cached state only:',`if (opts.desktopExport && !opts.older) {
          const loaded=window.reduxStore.getState().conversations.messagesByConversation[id];
          const newest=loaded?.metrics?.newest?.id;
          if(opts.restore && newest && typeof conv.loadAndScroll==='function'){
            const active=window.reduxStore.getState().conversations.selectedConversationId;
            if(active && active!==id)return {error:'recipient-mismatch'};
            await conv.loadAndScroll(newest,{shouldHighlight:false});
          }else if(!newest || loaded.messageIds?.at(-1)!==newest)await conv.loadNewestMessages(undefined,undefined);
          const current=window.reduxStore.getState().conversations.messagesByConversation[id];
          if(!current?.metrics?.newest?.id || current.messageIds?.at(-1)!==current.metrics.newest.id)return {error:'load-failed'};
        } else if (opts.peek) {
          // Cached state only:`],
    ['var first = opts.peek ?', 'var first = opts.fullWindow || opts.peek && opts.loadedOnly ? 0 : opts.peek ?']
  ]);
  edit(path.join(app, 'src/server.js'), [
    ['const data = await bridge.getMessages(decodeURIComponent(m[1]), { peek: true });',`if(url.searchParams.has('desktop')){
        const id=decodeURIComponent(m[1]);
        if(req[LAN_AUTH]||req.headers['x-commander-profile']!==String(CDP_PORT)||!/^[a-f0-9-]{36}$/i.test(id))
          return sendJson(res,403,{error:'account mismatch'});
        const mode=url.searchParams.get('desktop');
        const limit=Math.max(0,Math.min(20000,Number.parseInt(url.searchParams.get('limit'),10)||0));
        const older=limit?{older:true,limit,fullWindow:true}:{older:true};
        const data=await bridge.getMessages(id,mode==='older'?{...older,desktopExport:true}:mode==='restore'?{desktopExport:true,restore:true}:mode==='newest'?{desktopExport:true}:{peek:true,loadedOnly:mode==='history'});
        if(data?.error==='load-failed')return sendJson(res,503,{error:'history unavailable'});
        if(data?.error==='message-format-failed')return sendJson(res,422,{error:'history format'});
        if(data?.error||data?.conversation?.id!==id||!Array.isArray(data.messages)||data.messages.some(x=>x.conversationId!==id))
          return sendJson(res,409,{error:'conversation changed'});
        res.setHeader('Cache-Control','no-store');
        res.setHeader('X-Commander-Profile',String(CDP_PORT));
        const removedIds=[],now=Date.now();
        const messages=data.messages.filter(x=>{
          if(!x.isViewOnce&&!x.deletedForEveryone&&!x.isErased&&(!x.expiresAt||x.expiresAt>now))return true;
          if((mode==='older'||mode==='newest'||mode==='restore'||mode==='history')&&typeof x.id==='string'&&x.id)removedIds.push(x.id);
          return false;
        })
          .map(({id,text,direction,timestamp,authorTitle,expiresAt,attachments})=>({id,text,direction,timestamp,authorTitle,expiresAt,attachment:!!attachments?.length}));
        return sendJson(res,200,{id,messages,older:!!data.hasOlder,oldest:data.oldestLoaded,...(removedIds.length?{removedIds}:{})});
      }
      const data = await bridge.getMessages(decodeURIComponent(m[1]), { peek: true });`],
    ["import {ContactStore} from './contact-store.js';", "import {ContactStore} from './contact-store.js';\nimport {stableContactKey as desktopStableKey} from '../public/contact-identity.js';"],
    ["      const stableKey = (url.searchParams.get('key') || '').trim();", `      let stableKey = (url.searchParams.get('key') || '').trim();
      // Resolve the official conversation UUID in this account only. No names or message text cross the bridge.
      if(url.searchParams.has('desktop')){
        if(req[LAN_AUTH] || req.headers['x-commander-profile']!==String(CDP_PORT) ||
           !/^[a-f0-9-]{36}$/i.test(conversationId))return sendJson(res,403,{error:'account mismatch'});
        const now=Date.now();
        const cache=desktopStableKey.cache;
        if(!cache||cache.id!==conversationId||cache.until<now){
          const matches=(await bridge.listConversations({includeArchived:true})).filter(c=>c.id===conversationId);
          if(matches.length!==1)return sendJson(res,404,{error:'conversation unavailable'});
          desktopStableKey.cache={id:conversationId,key:desktopStableKey(matches[0]),until:now+30000};
        }
        if(desktopStableKey.cache.id!==conversationId)return sendJson(res,409,{error:'conversation changed'});
        stableKey=desktopStableKey.cache.key;
        res.setHeader('X-Commander-Profile',String(CDP_PORT));
        const account=contactStore.identity();
        const binding=encodeURIComponent(stableKey||conversationId);
        if(req.method==='POST'&&(req.headers['x-commander-account']!==account||req.headers['x-commander-binding']!==binding))
          return sendJson(res,409,{error:'identity changed'});
        res.setHeader('X-Commander-Account',account);
        res.setHeader('X-Commander-Binding',binding);
      }`],
    ["    if (pathname === '/api/weather' && req.method === 'GET') {",
     "    if (pathname === '/api/local-info' && req.method === 'GET') {try {return sendJson(res,200,await (await import('./local-info.js')).localInfo(url.searchParams.get('city')));}catch(e){return sendJson(res,400,{error:e.message});}}\n    if (pathname === '/api/weather' && req.method === 'GET') {"],
  ]);
};
