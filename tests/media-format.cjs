'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');

test('media smoke requires every input format before reporting a pass',async t=>{
  const {spawnSync}=require('node:child_process');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'media-probe-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const samples=path.join(dir,'samples');
  await fs.mkdir(samples);
  await fs.mkdir(path.join(dir,'src'));
  await fs.writeFile(path.join(dir,'package.json'),'{"type":"module"}');
  await fs.writeFile(path.join(dir,'src/media-format.js'),"export async function formatMedia(){throw Error('unexpected conversion')}");
  for(const [i,formats] of [[],['mp4'],['mp4','webm'],['webm','gif'],['mp4','gif']].entries()){
    const input=path.join(samples,String(i));
    await fs.mkdir(input);
    for(const ext of formats)await fs.writeFile(path.join(input,'sample.'+ext),'fixture');
    const result=spawnSync(process.execPath,[path.join(__dirname,'win/media-format-real.mjs'),dir,dir,input],
      {encoding:'utf8',windowsHide:true});
    assert.ifError(result.error);
    assert.equal(result.status,1,'incomplete media set was accepted');
    for(const ext of ['mp4','webm','gif']){
      if(!formats.includes(ext))assert.match(result.stderr,new RegExp('missing media sample: .*'+ext));
    }
    assert.doesNotMatch(result.stdout,/PASS|unexpected conversion/);
  }
});

test('WebM without a reliable frame rate uses a bounded Media Foundation fallback', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'media-format-test-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
  await fs.copyFile(path.join(__dirname, '../installer/media-format.js'), path.join(dir, 'media-format.js'));
  const runner = path.join(dir, 'transcription-runtime.js');
  await fs.writeFile(runner, `
    import fs from 'node:fs/promises';
    import path from 'node:path';
    export const attempts = [];
    export async function runProcess(exe, args, {cwd}) {
      attempts.push(args);
      if (args.includes('libx264')) throw Error('encoder not bundled');
      await fs.writeFile(path.join(cwd, args.at(-1)), 'fixture');
    }
  `);
  const {formatMedia} = await import(pathToFileURL(path.join(dir, 'media-format.js')));
  const {attempts} = await import(pathToFileURL(runner));
  const file = {contentType:'video/webm', base64:'AA=='};
  for (const clip of [null, {start:1, end:3}]) {
    attempts.length = 0;
    const result = await formatMedia(file, 'video', {tools:async () => ({ffmpeg:'fixture'})}, clip);
    assert.equal(result.contentType, 'video/mp4');
    assert.equal(attempts.length, 2);
    const [first, second] = attempts;
    assert(first.includes('libx264') && !first.includes('-fpsmax'));
    assert(second.includes('h264_mf'));
    assert.equal(second[second.indexOf('-fpsmax') + 1], '60');
    assert.equal(second.includes('-ss'), !!clip);
  }
});
