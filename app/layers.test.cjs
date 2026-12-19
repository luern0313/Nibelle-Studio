const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

const row=(page,id)=>page.locator('.layer-row[data-layer-id="'+id+'"]');
const action=(page,id,kind)=>row(page,id).locator('[data-action="'+kind+'"]');
async function expectColor(page,color){
  await page.waitForFunction(wanted=>{
    if(document.getElementById("view").dataset.quality!=="exact")return false;
    return ["view","mini"].every(id=>{
      const c=gpuFrames.get(id)?.copy;if(!c)return false;const pixel=c.getContext("2d").getImageData(c.width>>1,c.height>>1,1,1).data;
      return wanted.every((v,i)=>pixel[i]===v);
    });
  },color);
}
async function drag(page,id,other,above){
  const h=await action(page,id,"grip").boundingBox(),t=await row(page,other).boundingBox();
  await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();
  await page.mouse.move(t.x+t.width*.65,t.y+t.height*(above ? .20 : .80),{steps:8});
  await page.mouse.up();
}
test("layer stack controls the preview, navigator, worker scene and exported PNG",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1260,height:850}});
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await require("./tests/gpu-view.cjs").trackGPUFrames(page);
    const source='<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><defs><clipPath id="cut"><rect width="64" height="64"/></clipPath></defs><g id="base" aria-label="底色"><rect id="red" width="64" height="64" fill="red"/></g><g id="top" aria-label="色组" clip-path="url(#cut)"><rect id="blue" width="64" height="64" fill="blue"/><rect id="green" width="64" height="64" fill="lime" style="display:none"/></g></svg>';
    await page.locator("#file").setInputFiles({name:"layers.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    const red=[255,0,0,255],blue=[0,0,255,255],green=[0,255,0,255],blank=[0,0,0,0];
    await expectColor(page,blue);
    assert.deepEqual(await page.locator("#layerTree>li>.layer-row").evaluateAll(es=>es.map(e=>e.dataset.layerId)),["top","base"]);
    assert.equal(await row(page,"cut").count(),0);
    const top=row(page,"top");
    await action(page,"top","select").click();
    assert.equal(await top.getAttribute("aria-expanded"),"false");
    await action(page,"top","select").dblclick();
    assert.equal(await top.getAttribute("aria-expanded"),"true");
    assert.equal(await row(page,"blue").isVisible(),true);
    assert.ok(await top.evaluate(el=>el===document.activeElement));
    await action(page,"top","mask-preview").dblclick();
    assert.equal(await top.getAttribute("aria-expanded"),"true");
    await top.locator(".layer-thumbnail").dblclick();
    assert.equal(await top.getAttribute("aria-expanded"),"false");
    assert.equal(await row(page,"blue").count(),0);
    await page.getByRole("button",{name:"查找图层"}).click();
    await page.getByRole("searchbox").fill("blue");
    assert.equal(await top.getAttribute("aria-expanded"),"true");
    await action(page,"top","select").dblclick();
    assert.equal(await row(page,"blue").count(),0);
    await action(page,"top","select").dblclick();
    assert.equal(await row(page,"blue").isVisible(),true);
    await page.getByRole("searchbox").press("Escape");
    assert.equal(await top.getAttribute("aria-expanded"),"false");
    await action(page,"top","fold").click();await action(page,"green","eye").click();await expectColor(page,green);
    // A source can be outside the thumbnail subtree and hidden in the composition.
    const overrides=await page.evaluate(()=>{
      const stack=LayerStack.forScene(gpuFrames.get("view").scene);
      const state=thumb=>JSON.parse(stack.renderState(thumb));
      const base=stack.root.children[0];
      return [state(),state(base)].map(s=>[s.dependencyVisible,s.dependencyHidden]);
    });
    assert.deepEqual(overrides,[[["@/1/1"],[]],[["@/1/1"],[]]]);
    await action(page,"blue","eye").click();await action(page,"top","eye").click();await expectColor(page,red);
    await action(page,"top","eye").click();await expectColor(page,green);
    assert.equal(await action(page,"blue","eye").getAttribute("aria-pressed"),"false");
    await action(page,"green","eye").click();await expectColor(page,red);
    await action(page,"base","eye").click();await expectColor(page,blank);
    await action(page,"blue","eye").click({modifiers:["Alt"]});await expectColor(page,blue);
    await page.locator("#soloLayer").click();await expectColor(page,blank);
    await page.locator("#resetLayers").click();await expectColor(page,blue);
    await action(page,"top","fold").click();assert.equal(await row(page,"green").count(),0);
    await drag(page,"base","top",true);await expectColor(page,red);
    await page.locator("#export").click();
    const wait=page.waitForEvent("download");await page.locator("#save").click();
    const png=fs.readFileSync(await (await wait).path()).toString("base64");
    const pixel=await page.evaluate(async s=>{
      const im=new Image();im.src="data:image/png;base64,"+s;await im.decode();
      const c=document.createElement("canvas"),ctx=c.getContext("2d");ctx.drawImage(im,0,0);
      return [...ctx.getImageData(32,32,1,1).data];
    },png);assert.deepEqual(pixel,red);
    await action(page,"base","grip").press("Alt+ArrowDown");await expectColor(page,blue);
    await action(page,"top","fold").click();await action(page,"green","eye").click();await expectColor(page,green);
    await drag(page,"blue","green",true);await expectColor(page,blue);
    await page.locator("#plus").click();
    await page.waitForFunction(()=>gpuFrames.has("view")&&document.querySelector("#view").dataset.quality==="exact");
    assert.deepEqual(await page.evaluate(async()=>{
      const f=gpuFrames.get("view");const c=await gpuImage(f.scene,1,f.state);return [...c.getContext("2d").getImageData(32,32,1,1).data];
    }),blue);
    await page.locator("#file").setInputFiles({name:"again.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    await page.waitForFunction(()=>document.querySelector("#filename")?.textContent==="again.svg");
    await expectColor(page,blue);assert.equal(await page.locator("#resetLayers").isDisabled(),true);
  }finally{await browser.close()}
});

test("paint role toggles and group solo update the viewport and navigator",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:820}});
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await require("./tests/gpu-view.cjs").trackGPUFrames(page);
    await page.locator("#file").setInputFiles(path.join(__dirname,"tests/fixtures/layered-geometry.svg"));
    const light=[255,192,64,255],ink=[32,48,64,255],color=[64,128,192,255];
    await expectColor(page,light);
    assert.equal(await row(page,"diagram").getAttribute("aria-expanded"),"true");
    assert(await row(page,"lines").isVisible());
    assert.equal(await page.locator("#paintRoles button").count(),3);
    for(const [role,underneath] of [["light",ink],["ink",color],["color",[0,0,0,0]]]){
      await page.locator('#paintRoles [data-role="'+role+'"]').click();
      await expectColor(page,underneath);
    }
    await page.locator("#resetLayers").click();await expectColor(page,light);
    await action(page,"markers","select").click();await page.locator("#soloLayer").click();
    await page.waitForFunction(()=>{
      const c=gpuFrames.get("mini").copy,ctx=c.getContext("2d");
      // The axis left of the marker sits over the plate. Both disappear in solo.
      return ctx.getImageData(c.width>>2,c.height>>1,1,1).data[3]===0;
    });
    await expectColor(page,light);
    await page.locator("#infoTab").click();assert.equal(await page.locator("#dims").isVisible(),true);
    await page.locator("#layerTab").click();assert.equal(await page.locator("#soloLayer").getAttribute("aria-pressed"),"true");
  }finally{await browser.close()}
});

test("editing inside a softened group invalidates its combined pigment and restores matching camera snapshots",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1000,height:730}});
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await require("./tests/gpu-view.cjs").trackGPUFrames(page);
    const source='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="100" height="100"><g id="soft" nib:edgeBlur="1.2" data-layer-open="true"><rect id="red" width="100" height="100" fill="red"/><rect id="blue" x="10" y="10" width="80" height="80" fill="blue"/></g><rect id="green" x="20" y="20" width="60" height="60" fill="lime" display="none"/></svg>';
    await page.locator("#file").setInputFiles({name:"blur-layers.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    const blue=[0,0,255,255],red=[255,0,0,255],green=[0,255,0,255],empty=[0,0,0,0];
    await expectColor(page,blue);
    const original=await page.locator("#view").elementHandle();
    await action(page,"blue","eye").click();await expectColor(page,red);
    await action(page,"blue","eye").click();await expectColor(page,blue);
    assert(await original.evaluate(canvas=>canvas===document.querySelector("#view")));
    await action(page,"soft","eye").click();await expectColor(page,empty);
    await action(page,"red","grip").press("Alt+ArrowUp");
    await action(page,"soft","eye").click();await expectColor(page,red);
    await action(page,"green","eye").click();await expectColor(page,green);
    await page.evaluate(()=>{
      for(const id of ["red","blue","green"])document.querySelector('[data-layer-id="'+id+'"] [data-action="eye"]').click();
    });
    await expectColor(page,empty);
    await page.locator("#resetLayers").click();await expectColor(page,blue);
    await original.dispose();
  }finally{await browser.close()}
});
