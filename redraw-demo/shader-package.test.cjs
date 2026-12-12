"use strict";
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const {sample,native,shaderWorkdir,multiShaderPackage}=require("./tests/shader-study.cjs");
const {comparePng,readPng,savePng}=require("./tests/studio-png.cjs");

test("Studio opens a shader package, previews its bindings and exports the current GPU frame",async t=>{
  const dir=shaderWorkdir(t);
  const art=path.join(dir,"study.nibsvg");
  native("pack","--draft",sample,"--out",art);
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:780},acceptDownloads:true});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(page),await page.locator("#toast").textContent());
    await page.locator("#file").setInputFiles(art);
    const ready=()=>page.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact",null,{timeout:15000});
    try{await ready()}catch(e){throw Error("打开失败 "+await page.locator("#toast").textContent()+" "+errors.join("\n"));}
    async function save(name){
      const file=path.join(dir,name);
      await savePng(page,file);
      return file;
    }
    const baseline=fs.readFileSync(await save("web.png"));
    const bind=id=>page.locator('[data-binding="'+id+'"]');
    const info=JSON.parse(native("inspect",art,"--resources","--json"));
    for(const b of info.bindings){
      if(b.slot==="texture"&&b.owner==="stroke"){
        // This texture belongs to the brush preset. Only a per-stroke override gets a row.
        assert.equal(await page.locator('[data-layer-id="stroke"] .lpA-brush').textContent(),"fine-ink");
        assert.equal(await bind(b.address).count(),0);
        continue;
      }
      if(!await bind(b.address).count())await page.locator('[data-layer-id="'+b.owner+'"] [data-action="fold"]').click();
      assert.equal(await bind(b.address).getAttribute("aria-pressed"),"true");
      await bind(b.address).click();await ready();
      const off=await save("bypass.png");assert.ok(!fs.readFileSync(off).equals(baseline),b.address);
      await bind(b.address).click();await ready();
    }
    const jump=page.locator(".shader-source[title=behind]");assert.match(await jump.textContent(),/底纸与糖果/);await jump.click();
    assert.deepEqual(fs.readFileSync(await save("restored.png")),baseline);
    await page.reload();await ready();
    assert.equal(await page.locator("#filename").textContent(),"study.nibsvg");
    const inactive=path.join(dir,"inactive");
    fs.cpSync(sample,inactive,{recursive:true});
    const source=path.join(inactive,"scene.svg");
    fs.writeFileSync(source,fs.readFileSync(source,"utf8").replace('id="warm-use" ref=','id="warm-use" enabled="false" ref='));
    const optional=path.join(dir,"optional.nibsvg");
    native("pack","--draft",inactive,"--out",optional);
    await page.locator("#file").setInputFiles(optional);
    await page.waitForFunction(()=>document.querySelector("#filename")?.textContent==="optional.nibsvg");
    await page.locator(".lpA-root [data-act=fold]").click();
    assert.equal(await bind("sheet@effect:warm-use").getAttribute("aria-pressed"),"false");
    await bind("sheet@effect:warm-use").click();await ready();
    assert.deepEqual(fs.readFileSync(await save("enabled.png")),baseline);
    const defaults=path.join(dir,"defaults.nibsvg");
    fs.writeFileSync(source,fs.readFileSync(source,"utf8")
      .replace('<nib:set name="strength" value="0.34"/>',"")
      .replace('nib:brush="fine-ink"','nib:brush="fine-ink" nib:texture="#dry"')
      .replace('id="register" builtin="rgb-split@1"','id="register" builtin="gaussian-blur@1"'));
    native("pack","--draft",inactive,"--out",defaults);
    await page.locator("#file").setInputFiles(defaults);
    await page.waitForFunction(()=>document.querySelector("#filename")?.textContent==="defaults.nibsvg");
    await page.locator('[data-layer-id="rose"] [data-action="fold"]').click();
    for(const [address,key,value] of [["rose@material","strength","0.22"],["bonbons@effect:register-use","sigma","1"]]){
      await page.mouse.move(0,0);
      await bind(address).scrollIntoViewIfNeeded();
      await bind(address).hover();
      const card=page.locator("#floatCard");
      await card.locator(".lp-desc-address",{hasText:address}).waitFor({state:"visible",timeout:6000});
      const param=card.locator(".lp-desc-row.is-default").filter({has:page.locator("dt code",{hasText:key})});
      assert.equal(await param.locator(".lp-num").textContent(),value);
      assert.equal(await param.locator(".lp-default").textContent(),"默认");
    }
    await page.locator('[data-layer-id="stroke"] [data-action="fold"]').click();
    const texture=bind("stroke@texture");
    assert.equal(await texture.getAttribute("aria-pressed"),"true");
    const textured=fs.readFileSync(await save("textured.png"));
    await texture.click();await ready();
    assert.notDeepEqual(fs.readFileSync(await save("texture-off.png")),textured);
    await texture.click();await ready();
    assert.deepEqual(fs.readFileSync(await save("texture-restored.png")),textured);
    assert.deepEqual(errors,[]);
    const offline=await browser.newPage();
    await offline.addInitScript(()=>Object.defineProperty(navigator,"gpu",{value:undefined}));
    await offline.goto(page.url());
    await offline.locator("#file").setInputFiles(art);
    await offline.waitForFunction(()=>document.querySelector("#toast").textContent.includes("GPU"));
    assert.equal(await offline.locator("#export").isDisabled(),true);
  }finally{await browser.close();}
});

test("多 Shader 样包逐处切换六个额外挂载，Studio 导出与原生 GPU 一致", async t => {
  const art = multiShaderPackage(t);
  const dir = path.dirname(art);
  const baseline = path.join(dir, "baseline.png");
  const expected = path.join(dir, "native.png");
  const output = path.join(dir, "studio.png");
  const browser = await chromium.launch(launchOptions());
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    await page.goto(pathToFileURL(path.join(__dirname, "studio.html")).href);
    await page.locator("#file").setInputFiles(art);
    const ready = () => page.waitForFunction(name =>
      document.querySelector("#filename")?.textContent === name &&
      document.querySelector("#view").dataset.quality === "exact", path.basename(art));
    await ready();
    native("render", art, "--out", expected);
    await savePng(page, baseline);
    comparePng(baseline, expected, "多挂载初始画面", 1);
    const baselinePixels = readPng(baseline).data;
    for (const [address, enabled] of [
      ["bonbons@material", true],
      ["bonbons@effect:soften-use", true],
      ["bonbons@effect:screen-use", false],
      ["wall@effect:split-use", true],
      ["stroke@effect:jitter-use", true],
      ["sheet@effect:halftone-use", false],
    ]) {
      const button = page.locator(`[data-binding="${address}"]`);
      const owner = address.split("@")[0];
      if (await button.count() === 0) {
        const row = owner === "sheet" ? ".lpA-root" : `[data-layer-id="${owner}"]`;
        await page.locator(row + ' [data-act="fold"]').click();
      }
      assert.equal(await button.getAttribute("aria-pressed"), String(enabled), address);
      await button.click();
      await ready();
      native("render", art, enabled ? "--bypass" : "--enable", address, "--out", expected);
      await savePng(page, output);
      comparePng(output, expected, address, 1);
      assert.ok(!readPng(output).data.equals(baselinePixels), address);
      await button.click();
      await ready();
      await savePng(page, output);
      comparePng(output, baseline, "还原 " + address);
    }
  } finally {
    await browser.close();
  }
});


test("正式图层行、参数卡、聚焦和触屏长按使用同一个挂载地址",async t=>{
  const art=multiShaderPackage(t);
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1120,height:800},hasTouch:true});
    page.setDefaultTimeout(9000);
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.equal(await page.locator(".scheme-switch,.fi-dialog,.fi-open").count(),0);
    await page.evaluate(()=>{
      const preview=StudioGpu.bindingPreview;
      window.testBitmaps=[];
      StudioGpu.bindingPreview=async(...args)=>{
        const bitmap=await preview(...args);testBitmaps.push(bitmap);return bitmap;
      };
    });
    await page.locator("#file").setInputFiles(art);
    const group=page.locator('[data-layer-id="bonbons"]'),rose=page.locator('[data-layer-id="rose"]');
    assert.equal((await group.boundingBox()).height,44);
    assert.equal(await group.locator(".lpA-overflow").textContent(),"+3");
    if(await group.getAttribute("aria-expanded")==="false")await group.press("ArrowRight");
    const stack=group.locator("xpath=following-sibling::ul[1]");
    assert.deepEqual(await stack.locator("[data-binding]").evaluateAll(es=>es.map(e=>e.dataset.binding)),[
      "bonbons@material","bonbons@effect:register-use","bonbons@effect:soften-use","bonbons@effect:screen-use"
    ]);
    const blur=stack.locator('[data-binding="bonbons@effect:soften-use"]'),card=page.locator("#floatCard");
    await blur.hover();await card.waitFor({state:"visible"});
    assert.match(await card.innerText(),/sigma/);
    assert.equal(await card.locator(".lp-default").count(),0,"内置 sigma 的实例显式值");
    assert.ok((await card.boundingBox()).x<(await page.locator("#aside").boundingBox()).x);
    await page.waitForFunction(()=>{
      const c=document.querySelector("#floatCard canvas");
      return c&&c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(x=>x);
    });
    await blur.click();
    assert.equal(await blur.getAttribute("aria-pressed"),"false");
    assert.ok(await blur.evaluate(b=>b===document.activeElement));
    await page.keyboard.press("Space");
    assert.equal(await blur.getAttribute("aria-pressed"),"true");
    await page.keyboard.press("Escape");await card.waitFor({state:"hidden"});
    await page.mouse.move(0,0);
    await rose.press("ArrowRight");
    const material=page.locator('[data-binding="rose@material"]');
    // Finish scrolling before testing keyboard focus. Scrolling dismisses parameter cards.
    await material.scrollIntoViewIfNeeded();
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    await rose.locator('[data-action="grip"]').press("Tab");
    assert.equal(await material.evaluate(node=>node.matches(":focus-visible")),true);
    await card.waitFor({state:"visible"});
    assert.equal(await material.getAttribute("aria-describedby"),"floatCard");
    assert.match(await card.innerText(),/candies\.wgsl › sugar\(\)/);
    assert.match(await card.innerText(),/0\.34/);
    const paramLayout=await card.evaluate(c=>[c.querySelectorAll(".lp-pv-range").length,c.querySelectorAll(".lp-default").length]);
    const size=loc=>loc.evaluate(e=>getComputedStyle(e).fontSize);
    assert.deepEqual(await Promise.all([size(rose.locator(".lpA-name")),size(card.locator("dd").first()),
      size(card.locator(".lp-desc-code code").first())]),["12px","11px","10px"]);
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:480,height:750});
    await page.locator("#aside").waitFor({state:"hidden"});
    await page.locator("#info").click();
    await material.scrollIntoViewIfNeeded();
    const b=await material.boundingBox(),point={x:b.x+b.width/2,y:b.y+b.height/2};
    const cdp=await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[point]});
    await card.waitFor({state:"visible"});
    await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    assert.equal(await material.getAttribute("aria-pressed"),"true");
    const bounds=await card.boundingBox();
    assert.ok(bounds.x>=0&&bounds.x+bounds.width<=480);
    await page.locator("#hide").click();
    await card.waitFor({state:"hidden"});
    await page.locator('.close-tab').click();
    assert.equal(await page.locator("#emptyState").isVisible(),true);
    assert.equal(await card.isVisible(),false);
    await page.waitForFunction(()=>testBitmaps.length>=2&&testBitmaps.every(b=>b.width===0));
    assert.deepEqual(paramLayout,[1,0],"显式 strength 带范围刻度");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
