"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const path=require("node:path"), {studioDir,studioURL}=require("./tests/studio-entry.cjs");
const {chromium}=require("playwright");
const {launchOptions}=require("./cli/renderer.cjs");
const {gpuAvailable}=require("./tests/gpu-view.cjs");

test("superseding a job stops the active Rust planner at a worker checkpoint",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await page.goto(studioURL);
    if(!await gpuAvailable(page)||!await page.evaluate(()=>StudioGpu.prefetchEnabled)){
      t.skip("没有硬件 Worker WebGPU");return;
    }
    const worker=page.workers().at(-1);
    await worker.evaluate(()=>{
      const render=wasm_bindgen.GpuEngine.prototype.render;
      let trapped=false;
      wasm_bindgen.GpuEngine.prototype.render=function(...args){
        const checkpoint=args[6];
        args[6]=async()=>{
          if(!trapped){
            trapped=true;
            await new Promise(resolve=>self.releaseCheckpoint=resolve);
          }
          const keep=await checkpoint();
          if(!keep)self.renderStopped=true;
          return keep;
        };
        return render.apply(this,args);
      };
    });
    await page.evaluate(async()=>{
      const body=Array.from({length:4096},(_,i)=>
        '<path d="M0 0Q60 12 32 63L0 0" fill="#369" opacity=".5" transform="translate('+i%64+' '+Math.floor(i/64)+')"/>').join("");
      window.art=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">'+body+'</svg>');
      window.stopPaint=new AbortController();
      window.paintResult=StudioGpu.renderBitmap(art,128,128,new DOMMatrix(),"{}",{signal:stopPaint.signal})
        .then(bitmap=>{bitmap.close();return "finished";},err=>err.name);
    });
    await worker.evaluate(async()=>{
      const end=performance.now()+5000;
      while(!self.releaseCheckpoint){
        if(performance.now()>end)throw Error("Rust planner never yielded");
        await new Promise(resolve=>setTimeout(resolve,5));
      }
    });
    await page.evaluate(()=>stopPaint.abort());
    await worker.evaluate(()=>self.releaseCheckpoint());
    assert.equal(await page.evaluate(()=>paintResult),"AbortError");
    await page.evaluate(async()=>{
      // More than 256 passes exercises the browser queue fence used by previews.
      const layers='<g opacity=".5"><rect width="8" height="8" fill="red"/></g>'.repeat(300);
      const sample=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">'+layers+'</svg>');
      const bitmap=await StudioGpu.renderBitmap(sample,8,8,new DOMMatrix(),"{}",{priority:"thumbnail"});
      bitmap.close();StudioGpu.release(sample);StudioGpu.release(art);
    });
    assert.equal(await worker.evaluate(()=>self.renderStopped),true);
  }finally{await browser.close();}
});

test("a browser with Window-only WebGPU keeps rendering the offline document",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await page.addInitScript(()=>{window.Worker=class{constructor(){throw Error("Worker unavailable");}};});
    await page.goto(studioURL);
    if(!await gpuAvailable(page)){
      if(!await page.evaluate(async()=>Boolean(await navigator.gpu?.requestAdapter()))){t.skip("没有硬件 WebGPU");return;}
      assert.fail(await page.locator("#toast").textContent());
    }
    const result=await page.evaluate(async()=>{
      const scene=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect x="2" y="2" width="4" height="4" fill="#01afff"/></svg>');
      const bitmap=await StudioGpu.renderBitmap(scene,8,8,new DOMMatrix(),"{}");
      const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
      ctx.drawImage(bitmap,0,0);bitmap.close();StudioGpu.release(scene);
      return {prefetch:StudioGpu.prefetchEnabled,pixel:[...ctx.getImageData(3,3,1,1).data]};
    });
    assert.deepEqual(result,{prefetch:false,pixel:[1,175,255,255]});
  }finally{await browser.close();}
});

test("a hosted Studio loads its scripts, previews and binary WASM under the project URL",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage(),url="https://nibelle.test/Nibelle-Studio/";
    const requested=new Set(),external=[];
    await page.context().route(/^https?:/,route=>{
      const href=route.request().url();
      const relative=decodeURIComponent(href.slice(url.length))||"index.html";
      const file=path.resolve(studioDir,relative);
      if(!href.startsWith(url)||!file.startsWith(studioDir+path.sep)){
        external.push(href);
        return route.abort();
      }
      requested.add(relative);
      return route.fulfill({path:file});
    });
    await page.goto(url);
    if(!await gpuAvailable(page)){
      if(!await page.evaluate(async()=>Boolean(await navigator.gpu?.requestAdapter()))){t.skip("没有硬件 WebGPU");return;}
      assert.fail(await page.locator("#welcomeError").textContent());
    }
    await page.waitForFunction(()=>{
      const previews=document.querySelectorAll(".example img");
      return previews.length>0&&[...previews].every(img=>img.naturalWidth);
    });
    assert(requested.has("wasm/nibelle_bg.wasm"));
    assert(!requested.has("wasm/nibelle_bg.wasm.js"));
    assert(![...requested].some(file=>file.startsWith("examples/")&&file.endsWith(".js")));
    await page.locator("#file").setInputFiles(path.join(__dirname,"tests/fixtures/layered-geometry.svg"));
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    assert.deepEqual(external,[]);
  }finally{await browser.close();}
});

for(const windowOnly of [false,true]){
  test("WebGPU without getConfiguration retains its device on "+(windowOnly?"Window":"Worker"),async t=>{
    const browser=await chromium.launch(launchOptions());
    try{
      const page=await browser.newPage();
      await page.addInitScript(windowOnly=>{
        if(windowOnly)window.Worker=class{constructor(){throw Error("Window only");}};
        // Execute the shim in the same realm as the actual GPU endpoint.
        window.Blob=class extends Blob{
          constructor(parts,options){
            super(options?.type==="text/javascript"
              ?["if (self.GPUCanvasContext) delete GPUCanvasContext.prototype.getConfiguration;\n",...parts]
              :parts,options);
          }
        };
      },windowOnly);
      await page.goto(studioURL);
      if(!await gpuAvailable(page)){
        if(!await page.evaluate(async()=>Boolean(await navigator.gpu?.requestAdapter()))){t.skip("没有硬件 WebGPU");return;}
        assert.fail(await page.locator("#toast").textContent());
      }
      const data=await page.evaluate(async()=>{
        const scene=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="lime"/></svg>');
        // Exercise the real queue fence, display, and readback with the getter absent.
        const image=await StudioGpu.renderBitmap(scene,16,16,new DOMMatrix(),"{}",{priority:"thumbnail"});
        const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
        ctx.drawImage(image,0,0);image.close();StudioGpu.release(scene);
        return {worker:StudioGpu.prefetchEnabled,pixel:[...ctx.getImageData(8,8,1,1).data]};
      });
      assert.deepEqual(data,{worker:!windowOnly,pixel:[0,255,0,255]});
    }finally{await browser.close();}
  });
}

test("closing PNG export stops after the in-flight tile and releases the viewport queue",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage(),downloads=[];
    page.on("download",download=>downloads.push(download));
    await page.goto(studioURL);
    if(!await gpuAvailable(page)||!await page.evaluate(()=>StudioGpu.prefetchEnabled)){
      t.skip("没有硬件 Worker WebGPU");return;
    }
    const xml='<svg xmlns="http://www.w3.org/2000/svg" width="3072" height="100"><rect width="3072" height="100" fill="lime"/></svg>';
    await page.locator("#file").setInputFiles({name:"export.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    const worker=page.workers().at(-1);
    await worker.evaluate(()=>{
      let exporting=false;
      self.exportTiles=0;
      const map=GPUBuffer.prototype.mapAsync;
      GPUBuffer.prototype.mapAsync=function(mode,...args){
        if(exporting&&mode===GPUMapMode.READ)self.exportTiles++;
        return map.call(this,mode,...args);
      };
      const png=wasm_bindgen.GpuEngine.prototype.export_png;
      wasm_bindgen.GpuEngine.prototype.export_png=async function(drawing,scale,checkpoint){
        exporting=true;
        try{
          return await png.call(this,drawing,scale,async wait=>{
            if(self.exportTiles===1&&!self.releaseExport)await new Promise(resolve=>self.releaseExport=resolve);
            const keep=await checkpoint(wait);
            if(!keep)self.exportStopped=true;
            return keep;
          });
        }finally{exporting=false;}
      };
    });
    await page.locator("#export").click();
    await page.locator("#save").click();
    await worker.evaluate(async()=>{
      const end=performance.now()+10000;
      while(!self.releaseExport){
        if(performance.now()>end)throw Error("PNG export did not yield after its first tile");
        await new Promise(resolve=>setTimeout(resolve,5));
      }
    });
    await page.locator('#exportDialog [value="cancel"]').click();
    await page.locator("#plus").click();
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="preview");
    await worker.evaluate(()=>self.releaseExport());
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    assert.deepEqual(await worker.evaluate(()=>[self.exportTiles,self.exportStopped]),[1,true]);
    assert.equal(downloads.length,0);
  }finally{await browser.close();}
});
