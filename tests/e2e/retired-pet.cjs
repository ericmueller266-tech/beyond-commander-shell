'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const ui=path.resolve(process.argv[2]);
const read=file=>fs.readFileSync(file,'utf8');
const shipped=fs.readdirSync(ui);
assert.deepEqual(shipped.filter(name=>/^(pet-|fflate\.)/i.test(name)),[],'no companion scripts or sprite sheets');
// Only the announcement compiled from the release notes may mention retirement.
const notes=read(path.join(__dirname,'../../tools/assets/update-notes.txt')).trimEnd().split(/\r?\n/);
const literal='const UPDATE_NOTES='+JSON.stringify(notes)+';';
for(const name of ['app.js','personalize.js','work-scenes.js','personalize.css','glass.css']){
  const code=read(path.join(ui,name));
  if(name==='app.js')assert.equal(code.split(literal).length,2,'shipped update notes must match the release');
  assert.doesNotMatch(name==='app.js'?code.replace(literal,''):code,/桌宠|commander-pets|petOff|configurePet|data-pet-|\.pet-|petNoticeAt|宠物|动画优先/,name);
}
for(const name of ['bt-runtime.js','bundle-isolated.js','signal-desktop.js']){
  const source=read(path.join(ui,'../patch/inject',name));
  assert.doesNotMatch(source,/petTyping|__petCountInstalled|compositionFilter/);
}
const host=['Host/Bridge.cs','Core/Core.S_Maint.cs','Core/Core.ReleaseCheck.cs','Core/Core.SignalLaunch.cs','Core/Core.GreenMode.cs','Core/Core.SignalDesktop.cs','Core/Core.R2_Inject.cs','Modules/AiKeys.cs','Modules/PatchTransport.cs',
  ...fs.readdirSync(path.join(__dirname,'../../src/Core')).filter(name=>/^Core\.(?:DraftVerification|Patch\w+)\.cs$/.test(name)).map(name=>'Core/'+name)]
  .map(name=>read(path.join(__dirname,'../../src',name))).join('\n');
assert.doesNotMatch(host,/petModels|generatePetPortrait|PetPortrait|OpenAiKey\(/,'no portrait account or model access');
assert.doesNotMatch(host,/generatePetAction|configurePet|openPetGallery|petNoticeAt|petOff|petTyping|desktopPet|pets\.ydb/,'no companion action or typing routes');
console.log('PASS retired companion absent from packaged UI, injection and host');
