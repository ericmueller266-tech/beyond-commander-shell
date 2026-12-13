'use strict';
const fs=require('node:fs'),path=require('node:path'),{minify}=require('terser');
const app=path.resolve(process.argv[2]);
async function pack(){
  const files=[],signal=process.argv[3]==='--signal';
  function visit(dir){
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      const file=path.join(dir,item.name);
      if(item.isDirectory()&&item.name!=='vendor')visit(file);
      else if(item.isFile() && /\.c?js$/.test(item.name) &&
        !['fast-average-color.js','fflate.js'].includes(item.name))files.push(file);
    }
  }
  for(const folder of signal?['public','src']:['ui','patch'])visit(path.join(app,folder));
  for(const name of signal?['public/app.js','src/server.js']:['ui/app.js','patch/inject/bundle-main.js','patch/inject/bundle-isolated.js','patch/inject/signal-desktop.js']){
    if(!files.includes(path.join(app,name)))throw Error('Missing release file '+name);
  }
  let before=0,after=0;
  for(const file of files){
    const source=fs.readFileSync(file,'utf8');
    // Keep global names and member names used by WebView, the bridge and other script files.
    const {code}=await minify(source,{compress:false,mangle:{toplevel:false,eval:false},sourceMap:false,
      format:{comments:/@license|@preserve|^!|copyright/i}});
    if(!code||code.includes('sourceMappingURL='))throw Error('Invalid output '+file);
    before+=source.length;after+=code.length;
    fs.writeFileSync(file,code+'\n');
  }
  if(after>=before)throw Error('Scripts were not reduced');
  console.log('Packed',files.length,'scripts',before,'->',after);
}
pack().catch(e=>{console.error(e);process.exitCode=1});
