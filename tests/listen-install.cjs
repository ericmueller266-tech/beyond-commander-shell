const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const test = require('node:test');
const production=fs.readFileSync('payload/resources/app/patch/contentscript/wbx-translate.js','utf8');
const fragment=production.slice(production.indexOf("// ---- 录音转写"), production.indexOf("function closeDock()"));
test('录音面板安装进度、失败重试、重复点击、旧状态', async () => {
  let root, tick, installs = 0, status = {run:1,state:'error',error:'还没装语音运行库'};
  function make(tag, text, parent) {
    const n = {tag,text,children:[],replaceWith(next){root=next}};
    parent?.children.push(n);
    return n;
  }
  const flatten = n => [n,...n.children.flatMap(flatten)];
  const find = text => flatten(root).find(n=>n.text===text);
  const context = {
    make,button(text,p,click){return Object.assign(make('button',text,p),{click})},
    btIcon(){}, dockPanes:{listen:make('div')}, dockOpenTab:()=> 'listen',
    clearTimeout(){},setTimeout(cb){tick=cb;return 1},
    __btRuntime:{async host(op){
      if(op==='listenInstall'){
        installs++;
        status={run:status.run+1,state:'installing',note:'下载模型 35%'};
      }
      return {...status};
    }}
  };
  vm.runInNewContext(fragment+'\nrenderListenPane()',context);
  await new Promise(setImmediate);
  const install=find('安装语音运行库');
  await tick();
  assert.equal(find('安装语音运行库'),install);
  await Promise.all([install.click(),install.click()]);
  assert.equal(installs,1);
  assert.ok(find('下载模型 35%'));
  assert.ok(find('开始录制').disabled);
  status={run:2,state:'error',error:'语音运行库未确认就绪，请重试。空间不足'};
  await tick();
  assert.ok(find(status.error));
  await find('安装语音运行库').click();
  assert.equal(installs,2);
  status={run:3,state:'idle',note:'语音运行库已就绪'};
  await tick();
  assert.ok(find(status.note));
  assert.ok(!find('开始录制').disabled);
  status={run:2,state:'error',error:'语音运行库未就绪'};
  await tick();
  assert.ok(!find('安装语音运行库'));
});
