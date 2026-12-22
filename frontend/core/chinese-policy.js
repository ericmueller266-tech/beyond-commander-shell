// #include core/plain-draft.js
// Detect protected characters before considering a verified language or manual approval.
    const FORBIDDEN_CJK = /[\p{Script=Han}\u2E80-\u2FDF\u3001-\u3003\u3005-\u3011\u3014-\u301F\u3030\u303D\u3100-\u312F\u31A0-\u31BF\u31C0-\u31EF\uFE10-\uFE1F\uFE30-\uFE6F\uFF01-\uFF60]/u;
    function chineseProblem(text) {
        const hits = [];
        for (const ch of String(text ?? '').normalize('NFC')) {
            if (FORBIDDEN_CJK.test(ch) && !hits.includes(ch)) { hits.push(ch); if (hits.length >= 6) break; }
        }
        return hits.length ? { chars: hits.join(''), message: `内容含中文或中文标点（${hits.join('')}），已拦截，未发送。请修改后重新核对。` } : null;
    }
    function leaksChinese(text) { return chineseProblem(text) !== null; }
