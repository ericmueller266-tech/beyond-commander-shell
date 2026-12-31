        // A hidden message field mirrors the editor, it is not a second composer.
        // Inspect successful controls by form ownership, including external buttons
        // and inputs. Constructing FormData here would invoke page listeners.
        function bodyField(name) {
          const parts=name.replace(/([a-z0-9])([A-Z])/g,'$1 $2').toLowerCase().split(/[^a-z0-9\p{Script=Han}]+/u).filter(Boolean);
          if (parts.some(p=>/^(?:csrf|xsrf|token|id|ids|uuid|nonce|key|hash|signature|timestamp|type|url|metadata)$/.test(p))) return false;
          return parts.some(p=>/^(?:message|msg|caption|body|text|content|description|messagebody|messagetext|messagecontent|正文|消息|訊息|配文|说明|說明)$/.test(p));
        }
        function checked(text) {
          if (control===undefined && mode!=='form') return text;
          const forms=new Set([el,control].filter(Boolean).map(n=>n.form || n.closest('form')));
          for (const form of forms) {
            if (!form) continue;
            for (const n of form.elements) {
              if (!n.matches('input[type=hidden]:not(:disabled)') || !bodyField(n.name || n.id)) continue;
              const value=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').get.call(n);
              if (value!==n.value || value && value.replace(/\r\n?/g,'\n')!==text.replace(/\r\n?/g,'\n')) invalid('mismatch');
            }
          }
          return text;
        }
