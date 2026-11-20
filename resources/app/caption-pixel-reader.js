'use strict';
// DC acquisition/release stay on the main thread. Only GetPixel runs on Koffi's
// worker. A timed-out native call keeps ownership until its callback returns.
function createCaptionPixelReader({native,setTimer=setTimeout,clearTimer=clearTimeout,timeoutMs=400}){
  let inFlight=null,closed=false;const stats={started:0,finished:0,timeouts:0,busySkips:0};
  function readMany(points,budget=timeoutMs){
    if(closed)return Promise.resolve({code:'closed'});
    if(inFlight){stats.busySkips++;return Promise.resolve({code:'busy'});}
    if(!Array.isArray(points)||!points.length||points.length>512||points.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))return Promise.resolve({code:'invalid-points'});
    const W=native();if(!W||typeof W.GetPixel?.async!=='function')return Promise.resolve({code:'async-unavailable'});
    let dc;try{dc=Number(W.GetDC(0));}catch{return Promise.resolve({code:'dc-unavailable'});}
    if(!dc)return Promise.resolve({code:'dc-unavailable'});
    stats.started++;let settle,finished=false,expired=false,timer,index=0;const pixels=[];
    const result=new Promise(resolve=>settle=resolve),token={settle};inFlight=token;
    const finish=(error)=>{
      if(finished)return;finished=true;clearTimer(timer);
      let releaseFailed=false;
      try{W.ReleaseDC(0,dc);}catch{releaseFailed=true;}finally{if(inFlight===token)inFlight=null;stats.finished++;}
      if(expired||closed)return;
      settle(!error&&!releaseFailed?{code:'sampled',pixels}:{code:'read-failed'});
    };
    const next=()=>{
      const point=points[index];let called=false;
      try{W.GetPixel.async(dc,point.x,point.y,(error,pixel)=>{
        if(called||finished)return;called=true;
        if(error||pixel===0xFFFFFFFF)return finish(error||Error('invalid-pixel'));
        pixels.push(pixel);index++;
        if(expired||closed||index===points.length)return finish();
        next();
      });}catch(error){finish(error);}
    };
    timer=setTimer(()=>{expired=true;stats.timeouts++;settle({code:'read-timeout'});},budget);
    next();return result;
  }
  return {
    async read(x,y){const result=await readMany([{x,y}]);return result.code==='sampled'?{code:'sampled',pixel:result.pixels[0]}:result;},
    readMany,
    close(){closed=true;inFlight?.settle({code:'closed'});},
    get busy(){return !!inFlight;},stats:()=>({...stats}),
  };
}
module.exports={createCaptionPixelReader};
