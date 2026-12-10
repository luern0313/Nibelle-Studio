"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./render_png.cjs");
const {gpuAvailable}=require("./tests/gpu-view.cjs");

test("a single complex SVG element can be cancelled before any GPU command is encoded",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    if(!await gpuAvailable(page)||!await page.evaluate(()=>StudioGpu.prefetchEnabled)){
      t.skip("没有硬件 Worker WebGPU");return;
    }
    const worker=page.workers().at(-1);
    await worker.evaluate(()=>{
      const render=wasm_bindgen.GpuEngine.prototype.render;
      wasm_bindgen.GpuEngine.prototype.render=async function(...args){
        const createEncoder=GPUDevice.prototype.createCommandEncoder,now=Date.now,check=args[6];
        let clock=now(),checks=0;
        self.encoded=false;self.resumePath=null;
        GPUDevice.prototype.createCommandEncoder=function(...params){
          self.encoded=true;return createEncoder.apply(this,params);
        };
        // Expire the worker's time slice at each real checkpoint so this test is
        // independent of GPU speed. A small SVG with one element visits <8 nodes.
        Date.now=()=>clock+=20;
        args[6]=async wait=>{
          if(++checks===8&&!self.encoded)await new Promise(resolve=>{self.resumePath=resolve;});
          const keep=await check(wait);
          if(!keep)self.pathStopped=true;
          return keep;
        };
        try{return await render.apply(this,args);}
        finally{Date.now=now;GPUDevice.prototype.createCommandEncoder=createEncoder;}
      };
    });
    for(const kind of ["fill","stroke"]){
      await worker.evaluate(()=>{self.resumePath=null;self.pathStopped=false;self.encoded=false;});
      await page.evaluate(async kind=>{
        const d=kind==="fill"?"M0 0"+"Q.4 1 .8 0Q.3 1 0 0".repeat(4096)
          :"M0 0Q.4 1 .8 0Z".repeat(4096);
        const paint=kind==="fill"?'fill="red"':'fill="none" stroke="red" stroke-width=".1"';
        window.pathDoc=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path '+paint+' d="'+d+'"/></svg>');
        window.ctrl=new AbortController();
        window.pathResult=StudioGpu.renderBitmap(pathDoc,1,1,new DOMMatrix(),"{}",{signal:ctrl.signal})
          .then(bitmap=>{bitmap.close();return "finished";},err=>err.name);
      },kind);
      await worker.evaluate(async()=>{
        const deadline=performance.now()+5000;
        while(!self.resumePath){
          if(self.encoded||performance.now()>deadline)throw Error("path did not yield repeatedly before encoding");
          await new Promise(r=>setTimeout(r,5));
        }
      });
      await page.evaluate(()=>ctrl.abort());
      await worker.evaluate(()=>self.resumePath());
      assert.equal(await page.evaluate(()=>pathResult),"AbortError");
      // The process must have received the cancellation before the next case.
      await worker.evaluate(async()=>{
        const deadline=performance.now()+5000;
        while(!self.pathStopped){
          if(self.encoded||performance.now()>deadline)throw Error("path was not cancelled before encoding");
          await new Promise(r=>setTimeout(r,5));
        }
      });
      await page.evaluate(()=>StudioGpu.release(pathDoc));
    }
  }finally{await browser.close();}
});
