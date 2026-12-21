const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const script=fs.readFileSync('frontend/inject/chat-credentials.js','utf8');
const patterns=require('../payload/resources/app/patch/manifest.json').content_scripts.find(g=>g.js?.includes('contentscript/wbx-input-lock.js')).matches;
test('response policy matches the same managed chat list as the MAIN script',()=>{
  const sites=fs.readFileSync('src/Core/Core.R2_Inject.cs','utf8').split('string[] ChatDocuments = [')[1].split('];')[0];
  assert.deepEqual([...sites.matchAll(/"([^"]+)"/g)].map(m=>'https://'+m[1]),patterns);
});
test('only managed chat publicKey operations reject, password and OTP delegate unchanged',async()=>{
  for(const [url,managed] of [['https://web.whatsapp.com/',true],['https://uk.badoo.com/chat',true],
    ['https://www.snapchat.com/web',true],['https://www.snapchat.com/',false],['https://elsewhere.test/x.badoo.com/',false]]){
    const calls=[];
    function invoke(options){assert.equal(this,credentials);calls.push(options);return Promise.resolve('native');}
    const credentials={get:invoke,create:invoke};
    vm.runInNewContext(script+'\nrestrictChatCredentials(patterns)',{patterns,location:new URL(url),URL,DOMException,navigator:{credentials}});
    for(const method of ['get','create']){
      const result=credentials[method]({publicKey:{}});
      if(managed)await assert.rejects(result,{name:'NotAllowedError'});
      else assert.equal(await result,'native');
    }
    const password={password:true}, otp={otp:{transport:['sms']}};
    await credentials.get(password);await credentials.get(otp);
    assert.equal(calls.length,managed?2:4);
    assert.equal(calls.at(-2),password);assert.equal(calls.at(-1),otp);
  }
});
