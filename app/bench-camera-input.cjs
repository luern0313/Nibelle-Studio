// Drive native Chromium pointer and wheel events for three seconds at 60 inputs per second.
// Count distinct camera poses submitted by the Studio, not idle rAF callbacks or physical scan-outs.
const {studioPath}=require("./tests/studio-entry.cjs");
const {chromium}=require('playwright'),path=require('node:path'),{pathToFileURL}=require('node:url');
const opts=require('./render_png.cjs').launchOptions();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Move by whole device pixels, then return to precisely the original sampling grid.
async function measureReturn(page,x,y){
 const rows=[];
 for(const delta of [150,-150]){
   await page.evaluate(()=>{window.paintRequests=[];});
   await page.mouse.move(x,y);await page.mouse.down();
   const start=performance.now();
   await page.mouse.move(x+delta,y,{steps:6});await page.mouse.up();
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   await page.waitForFunction(()=>document.querySelector('#view').dataset.quality==='exact');
   rows.push({delta,clearMs:Math.round(performance.now()-start),requests:await page.evaluate(()=>window.paintRequests)});
 }
 return rows;
}
(async()=>{
 const browser=await chromium.launch(opts);try{
 const results=[];
 const drawing=process.argv[4]?path.resolve(process.argv[4]):path.join(__dirname,'tests/fixtures/layered-geometry.svg');
 for(let run=1;run<=Number(process.argv[3]||2);run++)for(const mode of ['pan-1x','wheel','pan-4x','wheel-bursts']){
 const wheel=mode.startsWith('wheel');
 const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
 await page.addInitScript(()=>{
   const request=window.requestAnimationFrame.bind(window);
   for(const event of ['pointermove','wheel'])addEventListener(event,e=>{if(window.timings){timings.last=e.timeStamp;timings.events++}},{capture:true,passive:true});
   window.requestAnimationFrame=cb=>request(t=>{
     if(cb.name!=='draw'||!window.timings)return cb(t);
     cb(t);const p=document.getElementById('paper');const pose=window.measuredPose||p.style.cssText;
     if(pose!==timings.pose){timings.pose=pose;timings.updates.push(performance.now());timings.latencies.push(performance.now()-timings.last)}
   });
 });
 await page.goto(pathToFileURL(path.resolve(process.argv[2]||studioPath)).href);
 await page.locator('#file').setInputFiles(drawing);
 await page.waitForFunction(name=>document.querySelector('#filename')?.textContent===name&&document.querySelector('#view').dataset.quality==='exact',path.basename(drawing));
 await page.evaluate(()=>{
   const render=StudioGpu.renderBitmap;
   window.paintRequests=null;
   StudioGpu.renderBitmap=function(scene,w,h,matrix,state,options={}){
     if(window.paintRequests&&['view','prefetch'].includes(options.priority))
       window.paintRequests.push({w,h,priority:options.priority});
     return render.call(this,scene,w,h,matrix,state,options);
   };
   const draw=GpuCameraPreview.prototype.draw;
   GpuCameraPreview.prototype.draw=function(canvas,v,...args){
     window.measuredPose=[v.s,v.x,v.y,v.w,v.h].join(',');
     return draw.call(this,canvas,v,...args);
   };
 });
 const cdp=await page.context().newCDPSession(page);
   await page.locator('#fit').click();await page.locator('#zoom').click();
   if(mode==='pan-4x')for(let j=0;j<4;j++)await page.locator('#plus').click();
   const m=await page.locator('#mini').boundingBox();await page.mouse.click(m.x+.43*m.width,m.y+.43*m.height);
   const s=await page.locator('#stage').boundingBox(),x=s.x+s.width*.5,y=s.y+s.height*.5;
   await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});await page.waitForTimeout(800);if(!wheel){await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});await page.waitForFunction(()=>document.querySelector('#stage').classList.contains('dragging'));await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:x+5,y:y+3})}
   await page.evaluate(()=>{
     const t=window.timings={updates:[],latencies:[],gaps:[],events:0,last:performance.now(),pose:window.measuredPose,begin:performance.now()};
     let previous=t.begin;
     function heartbeat(){if(window.timings!==t)return;const now=performance.now();t.gaps.push({at:now,ms:now-previous});previous=now;requestAnimationFrame(heartbeat)}
     requestAnimationFrame(heartbeat);
   });
   const start=performance.now(),pending=[];let issued=0;
   while(performance.now()-start<3000){
     const t=(performance.now()-start)/1000;
     const evt=wheel?{type:'mouseWheel',x,y,deltaX:0,deltaY:mode==='wheel-bursts'?(Math.floor(issued/3)%2?17:-17):10*Math.cos(t*4)}:
       {type:'mouseMoved',button:'left',buttons:1,x:x+Math.sin(t*4)*140,y:y+Math.sin(t*8)*50};
     pending.push(cdp.send('Input.dispatchMouseEvent',evt));issued++;
     const next=mode==='wheel-bursts'?Math.floor(issued/3)*245+(issued%3)*22:issued*1000/60;
     await sleep(Math.max(1,start+next-performance.now()));
   }
   await Promise.all(pending);if(!wheel)await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
   const activeEnd=performance.now();
   // Allow the final native input to reach its animation frame before observing quality.
   await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
   await page.waitForFunction(()=>document.querySelector('#view').dataset.quality==='exact');
   const settledMs=Math.round(performance.now()-activeEnd);
   const row=await page.evaluate(()=>{
     const t=timings;window.timings=null;const active=t.updates.filter(v=>v<=t.begin+3000);
     const intervals=active.slice(1).map((v,i)=>v-active[i]);
     const p95=a=>a.slice().sort((a,b)=>a-b)[Math.ceil(a.length*.95)-1];
     const gap=list=>Math.round(Math.max(0,...list.map(g=>g.ms)));
     return {activeRafGapMs:gap(t.gaps.filter(g=>g.at<=t.begin+3000)),maxRafGapMs:gap(t.gaps),events:t.events,totalDraws:t.updates.length,updatesPerSecond:active.length/3,p95UpdateInterval:p95(intervals),eventToDrawP95:p95(t.latencies.slice(0,active.length)),slowOver33:intervals.filter(v=>v>33.5).length};
   });
   if(!row.totalDraws)throw Error('No camera change in '+mode+' '+JSON.stringify(row));
   if(mode==='pan-4x')row.returnPan=await measureReturn(page,Math.round(x),Math.round(y));
   results.push({run,mode,issued,settledMs,...row});await page.close();
 }
 console.log(JSON.stringify({browser:browser.version(),drawing:path.basename(drawing),inputHz:60,durationMs:3000,viewport:'1440x900',results},null,2));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
