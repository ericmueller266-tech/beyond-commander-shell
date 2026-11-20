'use strict';
async function boundedMap(items,limit,work){
  const results=new Array(items.length);let next=0;
  async function worker(){while(next<items.length){const index=next++;results[index]=await work(items[index],index);}}
  await Promise.all(Array.from({length:Math.min(items.length,Math.max(1,limit))},worker));
  return results;
}
module.exports={boundedMap};
