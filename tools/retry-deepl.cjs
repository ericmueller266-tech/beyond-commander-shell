'use strict';
// One bounded retry for explicit temporary gateway failures. Never replay
// an ambiguous transport timeout, a quota rejection, or a reply generation.
module.exports = function retryDeepL(task, response, restart) {
    if (task.done || task.gatewayRetried || task.options?.provider !== 'deepl' ||
        task.customPrompt === 'reply' || ![502,503,504].includes(response.status)) return false;
    const headers = response.responseHeaders || response.headers;
    const after = typeof headers === 'string'
        ? /^retry-after:[ \t]*([^\r\n]*)/im.exec(headers)?.[1]
        : headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'];
    let delay = 700;
    if (after != null) {
        const value = String(after).trim();
        delay = /^\d+$/.test(value) ? Number(value)*1000 : Date.parse(value)-Date.now();
        if (!Number.isFinite(delay) || delay > 2000) return false;
    }
    task.gatewayRetried = true;
    clearTimeout(task.timer);
    task.transport = null;
    task.timer = setTimeout(() => { if (!task.done) restart(task); }, Math.max(400, delay));
    return true;
};
