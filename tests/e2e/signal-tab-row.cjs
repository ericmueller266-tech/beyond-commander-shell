// 信号（本地 Signal 聊天只有一个标签页）也和其他网页一样显示标签页那一行；地址栏旁边不再多一个「+」。
// 用法：node tests/e2e/signal-tab-row.cjs <payload 里的 ui 文件夹>
const { chromium } = require('playwright'); const path=require('path');
const sample=require('fs').readFileSync(path.join(__dirname,'../../src/Core/Core.D_Nav.cs'),'utf8').split('const string viewportAndLatency = """')[1].split('""";')[0];
const entry={name:'https://example.test/chat',requestStart:100,responseStart:138,transferSize:512};
const measure=(...resources)=>require('vm').runInNewContext(sample,{
  innerHeight:600,devicePixelRatio:1,document:{},location:new URL(entry.name),URL,
  performance:{now:()=>60100,getEntriesByType:type=>type==='resource'?resources:[]}
})[3];
if(measure({...entry,responseStart:99})!==null || measure(entry,{...entry,responseStart:150,transferSize:0},
   {...entry,responseStart:160,name:'https://other.test/'})!==38 || measure(entry,{...entry,responseStart:155})!==55)
  throw Error('unexpected latency sample');
(async()=>{const b=await chromium.launch({executablePath: process.env.BEYOND_TEST_BROWSER});const p=await b.newPage({viewport:{width:1280,height:600}});
await p.addInitScript(()=>{const S={engines:{chrome:true,signal:true},workspaces:[{key:'chrome:a',type:'chrome',name:'信号',state:'open',tabId:1}],external:[],adsAll:[],bitAll:[],groups:[],sidebarOrder:[],theme:'light',layoutEpoch:1,activeId:1,navMode:true,embedding:true};
window.__ls={};window.__S=S;const fn=n=>()=>Promise.resolve(n==='state'?S:n==='netSpeed'?{connected:!window.off}:null);window.bt=new Proxy({},{get:(_,k)=>k==='then'?undefined:k==='on'?(c,f)=>{window.__ls[c]=f}:fn(k)});});
await p.goto('file://'+path.join(path.resolve(process.argv[2]),'index.html'));await p.waitForTimeout(400);
await p.evaluate(()=>{document.documentElement.dataset.wallpaper='1';window.__ls.state(window.__S);window.__ls.navbar({tabId:1,url:'http://127.0.0.1:7703/?chat=1&panel=x',supported:true,active:true,tabs:[{id:1,title:'信号',url:'http://127.0.0.1:7703/?chat=1',active:true}]});});
await p.waitForTimeout(300);
const row=await p.locator('#navRow').isVisible(),plus=await p.locator('#signalPlus').isVisible();console.log('navRow',row,'signalPlus',plus);if(!row||plus){console.error('信号页面的标签页行没有显示');process.exit(1);}console.log('signal-tab-row: ok');
for(const off of [false,true,false]){
  await p.evaluate(value=>{window.off=value;window.dispatchEvent(new Event('online'));},off);
  await p.waitForFunction(disconnected=>document.querySelector('#netSpeed').innerText.includes(disconnected?'网络已断开':'延迟 —'),off);
  if(!await p.locator('#wClose').isVisible())throw Error('window controls not visible');
}
await p.evaluate(()=>window.__ls.navbar({tabId:1,url:'https://web.whatsapp.com/',supported:true,active:'wa',latency:38,tabs:[{id:'wa',title:'WhatsApp',url:'https://web.whatsapp.com/'}]}));
if(await p.locator('#netSpeed').innerText()!=='延迟 38 ms')throw Error('single delay');
await b.close();})().catch(e=>{console.error(e);process.exit(1);});
