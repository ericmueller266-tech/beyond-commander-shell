        pulse(key, on, source='clock') {
          if (!key.startsWith('wa:')) return { ok: false };
          return new Promise((resolve) => {
            const token = crypto.randomUUID();
            function done(ok) {
              clearTimeout(timer);
              document.removeEventListener('bt-wa-typing-result', receive);
              resolve({ ok });
            }
            function receive(e) {
              try {
                const data = JSON.parse(e.detail);
                if (data.token === token) done(data.ok === true);
              } catch {}
            }
            const timer = setTimeout(() => done(false), 3000);
            document.addEventListener('bt-wa-typing-result', receive);
            document.dispatchEvent(
              new CustomEvent('bt-wa-typing-set', {
                detail: JSON.stringify({ id: key.slice(3), token, on, source }),
              }),
            );
          });
        },
        openReminder(key, name, current) {
          if (key.startsWith('wa:')) {
            const id = key.slice(3);
            if (
              !document.dispatchEvent(
                new CustomEvent('bt-wa-reminder-open', { detail: id, cancelable: true }),
              )
            ) {
              setTimeout(() => {
                if (current() !== key) notify('未切换到目标会话，请手动选择 ' + name);
              }, 2000);
              return true;
            }
          }
        },
        clickReminder(nodes) {
          const row = nodes[0].closest('[role="row"],[role="listitem"]') || nodes[0];
          row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          row.click();
          return true;
        },
