// Install in MAIN at document start. Delegate password, OTP and other
// credential types unchanged, including their native receiver and promise.
function restrictChatCredentials(patterns) {
    if (location.protocol !== 'https:' || !patterns.some(pattern => {
        const url = new URL(pattern);
        return (url.hostname === location.hostname ||
            url.hostname.startsWith('*.') && location.hostname.endsWith(url.hostname.slice(1))) &&
            location.pathname.startsWith(url.pathname.slice(0,-1));
    })) return;
    const credentials = navigator.credentials;
    if (!credentials) return;
    for (const method of ['get','create']) {
        const native = credentials[method];
        if (typeof native !== 'function') continue;
        Object.defineProperty(credentials,method,{configurable:true,writable:true,value:function(options){
            if (options?.publicKey != null)
                return Promise.reject(new DOMException('Passkey unavailable','NotAllowedError'));
            return Reflect.apply(native,this,arguments);
        }});
    }
}
