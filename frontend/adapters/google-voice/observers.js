        observe() {
          const recheck = () => {
            if (!document.hidden && cfg.bubble !== 'off' && composerAdapter.active()) scheduleScan();
          };
          document.addEventListener('visibilitychange', recheck);
          window.addEventListener('pageshow', recheck);
          let lastRoute = '';
          setInterval(() => {
            if (document.hidden || cfg.bubble === 'off' || !composerAdapter.active()) return;
            if (lastRoute !== location.href) {
              lastRoute = location.href;
              recheck();
              return;
            }
            const list = document.querySelector('gv-message-list');
            if (!list) return;
            for (const b of list.querySelectorAll('.subject-content-container.bubble')) {
              if (records.get(b)?.row.isConnected) continue;
              const r = b.getBoundingClientRect();
              if (r.top < innerHeight && r.bottom > 0 && gvText(b)) {
                recheck();
                break;
              }
            }
          }, 3000);
        },
