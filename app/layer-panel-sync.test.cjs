const {gpuAvailable}=require("./tests/gpu-view.cjs");
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {readFile}=require("node:fs/promises");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./render_png.cjs");

const svg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100">'+
  '<rect id="back" width="160" height="100" fill="lime"/>'+
  '<g id="outer" visibility="hidden"><g id="stack">'+
  '<rect id="red" data-paint-role="ink" x="56" y="30" width="48" height="40" fill="red"/>'+
  '<rect id="blue" data-paint-role="color" x="56" y="30" width="48" height="40" fill="blue"/>'+
  '</g></g></svg>';
const R=[255,0,0,255],B=[0,0,255,255],G=[0,255,0,255],clear=[0,0,0,0];
const paper=[248,247,243,255],navBackground=[232,232,224,255];
const row=(p,id)=>p.locator('.layer-row[data-layer-id="'+id+'"]');
const action=(p,id,kind)=>row(p,id).locator('[data-action="'+kind+'"]');

async function openStudio(page,backend,t){
  await page.addInitScript(b=>localStorage.setItem("nibelle-renderer",b),backend);
  await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
  if(await gpuAvailable(page))return true;
  const hardware=await page.evaluate(async()=>{const a=await navigator.gpu?.requestAdapter();return a&&!a.info?.isFallbackAdapter&&!a.isFallbackAdapter});
  if(backend==="gpu"&&!hardware){t.skip("没有硬件 WebGPU 适配器");return false}
  assert.fail(await page.locator("#toast").textContent());
}

async function drag(p,id,to,above,beforeDrop){
  const grip=action(p,id,"grip"),target=row(p,to);
  await target.scrollIntoViewIfNeeded();
  const a=await grip.boundingBox(),b=await target.boundingBox();
  await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();
  await p.mouse.move(b.x+b.width*.6,b.y+b.height*(above ? .2 : .8),{steps:8});
  if(beforeDrop)await beforeDrop();
  await p.mouse.up();
}

async function sample(p,thumbIds){
  await p.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact");
  await p.locator("#export").click();const download=p.waitForEvent("download");await p.locator("#save").click();
  const png=await readFile(await(await download).path());
  await p.waitForFunction(()=>document.querySelector("#exportDialog").open===false);
  await p.waitForFunction(()=>!window.testThumbnails.scheduled);
  const screen=await p.screenshot();
  return p.evaluate(async ({screen,png,thumbIds})=>{
    async function decode(s){
      const img=await createImageBitmap(new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))]));
      const canvas=document.createElement("canvas");canvas.width=img.width;canvas.height=img.height;
      const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);img.close();return ctx;
    }
    const shot=await decode(screen),exported=await decode(png);
    const at=(ctx,x,y)=>[...ctx.getImageData(Math.floor(x),Math.floor(y),1,1).data];
    const samples=ctx=>[at(ctx,80,50),at(ctx,24,16)];
    const projected=id=>{
      const b=document.querySelector(id).getBoundingClientRect();
      return [[80,50],[24,16]].map(([x,y])=>at(shot,b.x+b.width*x/160,b.y+b.height*y/100));
    };
    const thumbs={};
    for(const id of thumbIds){
      const host=document.querySelector('[data-layer-id="'+id+'"] .layer-thumbnail');
      const source=host?.tagName==="IMG"&&host.hasAttribute("src")?host:host?.querySelector("canvas");
      if(!source){thumbs[id]=null;continue}
      if(source.tagName==="IMG")await source.decode();
      const c=document.createElement("canvas");c.width=c.height=1;
      const ctx=c.getContext("2d");ctx.drawImage(source,24,24,1,1,0,0,1,1);
      thumbs[id]=at(ctx,0,0);
    }
    return {stage:projected("#paper"),nav:projected("#mini"),png:samples(exported),thumbs};
  },{screen:screen.toString("base64"),png:png.toString("base64"),thumbIds});
}

for(const backend of ["gpu"]){
  test(backend+" sidebar resize reuses navigator pixels until the final size is known",async t=>{
    const browser=await chromium.launch(launchOptions());
    try{
      const p=await browser.newPage({viewport:{width:1280,height:850},deviceScaleFactor:1});
      if(!await openStudio(p,backend,t))return;
      const source='<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100"/></svg>';
      await p.locator("#file").setInputFiles({name:"wide.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
      await p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
      const mini=p.locator("#mini"),original=await mini.evaluate(c=>c.width);
      await p.evaluate(()=>{
        window.navPaints=0;
        const target=CanvasRenderingContext2D.prototype,original=target.drawImage;
        target.drawImage=function(...args){
          if(this.canvas.id==="mini")window.navPaints++;
          return original.apply(this,args);
        };
      });
      const handle=await p.locator("#sidebarResize").boundingBox(),x=handle.x+3,y=handle.y+40;
      await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x-100,y,{steps:8});
      await p.waitForFunction(initial=>document.querySelector("#mini").clientWidth>initial,original);
      assert.equal(await mini.evaluate(c=>c.width),original);
      assert.equal(await p.evaluate(()=>window.navPaints),0);
      if(backend==="canvas")await p.evaluate(()=>window.dispatchEvent(new Event("blur")));
      await p.mouse.up();
      await p.waitForFunction(()=>{
        const mini=document.querySelector("#mini"),view=document.querySelector("#view");
        return mini.width===mini.clientWidth&&view.dataset.quality==="exact"&&view.width===document.querySelector("#stage").clientWidth;
      });
      assert.equal(await p.evaluate(()=>window.navPaints),1);
      const before=await mini.evaluate(c=>c.offsetLeft);
      await p.locator("#sidebarResize").press("ArrowLeft");
      await p.waitForFunction(left=>document.querySelector("#mini").offsetLeft>left,before);
      assert.equal(await p.evaluate(()=>window.navPaints),1,"recentering alone must not repaint the document");
    }finally{await browser.close()}
  });

  test(backend+" export rejects oversized output and a closed dialog cannot finish a later export",async t=>{
    const browser=await chromium.launch(launchOptions());
    try{
      const p=await browser.newPage({acceptDownloads:true});
      if(!await openStudio(p,backend,t))return;
      const data='<svg xmlns="http://www.w3.org/2000/svg" width="4200" height="40"><rect width="4200" height="40" fill="red"/></svg>';
      await p.locator("#file").setInputFiles({name:"wide.svg",mimeType:"image/svg+xml",buffer:Buffer.from(data)});
      await p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
      await p.locator("#export").click();await p.locator("#ratio").selectOption("4");
      assert.ok(await p.locator("#save").isDisabled());
      assert.match(await p.locator("#outputDims").innerText(),/上限/);
      await p.locator("#ratio").selectOption("1");
      const downloads=[];p.on("download",d=>downloads.push(d.suggestedFilename()));
      // Hold an actual encoded result until the user has closed and reopened the dialog.
      await p.evaluate(mode=>{
        if(mode==="gpu"){
          const encode=StudioGpu.png;
          StudioGpu.png=async(...args)=>{
            StudioGpu.png=encode;
            const blob=await encode(...args);
            await new Promise(resolve=>{window.finishOldExport=resolve});
            return blob;
          };
        }else{
          const encode=HTMLCanvasElement.prototype.toBlob;
          HTMLCanvasElement.prototype.toBlob=function(callback,...args){
            HTMLCanvasElement.prototype.toBlob=encode;
            encode.call(this,blob=>{window.finishOldExport=()=>callback(blob)},...args);
          };
        }
      },backend);
      await p.locator("#save").click();await p.waitForFunction(()=>!!window.finishOldExport);
      await p.locator('#exportDialog [value="cancel"]').click();
      await p.locator("#export").click();await p.locator("#ratio").selectOption("2");
      await p.evaluate(async()=>{window.finishOldExport();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
      assert.ok(await p.locator("#exportDialog").isVisible());assert.ok(await p.locator("#save").isEnabled());
      assert.deepEqual(downloads,[]);
      const done=p.waitForEvent("download");await p.locator("#save").click();
      assert.equal((await done).suggestedFilename(),"wide@2x.png");
      assert.ok(await p.evaluate(()=>StudioGpu.enabled));
    }finally{await browser.close()}
  });

  test(backend+" layer edits agree across the stage, navigator, saved PNG and intrinsic thumbnails",async t=>{
    const browser=await chromium.launch(launchOptions());
    try{
      const p=await browser.newPage({viewport:{width:1260,height:900},deviceScaleFactor:1,acceptDownloads:true});
      if(!await openStudio(p,backend,t))return;
      const errors=[];p.on("pageerror",e=>errors.push(e.message));
      await p.evaluate(()=>{
        const connect=LayerThumbnails.prototype.connect;
        LayerThumbnails.prototype.connect=function(...args){window.testThumbnails=this;return connect.apply(this,args)};
      });
      await p.locator("#file").setInputFiles({name:"panel-sync.svg",mimeType:"image/svg+xml",buffer:Buffer.from(svg)});
      await p.locator("#grid").click();
      const fold=id=>action(p,id,"fold").click(),eye=id=>action(p,id,"eye").click();
      const solo=id=>action(p,id,"eye").click({modifiers:["Alt"]});
      async function check(label,center,corner,thumbs){
        const got=await sample(p,Object.keys(thumbs)),expected={
          stage:[center,corner].map(c=>c===clear?paper:c),nav:[center,corner].map(c=>c===clear?navBackground:c),
          png:[center,corner],thumbs
        };
        assert.deepEqual(got,expected,label);
      }
      await check("authored hidden parent",G,G,{back:G,outer:B});
      await p.locator('#paintRoles [data-role="color"]').click();
      await check("untagged background follows the color filter",clear,clear,{back:G,outer:B});
      await p.locator('#paintRoles [data-role="color"]').click();
      assert.ok(await p.locator("#resetLayers").isDisabled());
      await eye("outer");await check("show group",B,G,{outer:B});
      await solo("back");await fold("outer");
      await check("first expand during solo",G,G,{outer:B,stack:B});
      await fold("stack");await action(p,"red","select").click();
      await check("switch solo to leaf",R,clear,{outer:B,stack:B,red:R,blue:B});
      await p.locator("#soloLayer").click();
      await check("leave solo",B,G,{outer:B,stack:B});
      await eye("blue");await check("hide leaf",R,G,{outer:R,stack:R,red:R,blue:B});
      await eye("blue");
      await p.locator('#paintRoles [data-role="ink"]').click();
      await drag(p,"red","blue",true,async()=>{
        await p.locator("#layerTree").evaluate(tree=>tree.dispatchEvent(new PointerEvent("pointercancel",{bubbles:true,pointerId:4711})));
        assert.ok(await p.locator("body").evaluate(el=>el.classList.contains("lp-reordering")));
      });
      assert.deepEqual(await row(p,"stack").evaluate(e=>[...e.parentElement.querySelectorAll(":scope > ul > li > .layer-row")].map(r=>r.dataset.layerId)),["red","blue"]);
      await check("drag under a role filter",B,G,{outer:R,stack:R});
      await p.locator('#paintRoles [data-role="ink"]').click();
      await check("drag nested siblings",R,G,{outer:R,stack:R,red:R,blue:B});
      await drag(p,"blue","red",true,async()=>p.evaluate(()=>window.dispatchEvent(new Event("blur"))));
      await check("blur cancels a drag",R,G,{stack:R});
      await solo("outer");await check("solo reordered group",R,clear,{outer:R,stack:R});
      await action(p,"blue","grip").press("Alt+ArrowUp");
      assert.equal(await p.locator("#soloLayer").getAttribute("aria-pressed"),"true");
      assert.equal(await row(p,"outer").getAttribute("aria-selected"),"true");
      await check("reorder a child while its parent is soloed",B,clear,{outer:B,stack:B});
      await action(p,"blue","grip").press("Alt+ArrowDown");
      await p.locator("#soloLayer").click();
      await drag(p,"back","outer",true);
      await check("drag root siblings",G,G,{outer:R,back:G});
      await drag(p,"back","outer",false);
      await check("drop below an expanded sibling",R,G,{outer:R,back:G});
      await p.evaluate(()=>{
        for(const id of ["back","red"])document.querySelector('[data-layer-id="'+id+'"] [data-action="eye"]').click();
      });
      await check("two eye changes in one frame",B,clear,{outer:B,stack:B,red:R,back:G});
      await p.locator("#resetLayers").click();
      await check("reset authored visibility and order",G,G,{outer:B,back:G});
      assert.ok(await p.locator("#resetLayers").isDisabled());
      assert.ok(await p.evaluate(()=>StudioGpu.enabled));
      assert.deepEqual(errors,[]);
    }finally{await browser.close()}
  });
}

test("GPU overview stays aligned after a sidebar resize and layer edit during navigation",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1260,height:900},deviceScaleFactor:1});
    if(!await openStudio(p,"gpu",t))return;
    const source='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="100">'+
      '<rect width="480" height="100" fill="lime"/><rect x="240" width="240" height="100" fill="blue"/>'+
      '<rect id="marker" width="5" height="5"/></svg>';
    await p.locator("#file").setInputFiles({name:"wide.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    await p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    await p.locator("#sidebarResize").press("End");await p.locator("#zoom").click();
    await p.waitForFunction(()=>document.querySelector("#zoom").textContent==="100%"&&document.querySelector("#view").dataset.quality==="exact");
    const stage=await p.locator("#stage").boundingBox();
    await p.mouse.move(stage.x+50,stage.y+40);await p.mouse.down();await p.mouse.move(stage.x+54,stage.y+44);
    await p.evaluate(()=>{
      document.querySelector('[data-layer-id="marker"] [data-action="eye"]').click();
      document.querySelector("#plus").click();
    });
    await p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="preview"&&document.querySelector("#motion").lastElementChild.hidden);
    const clip=await p.locator("#paper").evaluate(el=>{
      const r=el.getBoundingClientRect();return {x:Math.floor(r.x+r.width*.6),y:Math.floor(r.y+r.height*.5),width:1,height:1};
    });
    const pixel=async()=>{
      const shot=await p.screenshot({clip});
      return p.evaluate(async b64=>{
        const img=await createImageBitmap(new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))]));
        const c=document.createElement("canvas");c.width=c.height=1;const ctx=c.getContext("2d");
        ctx.drawImage(img,0,0);img.close();return [...ctx.getImageData(0,0,1,1).data];
      },shot.toString("base64"));
    };
    assert.deepEqual(await pixel(),B,"moving overview");
    await p.mouse.up();await p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    assert.deepEqual(await pixel(),B,"settled viewport");
    assert.ok(await p.evaluate(()=>StudioGpu.enabled));
  }finally{await browser.close()}
});
