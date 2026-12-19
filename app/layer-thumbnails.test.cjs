const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {test}=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

test("square layer thumbnails include folded children and follow group visibility",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1100,height:780}});

    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.evaluate(()=>{
      window.generatedThumbnails=new Set();
      const make=LayerThumbnails.prototype.make;
      LayerThumbnails.prototype.make=async function(item,...args){
        const url=await make.call(this,item,...args);
        if(url)generatedThumbnails.add(item.node.a.id);
        return url;
      };
    });
    const xml='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="100" height="60">'+
      '<g id="pair"><rect id="base" x="8" y="8" width="24" height="20" fill="red"/>'+
      '<rect id="cover" x="8" y="8" width="24" height="20" fill="blue"/></g>'+
      '<path id="stroke" d="M10 48H90" stroke="#33231e" fill="none" stroke-width="4" nib:brush="sys-pen" nib:gaps=".2:.8"/></svg>';
    await page.locator("#file").setInputFiles({name:"thumbnails.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    const row=id=>page.locator('.layer-row[data-layer-id="'+id+'"]');
    const thumb=id=>row(id).locator(".layer-thumbnail");
    await page.waitForFunction(()=>["pair","stroke"].every(id=>window.generatedThumbnails.has(id)));
    assert.equal(await row("cover").count(),0);
    const dimensions=await row("stroke").evaluate(element=>{
      const preview=element.querySelector(".layer-thumbnail").getBoundingClientRect();
      const name=element.querySelector(".layer-name").getBoundingClientRect();
      const brush=element.querySelector(".layer-brush").getBoundingClientRect();
      return [preview.width,preview.height,preview.right<=name.left,name.bottom<=brush.top];
    });
    assert.deepEqual(dimensions,[34,34,true,true]);
    assert.equal(await row("pair").locator(".layer-brush").count(),0);
    const pixel=async locator=>locator.evaluate(async img=>{
      img=img.querySelector("canvas");
      const canvas=document.createElement("canvas");canvas.width=canvas.height=48;
      const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
      return [...ctx.getImageData(24,24,1,1).data];
    });
    assert.deepEqual(await pixel(thumb("pair")),[0,0,255,255]);
    // The narrow GPU thumbnail has fractional coverage at its centre.
    assert((await pixel(thumb("stroke")))[3]>=200);
    await row("pair").locator("[data-action=fold]").click();
    await row("cover").locator(".layer-thumbnail canvas").waitFor();
    await row("cover").locator("[data-action=eye]").click();
    await page.waitForFunction(()=>{
      const img=document.querySelector('[data-layer-id="pair"] .layer-thumbnail canvas');if(!img)return false;
      const c=document.createElement("canvas"),ctx=c.getContext("2d");ctx.drawImage(img,0,0);
      return ctx.getImageData(24,24,1,1).data[0]===255;
    });
    assert.deepEqual(await pixel(thumb("pair")),[255,0,0,255]);
    assert.deepEqual(await pixel(thumb("cover")),[0,0,255,255]);
  }finally{await browser.close()}
});

test("GPU thumbnails follow newly expanded rows and refresh a group edited just before folding",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1100,height:780}});
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    if(!await gpuAvailable(page)){
      if(!await page.evaluate(async()=>Boolean(await navigator.gpu?.requestAdapter()))){t.skip("没有可用 WebGPU 适配器");return}
      assert.fail(await page.locator("#toast").textContent());
    }
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    const xml='<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60">'+
      '<g id="outer"><g id="pair"><rect id="base" x="8" y="8" width="24" height="20" fill="red"/>'+
      '<rect id="cover" x="8" y="8" width="24" height="20" fill="blue"/></g></g></svg>';
    await page.locator("#file").setInputFiles({name:"nested.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    const row=id=>page.locator('.layer-row[data-layer-id="'+id+'"]');
    const fold=id=>row(id).locator('[data-action="fold"]').click();
    const waitColor=(id,rgba)=>page.waitForFunction(([id,rgba])=>{
      const image=document.querySelector('[data-layer-id="'+id+'"] .layer-thumbnail canvas');
      if(!image)return false;
      const pixel=document.createElement("canvas");pixel.width=pixel.height=1;
      const ctx=pixel.getContext("2d");
      ctx.drawImage(image,24,24,1,1,0,0,1,1);
      return ctx.getImageData(0,0,1,1).data.every((v,i)=>v===rgba[i]);
    },[id,rgba],{timeout:5000});
    const red=[255,0,0,255],blue=[0,0,255,255];
    await waitColor("outer",blue);
    assert.equal(await row("pair").count(),0);
    await page.evaluate(()=>{
      const make=LayerThumbnails.prototype.make;
      LayerThumbnails.prototype.make=function(item,kind){
        if(item.node.a.id==="pair"&&kind==="content"&&!window.thumbnailCaptureFailed){
          window.thumbnailCaptureFailed=this;
          return Promise.reject(Error("test bitmap capture failure"));
        }
        return make.call(this,item,kind);
      };
    });
    await fold("outer");
    await page.waitForFunction(()=>window.thumbnailCaptureFailed&&!window.thumbnailCaptureFailed.scheduled);
    assert.equal(await row("pair").locator(".layer-thumbnail canvas").count(),0);
    await fold("outer");
    await fold("outer");
    await waitColor("pair",blue);
    // Expand and fold in one task, before the scheduled thumbnail work can run.
    await row("pair").evaluate(el=>{
      el.querySelector('[data-action="fold"]').click();
      document.querySelector('[data-layer-id="pair"] [data-action="fold"]').click();
    });
    await fold("pair");
    await waitColor("base",red);
    await waitColor("cover",blue);
    const cached=await row("base").locator(".layer-thumbnail canvas").elementHandle();
    await row("cover").evaluate(el=>{
      el.querySelector('[data-action="eye"]').click();
      document.querySelector('[data-layer-id="outer"] [data-action="fold"]').click();
    });
    await waitColor("outer",red);
    await fold("outer");
    await waitColor("pair",red);
    await waitColor("cover",blue);
    assert.ok(await row("base").evaluate((el,old)=>el.querySelector(".layer-thumbnail canvas")===old,cached));
    assert.ok(await page.evaluate(()=>StudioGpu.enabled));
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
});
