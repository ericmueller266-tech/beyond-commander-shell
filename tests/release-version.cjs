const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const cases=[[599,'67.0.599'],[600,'v1.0.0'],[601,'v1.0.1'],[710,'v1.0.110']];

const production=fs.readFileSync('payload/resources/app/ui/app.js','utf8');
const fragment=production.slice(production.indexOf("function displayReleaseVersion(build)"), production.indexOf("setInterval(()=>checkCommanderRelease(),6*60*60*1000);") + 54);
test('update notices format numeric and string builds without changing update IDs',()=>{
  const source=fragment;
  const context={setTimeout(){},setInterval(){}};
  vm.runInNewContext(source,context);
  for(const [run,label] of cases){
    assert.equal(context.displayReleaseVersion(run),label);
    assert.equal(context.displayReleaseVersion(String(run)),label);
  }
  assert.equal(source.match(/displayReleaseVersion\(/g).length,6);
  assert.match(source,/api\.releaseInstall\(build\)/);
  assert.match(source,/api\.releaseDownload\(build\)/);
});

test('both release titles use the display version while the updater sees build tags',()=>{
  const yaml=fs.readFileSync('.github/workflows/build.yml','utf8').replace(/\r\n/g,'\n');
  const steps=['Release','Publish to public download repo'].map(name=>
    yaml.split('      - name: '+name+'\n')[1].split('      - name:')[0]);
  const commands=steps.map(step=>{
    assert.ok(step.includes('$tag = "build-${{ github.run_number }}"'));
    assert.ok(step.includes('gh release create $tag '));
    assert.ok(step.includes('--title "出海指挥舱 $displayVersion"'));
    assert.ok(step.includes('--notes-file "$env:RUNNER_TEMP/update-notes.md"'));
    return step.match(/^ +\$run = .*\n +\$displayVersion = .*$/m)[0];
  });
  assert.equal(commands[0],commands[1]);
  const script='foreach ($n in 599,600,601,710) {\n$env:GITHUB_RUN_NUMBER=$n\n'+commands[0]+'\n$displayVersion\n}';
  const labels=execFileSync(process.platform==='win32'?'powershell.exe':'pwsh',
    ['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8'}).trim().split(/\r?\n/);
  assert.deepEqual(labels,cases.map(([,label])=>label));
});

test('translation report and both workers share the resolved source revisions',()=>{
  const yaml=fs.readFileSync('.github/workflows/translation-eval.yml','utf8').replace(/\r\n/g,'\n');
  const job=name=>yaml.split('\n  '+name+':\n')[1].split(/\n  [a-z]+:\n/)[0];
  for(const name of ['hymt','free']){
    assert.match(job(name),/needs: source/);
    assert.ok(job(name).includes('ref: ${{ needs.source.outputs.payload }}'));
  }
  assert.match(job('source'),/git ls-remote --exit-code/);
  const report=job('report');
  assert.ok(report.includes('ref: ${{ github.sha }}'));
  assert.ok(report.includes('"${{ needs.source.outputs.payload }}"'));
  assert.doesNotMatch(report,/git .*ls-remote/);
});

test('evaluation report jobs stop on success and fail if all write attempts fail',()=>{
  const {spawnSync}=require('node:child_process');
  const bash=process.platform==='win32'
    ? require('node:path').resolve(execFileSync('git',['--exec-path'],{encoding:'utf8'}).trim(),'../../../bin/bash.exe')
    : 'bash';
  for(const workflow of ['hymt-variants','translation-eval']){
    const yaml=fs.readFileSync('.github/workflows/'+workflow+'.yml','utf8').replace(/\r\n/g,'\n');
    const loop=yaml.match(/^          for i in 1 2 3; do[\s\S]*?\bdone\b(?:\n          exit 1)?/m)[0];
    // Use shell functions only. No repository command or real wait may run in this fixture.
    for(const [succeedAt,calls,status] of [[1,1,0],[3,3,0],[0,3,1]]){
      const stubs='PATH=/nonexistent\nsleep(){ :; }\ngit(){ if [[ $1 == pull ]]; then return 0; fi; echo attempt; [[ $i == '+succeedAt+' ]]; }\n';
      const result=spawnSync(bash,['--noprofile','--norc','-e','-c',stubs+loop],{encoding:'utf8',windowsHide:true});
      assert.ifError(result.error);
      assert.equal(result.stdout.trim().split('\n').length,calls,workflow);
      assert.equal(result.status,status,workflow+' '+succeedAt+' '+result.stderr);
    }
  }
});
