import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [src,input,output] = process.argv.slice(2);
const {translate} = await import(pathToFileURL(path.join(src,'src/translation-service.js')).href);
const results = [];
for (const test of JSON.parse(fs.readFileSync(input,'utf8'))) {
  const trail = [], calls = [];
  const mock = async (url, options) => {
    calls.push({url, method:options.method, body:options.body ? JSON.parse(options.body) : null,
      auth:options.headers?.Authorization ?? null,
      custom:options.headers?.['api-key'] ?? options.headers?.['x-api-key'] ?? options.headers?.['x-goog-api-key'] ?? null});
    const response = test.responses[calls.length-1];
    if (!response) throw Error('unexpected extra request');
    return new Response(response.raw,{status:response.status,headers:{'retry-after':'130'}});
  };
  try {
    const text = await translate(test.request,mock,{trail});
    results.push({status:200,body:trail.length?{text,trail}:{text},calls});
  } catch(e) {
    results.push({status:e.code==='translation-rate-limit'?429:400,
      body:{error:e.message,code:e.code,retryAfter:e.retryAfter,trail},calls});
  }
}
fs.writeFileSync(output,JSON.stringify(results));
