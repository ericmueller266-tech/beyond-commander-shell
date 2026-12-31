    function getProfile(which) {
        const prov = cfg[which];
        const label = CH_NAME[which] || which;
        if (prov === 'off') throw Error(`${label}通道已关闭，请先在顶栏选择翻译通道`);
        if (prov === 'google' || prov === 'edge' || prov === 'local' || prov === 'hymt') return null;
        const p = cfg.profiles[prov] || {};
        if(isCustomProvider(prov))return{...normalizeCustomProfile(prov,p),custom:true};
        const model = getModel(prov);
        if (!p.key) throw Error(`${label}通道请补全密钥`);
        let url = URLS[prov] || '';
        if (prov === 'deepl') url = /:fx$/i.test(p.key) ? URLS.deepl : DEEPL_PRO_URL;
        if (prov === 'gemini') url = `${URLS.gemini}/${encodeURIComponent(model)}:generateContent`;
        const apiFormat = normalizeAPIFormat(prov, p.apiFormat);
        if (prov === 'openai' && apiFormat === 'responses') url = 'https://api.openai.com/v1/responses';
        if (!url) throw Error(`${label}通道缺少接口地址`);
        if (prov !== 'deepl' && !model) throw Error(`${label}通道请补全模型`);
        return { key: p.key, url, model, provider: prov, apiFormat };
    }
