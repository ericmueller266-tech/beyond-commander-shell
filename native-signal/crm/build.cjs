const fs = require('node:fs');
const path = require('node:path');
const [patch, root] = process.argv.slice(2);
const read = name => fs.readFileSync(path.join(patch, name), 'utf8');
let source = read('contentscript/wbx-crm.js').replaceAll('\r\n','\n');
function replace(from,to) {
  if (!source.includes(from)) throw Error('Unsupported CRM source at '+from);
  source=source.replace(from,to);
}
// Reuse the released form, records editor, backup formats, styles and coordinator.
source=source.slice(source.indexOf('(async () => {'),source.lastIndexOf('\n}'));
replace('const __NS', "const chrome = nativeChrome;\nconst __NS");
const a=source.indexOf('const GM ='), b=source.indexOf("(() => {\n    'use strict';",a);
if(a<0||b<a)throw Error('Missing CRM network adapter');
source=source.slice(0,a)+`const GM={xmlHttpRequest(o){fetch(o.url,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:AbortSignal.timeout(o.timeout)}).then(async r=>o.onload({status:r.status,responseText:await r.text()})).catch(o.onerror);}};\n`+source.slice(b);
replace('globalThis.btCopyText(text)','navigator.clipboard.writeText(text)');
replace("const p = location.pathname;","if (CRM_SITE === 'signal') return nativeKey();\n        const p = location.pathname;");
replace('const h = location.hostname;',"const h = 'native-signal'; if (h === 'native-signal') return 'signal';");
replace('const label = crmGuessLabel();','const label = nativeLabel;');
replace('const mode = prompt(', 'const mode = await chooseImport(');
replace('if (!toggle) return;',"if (!toggle || CRM_SITE === 'signal') return;");
replace('btWhenSignedIn(boot);','btWhenSignedIn(() => { boot(); nativeReady = true; updateNativePane(); });');
replace("globalThis.__btLoaded.crm = 'failed';","globalThis.__btLoaded.crm = 'failed'; nativeError(error);");
replace("closeBtn.addEventListener('click', collapsePanel);","closeBtn.addEventListener('click', () => { collapsePanel(); document.dispatchEvent(new Event('commander-crm-close')); });");
const dir=path.join(root,'bundles/dom');
fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,'commander-crm.js'),read('background/bt-store.js')+'\n(async()=>{\n'+fs.readFileSync(path.join(__dirname,'adapter.js'),'utf8')+'\n'+source+'\n})().catch(e=>{console.error(e);document.documentElement.dataset.crmError="客户资料载入失败，请重新打开账号。";});');
const html=path.join(root,'commander.html');
let page=fs.readFileSync(html,'utf8');
if(!page.includes('commander-crm.js')) {
  page=page.replace("frame-src 'none';","frame-src 'none'; connect-src https://geocoding-api.open-meteo.com https://api.open-meteo.com;")
    .replace('<div id="app">','<script defer src="bundles/dom/commander-crm.js"></script>\n    <div id="app">');
  fs.writeFileSync(html,page);
}
