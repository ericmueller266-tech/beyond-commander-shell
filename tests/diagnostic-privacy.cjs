const test=require('node:test');
const assert=require('node:assert/strict');
const {diagnosticPrivacy,modelWarning}=require('../tools/diagnostic-privacy.cjs');

test('diagnostics compare actual model with wire model and allow dated snapshots',()=>{
    const request={provider:'custom:fixture',data:JSON.stringify({model:'gpt-4o'})};
    for(const model of ['openai/gpt-4o-20240513','GPT-4O-2024-08-06',null,{},'untrusted\nreply'])
        assert.equal(modelWarning(request,{model}),undefined);
    assert.equal(modelWarning(request,{model:'gpt-4o-mini'}),'模型不匹配（请求 gpt-4o，实际返回 gpt-4o-mini）');
    assert.match(modelWarning({provider:'gemini',requestedModel:'models/gemini-2.5-pro'},{model:'gemini-2.5-flash'}),/模型不匹配/);
});

test('legacy logs and failure reports discard arbitrary fields and preserve only bounded categories',()=>{
    const privacy=diagnosticPrivacy();
    for (const secret of ['私密消息报价','Customer draft with private@example.org','sk-secret123456']){
        const raw={l:secret,v:secret,t:secret,m:'Error: '+secret,provider:secret,han:true,len:29,lane:secret,
            to:secret,outcome:secret,trail:['openai：翻译超时 '+secret,secret],translation:secret};
        for(const project of [privacy.log,privacy.failure]){
            const safe=project(raw);
            assert.ok(!JSON.stringify(safe).includes(secret));
            assert.deepEqual(project(safe),safe);
        }
        assert.equal(privacy.failure(raw).trail[0],'openai：翻译超时');
        assert.equal(privacy.failure(raw).len,29);
    }
});
