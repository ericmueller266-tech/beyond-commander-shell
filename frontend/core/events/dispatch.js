    triggerSend(el, button, arm, transfer) {
      // Observe propagation after both window guards. dispatchEvent's return
      // value alone is ambiguous because site handlers also preventDefault().
      let sent, ticket, passed=false, submitted=false;
      let finishReminder;
      try {
        finishReminder=replyClock?.captureSend();
        if(finishReminder && btSite.editDialog?.(el))finishReminder=null;
      } catch {
        finishReminder=null;
        console.warn('[bt-reply-clock] 无法确定发送会话，保留提醒');
      }
      const receipt=e=>{
        if (e===sent) passed=button ? ticket.clickChecked : ticket.captured===null || btSite.approved?.(e);
        if (e.type==='submit' && e.target===button?.form && ticket.submitChecked) submitted=true;
      };
      // Enter-only sites require native focus during synchronous dispatch.
      // Keep the next message in the overlay during the host's async reads.
      const handoff=button ? null : transfer;
      const type=button?'click':'keydown';
      document.addEventListener(type,receipt,true);
      if(button?.form)document.addEventListener('submit',receipt,true);
      try {
        if(handoff){
          handoff.borrow();
          if(!composerAdapter.isEnterOnly(el))return false;
        }
        composerAdapter.triggerSend(el,button,e=>{
          arm(e);
          sent=e;
          ticket=machine.approved;
          // Only the actual dispatch can consume a draft. Switching chats
          // during an earlier host read must still preserve the unsent text.
          ticket.state.onDispatch?.(button);
        });
        const delivered=!!passed && (!ticket.submitted || submitted);
        // 只认通过两层检查的实际事件。等同一事件的放行已撤销，再刷新提醒界面。
        if(delivered && finishReminder)queueMicrotask(finishReminder);
        return delivered;
      } finally {
        handoff?.restore();
        document.removeEventListener(type,receipt,true);
        document.removeEventListener('submit',receipt,true);
      }
    },
