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
  'ui/personalize.js':['WorkScenes','PetLibrary','FastAverageColor','el','btn','createPetEditor','closeModal','openModal'],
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
for(const [file,provided] of Object.entries(entries)){
  const source=fs.readFileSync(path.join(process.argv[2],file),'utf8');
  const missing=unknown(source,provided);
  if(!missing.size)console.log('PASS',file);
  for(const [name,pos] of missing){
    console.error(file+':'+pos.line+':'+(pos.column+1)+' unresolved reference '+name);
    process.exitCode=1;
  }
}
