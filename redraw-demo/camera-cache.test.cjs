const {test}=require("node:test"),assert=require("node:assert/strict");
const {chromium}=require("playwright"),path=require("node:path"),{pathToFileURL}=require("node:url");
const {launchOptions}=require("./render_png.cjs");
const geometry=path.join(__dirname,"tests/fixtures/layered-geometry.svg");
test("settled GPU viewport matches a fresh composition across files",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1100,height:750},deviceScaleFactor:1.25});
    const support=require("./tests/gpu-view.cjs");
    await support.installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await support.trackGPUFrames(page);
    for(const file of [geometry,path.join(__dirname,"tests/fixtures/brush-swatch.nibsvg")]){
      await page.locator("#file").setInputFiles(file);
      await page.waitForFunction(name=>document.getElementById("filename")?.textContent===name&&document.getElementById("view").dataset.quality==="exact",path.basename(file));
      await page.locator("#plus").click();await page.locator("#stage").press("ArrowRight");
      await page.waitForFunction(()=>document.getElementById("view").dataset.quality==="exact");
      assert.equal(await page.evaluate(async()=>{
        const {scene,copy,matrix,state}=gpuFrames.get("view");
        const fresh=await gpuCrop(scene,copy.width,copy.height,matrix,state);
        const pixels=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
        const a=pixels(copy),b=pixels(fresh);return a.every((v,i)=>v===b[i]);
      }),true);
    }
  }finally{await browser.close();}
});
test("moving detail replaces the transparent part of the overview on a physical pixel boundary",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:800,height:500},deviceScaleFactor:1.25});

    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.evaluate(()=>{
      const fixture=document.createElement("div");
      fixture.id="transparency-fixture";
      fixture.style.cssText="position:fixed;inset:0 auto auto 0;width:120px;height:40px;background:white;z-index:1000";
      const visible=document.createElement("canvas");
      visible.width=150;visible.height=50;visible.style.width="120px";visible.style.height="40px";
      const motion=document.getElementById("motion").cloneNode(true);
      fixture.append(visible,motion);document.body.append(fixture);
      const v={s:1,w:150,h:50,x:0,y:0};
      function surface(w,x,fill){
        const image=document.createElement("canvas");image.width=w;image.height=50;
        const ctx=image.getContext("2d");ctx.fillStyle=fill;ctx.fillRect(0,0,w,50);
        return {s:1,w,h:50,x,y:0,image};
      }
      const full=surface(150,0,"red"),detail=surface(60,-35.25,"rgba(0,0,255,.5)");
      detail.image.getContext("2d").clearRect(20,0,20,50);
      motion.children[0].replaceChildren(full.image);motion.children[1].replaceChildren(detail.image);
      motion.hidden=false;CameraPreview.showMotion(motion,full,detail,v,.8,.8);
    });
    const screenshot=await page.locator("#transparency-fixture").screenshot({scale:"device"});
    const colors=await page.evaluate(async base64=>{
      const img=new Image();img.src="data:image/png;base64,"+base64;await img.decode();
      const c=document.createElement("canvas");c.width=img.width;c.height=img.height;
      const ctx=c.getContext("2d");ctx.drawImage(img,0,0);
      return [12,44,65,110].map(x=>[...ctx.getImageData(x,15,1,1).data]);
    },screenshot.toString("base64"));
    assert.deepEqual(colors[0],[255,0,0,255]);
    assert(colors[1][0]>=126&&colors[1][0]<=128&&colors[1][1]===colors[1][0]&&colors[1][2]===255);
    assert.deepEqual(colors[2],[255,255,255,255]);assert.deepEqual(colors[3],colors[0]);
  }finally{await browser.close()}
});
test("a captured drag can pause and resume using mounted pixels until the final pointer is released",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1100,height:760},deviceScaleFactor:1.25});

    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.locator("#file").setInputFiles(geometry);
    await page.waitForFunction(name=>document.querySelector("#filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",path.basename(geometry));
    await page.locator("#zoom").click();
    for(let i=0;i<4;i++)await page.locator("#plus").click();
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    await page.evaluate(()=>{
      const watch=window.heldDrag={copies:0,jobs:0,worker:0,active:false};
      const stage=document.getElementById("stage");
      stage.addEventListener("pointerdown",()=>watch.active=true,{capture:true});
      stage.addEventListener("pointerup",()=>watch.active=false,{capture:true});
      const copy=CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage=function(...args){
        // Filling a newly exposed cache strip is expected. The mounted full viewport and
        // overview must still follow the drag by transform, without a per-input copy.
        if(watch.active&&(this.canvas.id==="view"||this.canvas.parentElement===document.querySelector("#motion").firstElementChild))watch.copies++;
        return copy.apply(this,args);
      };
      const paint=StudioGpu.paint;
      StudioGpu.paint=function(...args){
        if(watch.active&&args[1].id==="view")watch.jobs++;
        return paint(...args);
      };
    });
    const box=await page.locator("#stage").boundingBox(),x=box.x+box.width*.5,y=box.y+box.height*.5;
    await page.mouse.move(x,y);await page.mouse.down();
    await page.mouse.move(x+38,y+18);
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="preview");
    const pose=()=>page.evaluate(()=>[...document.querySelectorAll("#motion canvas")]
      .filter(c=>!c.hidden&&!c.parentElement.hidden).map(c=>c.style.transform).join("|"));
    const beforePause=await pose();assert(beforePause);
    await page.waitForTimeout(430);
    assert.equal(await page.locator("#view").getAttribute("data-quality"),"preview");
    await page.mouse.move(x+90,y+45);
    await page.waitForFunction(old=>[...document.querySelectorAll("#motion canvas")]
      .filter(c=>!c.hidden&&!c.parentElement.hidden).map(c=>c.style.transform).join("|")!==old,beforePause);
    await page.mouse.up();
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    assert.deepEqual(await page.evaluate(()=>heldDrag),{copies:0,jobs:0,worker:0,active:false});
  }finally{await browser.close()}
});
