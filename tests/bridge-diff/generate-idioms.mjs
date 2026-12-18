// Generate the C# data from the same repository dictionaries used by the installer.
import fs from 'node:fs';
import vm from 'node:vm';
const assets=fs.readFileSync('tools/assets/chat-idioms.js','utf8');
const patch=fs.readFileSync('tools/local-translate-accuracy.cjs','utf8');
const read=key=>patch.match(new RegExp('const '+key+' = ([\\s\\S]*?);'))[1];
const source=assets+'\n;({entries:CHAT_IDIOMS,langs:'+read('IDIOM_LANGS')+
  ',words:'+read('LANG_WORDS')+',marks:Object.fromEntries(Object.entries('+read('LANG_MARKS')+
  ').map(([k,re])=>[k,re.source]))})';
const json=JSON.stringify(vm.runInNewContext(source,{}, {timeout:1000}));
fs.writeFileSync('src/SignalBridge/BridgeIdioms.json',json+'\n');
