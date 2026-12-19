"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {pathToFileURL}=require("node:url"),path=require("node:path"),{createHash}=require("node:crypto");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const {trackGPUFrames}=require("./tests/gpu-view.cjs");

test("调整图层在图层树中控制主画布、导航器和导出",async()=>{
  const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await trackGPUFrames(page);
    await page.locator("#file").setInputFiles(path.join(__dirname,"tests/fixtures/波纹玻璃.svg"));
    const row=page.locator('[data-layer-id="coast-tone"]'),group=page.locator('[data-layer-id="scenery"]');
    await row.waitFor({timeout:20000});
    assert.equal(await row.getAttribute("data-layer-type"),"adjustmentLayer");
    assert.equal(await row.locator(".lpA-layer-type").textContent(),"调整图层");
    assert.equal(await row.locator(".lp-adjust-pic").count(),1);
    assert.equal(await row.locator('[data-act="mask"]').count(),1);
    const mask=row.locator('[data-act="mask"]');
    await mask.scrollIntoViewIfNeeded();
    await mask.locator("canvas").waitFor({timeout:5000});
    const coverage=await mask.locator("canvas").evaluate(image=>{
      const c=document.createElement("canvas");c.width=image.width;c.height=image.height;
      const ctx=c.getContext("2d");ctx.drawImage(image,0,0);
      return [ctx.getImageData(0,0,1,1).data[0],ctx.getImageData(c.width>>1,c.height>>1,1,1).data[0]];
    });
    assert.ok(coverage[0]<5&&coverage[1]>245,"遮罩缩略图应显示被裁掉的角和保留的中心："+coverage);
    const collect=async()=>{
      await page.mouse.move(1,1);
      await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact"&&gpuFrames.has("mini"));
      const [view,mini]=(await page.evaluate(()=>["view","mini"].map(id=>gpuFrames.get(id).copy.toDataURL()))).map(hash);
      await page.locator("#export").click();
      const download=page.waitForEvent("download");await page.locator("#save").click();
      const stream=await (await download).createReadStream(),chunks=[];
      for await(const chunk of stream)chunks.push(chunk);
      return {view,mini,png:hash(Buffer.concat(chunks))};
    };
    const on=await collect();
    await row.locator('[data-act="eye"]').click();const off=await collect();
    for(const k of Object.keys(on))assert.notEqual(on[k],off[k],k);
    await row.locator('[data-act="eye"]').click();assert.deepEqual(await collect(),on);
    await row.locator('[data-act="fold"]').click();
    const dots=page.locator('[data-binding="coast-tone@effect:dots"]');
    const offset=page.locator('[data-binding="coast-tone@effect:registration"]');
    assert.equal(await offset.getAttribute("aria-pressed"),"false");
    await dots.click();assert.deepEqual(await collect(),off);
    await offset.click();assert.notEqual((await collect()).png,off.png);
    await offset.click();await dots.click();
    await row.focus();await row.press("Alt+ArrowUp");assert.notEqual((await collect()).png,on.png);
    await row.focus();await row.press("Alt+ArrowDown");assert.deepEqual(await collect(),on);
    await row.locator('[data-act="eye"]').click({modifiers:["Alt"]});
    assert.ok(await page.locator('[data-layer-id="water"]').evaluate(el=>!el.classList.contains("is-dim")));
    assert.ok(await page.locator('[data-layer-id="tower"]').evaluate(el=>el.classList.contains("is-dim")));
    assert.notEqual((await collect()).png,on.png);
    await page.locator('[data-act="unsolo"]').click();
    await group.locator('[data-act="fold"]').click();assert.equal(await row.count(),0);
    assert.equal((await collect()).png,on.png);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
