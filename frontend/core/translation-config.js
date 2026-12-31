    const KEY = 'chat-tr-all-v3:' + location.origin;
    const BUBBLE_CACHE_KEY = 'chat-tr-bubble-cache:' + location.origin;

    const LANGS = BT_WB_LANGUAGES;
    if(btSite.requiresInline)LANGS.find(([id])=>id==='zh-CN')[1]='中文';
    const DEEPL_LANG = {
        en: 'EN-US', pt: 'PT-BR', 'zh-CN': 'ZH', ja: 'JA', ko: 'KO',
        es: 'ES', fr: 'FR', de: 'DE', ru: 'RU',
        it: 'IT', nl: 'NL', pl: 'PL', tr: 'TR', ar: 'AR', id: 'ID'
    };
    const CH_NAME = { draft: '输入框翻译', bubble: '气泡翻译', reverse: '回翻' };

    const PROVIDERS = [
        ['edge', '微软翻译（免费，无需密钥）'],
        ['google', '谷歌（免费，无需密钥）'],
        ['hymt', '腾讯混元（免费，需下载到本地）'],
        ['openai', 'OpenAI'],
        ['anthropic', 'Claude (Anthropic)'],
        ['gemini', 'Gemini'],
        ['deepl', 'DeepL'],
        ['groq', 'Groq'],
        ['openrouter', 'OpenRouter'],
        ['deepseek', 'DeepSeek'],
        ['together', 'Together AI'],
        ['fireworks', 'Fireworks AI'],
        ['mistral', 'Mistral'],
        ['cohere', 'Cohere'],
        ['venice', 'Venice AI（威尼斯）']
    ];

    const DEEPL_PRO_URL = 'https://api.deepl.com/v2/translate';
    const URLS = {
        openai: 'https://api.openai.com/v1/chat/completions',
        anthropic: 'https://api.anthropic.com/v1/messages',
        openrouter: 'https://openrouter.ai/api/v1/chat/completions',
        deepseek: 'https://api.deepseek.com/chat/completions',
        groq: 'https://api.groq.com/openai/v1/chat/completions',
        deepl: 'https://api-free.deepl.com/v2/translate',
        gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
        together: 'https://api.together.xyz/v1/chat/completions',
        fireworks: 'https://api.fireworks.ai/inference/v1/chat/completions',
        mistral: 'https://api.mistral.ai/v1/chat/completions',
        cohere: 'https://api.cohere.com/v2/chat',
        venice: VENICE_CHAT_URL
    };

    const MODELS = {
        venice: '',
        openai: 'gpt-4.1-mini',
        anthropic: 'claude-sonnet-4-5',
        gemini: 'gemini-3.1-flash-lite',
        groq: 'openai/gpt-oss-20b',
        openrouter: 'openai/gpt-4.1-mini',
        deepseek: 'deepseek-flash',
        together: 'openai/gpt-oss-120b',
        fireworks: 'accounts/fireworks/models/deepseek-v4p1-flash-1017',
        mistral: 'mistral-small-2603',
        cohere: 'command-a-03-2025',
        deepl: ''
    };
    const FONTS = { system: 'system-ui, sans-serif', yahei: '"Microsoft YaHei", sans-serif', song: 'SimSun, serif' };
    const LANES = ['draft', 'bubble', 'reverse'];

    // ===== 已保存的密钥（与 Signal 面板同款）=====
    const keyValid = r => r && typeof r.id === 'string' && typeof r.provider === 'string' && typeof r.name === 'string' && typeof r.key === 'string' && r.key.length > 0 && r.key.length <= 4096;
    function migrateSavedKeys(rows, profiles) {
        const out = Array.isArray(rows) ? rows.filter(keyValid).map(r => ({ ...r })) : [];
        for (const [provider, p] of Object.entries(profiles || {})) {
            if (typeof p?.key !== 'string' || !p.key.trim() || out.some(r => r.provider === provider && r.key === p.key.trim())) continue;
            out.push({ id: crypto.randomUUID(), provider, name: '原有密钥', key: p.key.trim(), model: p.model || '', apiFormat:p.apiFormat||'chat',baseUrl:p.baseUrl||'',addressMode:p.addressMode||'auto',authMode:p.authMode||'auto' });
        }
        return out;
    }

    const REFUSAL_PATTERNS = [
        /\b(?:i\s*(?:'m|am)\s+)?(?:sorry|afraid)[,.]?\s+(?:but\s+)?i\s+(?:can(?:'|no)t|cannot|won't|am\s+unable\s+to|'m\s+unable\s+to)\b/i,
        /\bi\s+(?:can(?:'|no)t|cannot|am\s+unable\s+to|'m\s+unable\s+to)\s+(?:assist|help|translate|comply|fulfill|process|provide|generate)/i,
        /\b(?:cannot|can't|unable to)\s+(?:assist|help|process|generate|translate|provide)\s+(?:with\s+)?(?:this|that|such|the)/i,
        /\bas\s+(?:an?\s+)?(?:ai|language model|assistant)\b.{0,40}(?:cannot|can't|unable|won't)/i,
        /content\s+(?:policy|guidelines|restrictions).{0,30}(?:prevent|prohibit|cannot)/i,
        /(?:抱歉|对不起|很遗憾)[，,、\s]*(?:我)?(?:无法|不能|没办法|不可以)/
    ];

    const defaults = {
        draft: 'hymt',       // 输入翻译：默认腾讯混元（本地；没下载 / 没在运行时先问用户要不要改用微软 / 谷歌，见“换渠道要用户同意”）。可选 off / edge / google / 各服务商
        bubble: 'hymt',      // 消息翻译
        reverse: 'hymt',     // 中文回翻
        lang: 'en',
        context: 4,          // 智能回复上下文条数（0-8），只用于智能回复
        prompts: {},         // 各用途的自定义提示词
        profiles: {},        // 以服务商为键：{ key, model }
        savedKeys: [],       // 已保存的密钥：{ id, provider, name, key, model }
        fontFamily: 'system',
        fontSize: 13,
        fontColor: '',       // 空 = 跟随主题
        sidebarWidth: null,
        persistCache: true,
        barCollapsed: false,   // 右侧侧边栏收起
        sendMode: 'quick',     // 仅含汉字的草稿需要翻译。严格模式仍需确认，快捷键模式由快捷键翻译、回车发送。
        livePreview: true,     // 边打边翻译（免费通道）
        previewPaid: false,    // 付费 AI 通道也边打边翻译
        dockOpen: false,
        dockTab: 'translate'
    };

    const stored = __initial[__k(KEY)] || {};
    let cfg = { ...defaults, ...stored };
    // 兼容旧版本的设置名
    for (const l of LANES) {
        if (stored[l] === undefined && typeof stored[l + 'Provider'] === 'string') cfg[l] = stored[l + 'Provider'] || 'google';
    }
    if (stored.context === undefined && Number.isFinite(stored.contextCount)) cfg.context = stored.contextCount;
    // 本地离线通道设为默认：只对仍是“关闭/微软免费”的通道做一次迁移，已选用其它通道的不动；之后手动改动会被保留。
    if (!stored.btFreeDefaultV4) { for (const l of LANES) if (cfg[l] === 'off') cfg[l] = 'hymt'; cfg.btFreeDefaultV4 = true; }
    try{cfg.workbench=initWorkbench(cfg.workbench,cfg);}catch{cfg.workbenchRecovery=cfg.workbench;cfg.workbench=initWorkbench(undefined,cfg);}
    // 修复：旧版把“本地离线”“微软免费”通道按“关闭”保存，切换联系人后通道全变成关闭。被这样存坏的“关闭”换回当前通道。
    if (!stored.btLaneFixV1) {
        try {
            const wb = cfg.workbench, fill = row => { const out = { ...row }; for (const l of LANES) if (out[l] === 'off' && cfg[l] && cfg[l] !== 'off') out[l] = cfg[l]; return out; };
            cfg.workbench = normalizeWorkbench({ ...wb, defaults: fill(wb.defaults), defaultsByScope: Object.fromEntries(Object.entries(wb.defaultsByScope || {}).map(([k, v]) => [k, fill(v)])), chats: Object.fromEntries(Object.entries(wb.chats || {}).map(([k, v]) => [k, { ...fill(v), updated: v.updated }])) });
        } catch {}
        cfg.btLaneFixV1 = true;
    }
    // R46：本地离线翻译（MTranServer）删掉了，本地只留腾讯混元，默认也用它。选过“本地离线”的通道换成腾讯混元
    // （混元没下载 / 没在运行时先问用户要不要改用微软 / 谷歌）。每个聊天单独存的设置也一起换。
    const LOCAL_GONE = { draft: 'hymt', reverse: 'hymt', bubble: 'hymt' };
    if (!stored.btLocalGoneV1) {
        for (const l of LANES) if (cfg[l] === 'local') cfg[l] = LOCAL_GONE[l] || 'edge';
        try {
            const wb = cfg.workbench, swap = row => { const out = { ...row }; for (const l of LANES) if (out[l] === 'local') out[l] = LOCAL_GONE[l] || 'edge'; return out; };
            cfg.workbench = normalizeWorkbench({ ...wb, defaults: swap(wb.defaults), defaultsByScope: Object.fromEntries(Object.entries(wb.defaultsByScope || {}).map(([k, v]) => [k, swap(v)])), chats: Object.fromEntries(Object.entries(wb.chats || {}).map(([k, v]) => [k, swap(v)])) }, cfg);
        } catch {}
        cfg.btLocalGoneV1 = true;
    }
    // UI 5.9 侧边栏布局：旧版顶栏默认收起，迁移后侧边栏默认显示。
    if (!stored.btRailV1) { cfg.barCollapsed = false; cfg.dockOpen = false; cfg.btRailV1 = true; }
    if (!['quick', 'direct', 'strict','shortcut'].includes(cfg.sendMode)) cfg.sendMode = 'quick';
    if (!['translate', 'replies', 'listen'].includes(cfg.dockTab)) cfg.dockTab = 'translate';
    const validLane = v => v === 'off' || PROVIDERS.some(([id]) => id === v) || isCustomProvider(v);
    for (const l of LANES) if (!validLane(cfg[l])) cfg[l] = 'off';
    if (!cfg.profiles || typeof cfg.profiles !== 'object' || Array.isArray(cfg.profiles)) cfg.profiles = {};
    cfg.savedKeys = migrateSavedKeys(cfg.savedKeys, cfg.profiles);
    try {cfg.productivity=normalizeProductivity(cfg.productivity);} catch {cfg.productivity=normalizeProductivity();}
    if (!LANGS.some(([c]) => c === cfg.lang)) cfg.lang = 'en';
    cfg.context = Math.max(0, Math.min(8, Number.isFinite(Number(cfg.context)) ? Number(cfg.context) : 4));
