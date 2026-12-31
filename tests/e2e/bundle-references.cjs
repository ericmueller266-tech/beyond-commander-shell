'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const acorn=require('acorn');
const scope=require('eslint-scope');
const globals=require('globals');

// Check the shipped entry points after includes and conditional sections
// have been resolved. Only allow globals provided by the corresponding host.
const injected=['chrome','BTStorage','BTCustomChannels','BTContactKey','module'];
const entries={
  'ui/app.js':['SidebarOrder','CHROME_ICON','bt','BRAND_ICONS','CommanderAppearance'],
  'ui/personalize.js':['WorkScenes','FastAverageColor','el','btn','closeModal','openModal'],
  'patch/contentscript/wbx-crm.js':['chrome','BTContactKey'],
  'patch/beyond-shell-v2/data.js':['chrome'],
  'patch/contentscript/wbx-translate.js':['chrome'],
  'patch/inject/bundle-main.js':[],
  'patch/inject/bundle-isolated.js':injected,
  'patch/inject/signal-desktop.js':injected
};
function unknown(source,provided=[]){
  const ast=acorn.parse(source,{ecmaVersion:2024,ranges:true,locations:true,allowReturnOutsideFunction:true,allowAwaitOutsideFunction:true});
  const {globalScope}=scope.analyze(ast,{ecmaVersion:2024,optimistic:true,ignoreEval:true});
  const missing=new Map();
  for(const {identifier} of globalScope.through){
    const {name,loc}=identifier;
    if(!Object.hasOwn(globals.browser,name) && !Object.hasOwn(globals.builtin,name) &&
       !provided.includes(name) && !missing.has(name))missing.set(name,loc.start);
  }
  return missing;
}

assert.deepEqual([...unknown('function inner({x}){const y=x;return document.title+y;} inner({x:1});').keys()],[]);
assert.deepEqual([...unknown('function inner(){const contextExcerpt=1;} contextExcerpt();').keys()],['contextExcerpt']);
assert.deepEqual([...unknown('function exportSummary(){return {mode:mode.value}}').keys()],['mode']);
// Also analyze modules in isolation. A read of an outer variable could
// otherwise bind successfully in the bundle and silently join two owners.
for(const file of [
  'core/composer-drafts','core/composer-focus','core/composer-placement',
  'core/preview-job','core/hymt-queue','core/translation-backoff',
  'core/prompt-signature','core/diagnostic-log',
  'core/translate/venice','core/translate/selection','core/translate/scroll',
  'translation/idioms','translation/languages','translation/protected-tokens',
  'translation/repetition','translation/completion',
  'crm/contact-model','crm/contact-session','crm/customer-time','crm/city-info',
  'workspace/input-focus','workspace/host-layout','workspace/dialogs',
  'workspace/scope','workspace/nav-clock','workspace/context-menu'
]){
  const source=fs.readFileSync(path.join(__dirname,'../../frontend',file+'.js'),'utf8');
  assert.deepEqual([...unknown(source).keys()],[],file+' must receive its dependencies explicitly');
}
for(const file of ['status-icons','network','battery']){
  const source=fs.readFileSync(path.join(__dirname,'../../frontend/core/phone-shot',file+'.js'),'utf8');
  assert.deepEqual([...unknown(source).keys()],['roundRectPath'],file+' may only consume the canvas shape primitive');
}
for(const [file,provided] of Object.entries(entries)){
  const source=fs.readFileSync(path.join(process.argv[2],file),'utf8');
  assert.doesNotMatch(source,/^\/\/ #include /m,file+' contains an unexpanded module');
  const missing=unknown(source,provided);
  if(!missing.size)console.log('PASS',file);
  for(const [name,pos] of missing){
    console.error(file+':'+pos.line+':'+(pos.column+1)+' unresolved reference '+name);
    process.exitCode=1;
  }
}
