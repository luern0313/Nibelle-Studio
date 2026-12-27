"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),{studioURL}=require("./tests/studio-entry.cjs");
const {chromium}=require("playwright");
const {launchOptions}=require("./cli/renderer.cjs");
const {multiShaderPackage}=require("./tests/shader-study.cjs");

test("细线树用首项和余数预览，展开后逐处开关，参数只在浮窗中显示",async t=>{
  const art=multiShaderPackage(t);
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1100,height:850}});
    page.setDefaultTimeout(6000);
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(studioURL);
    await page.locator("#file").setInputFiles(art);
    await page.waitForFunction(name=>document.querySelector("#view").dataset.quality==="exact"&&document.querySelector("#filename")?.textContent===name,path.basename(art));
    const row=id=>page.locator('[data-layer-id="'+id+'"]');
    const fold=row=>row.locator('[data-act="fold"]');
    const branch=row=>row.locator("xpath=following-sibling::ul[1]");
    const list=row=>branch(row).locator(":scope > .lpA-use");
    const group=row("bonbons"),leaf=row("wall"),tone=row("print-tone");
    const stroke=row("stroke");
    assert.equal(await stroke.locator(".lpA-brush").count(),1);
    assert.equal(await stroke.locator(".lpA-preview").getAttribute("data-kind"),"effect");
    assert.equal(await stroke.locator(".lpA-overflow").count(),0);
    await stroke.locator(".layer-name").dblclick();
    assert.equal(await stroke.getAttribute("aria-expanded"),"true");
    assert.equal(await branch(stroke).evaluate(ul=>getComputedStyle(ul,"::before").position),"absolute");
    assert.deepEqual(await list(stroke).locator("[data-binding]").evaluateAll(bs=>bs.map(b=>b.dataset.binding)),["stroke@effect:jitter-use"]);
    await stroke.locator(".lpA-preview").dblclick();
    assert.equal(await stroke.getAttribute("aria-expanded"),"false");
    assert.equal(await list(stroke).count(),0);
    assert.equal((await group.boundingBox()).height,44);
    assert.equal(await group.locator(".lpA-overflow").textContent(),"+3");
    assert.equal(await leaf.locator(".lpA-overflow").textContent(),"+1");
    assert.equal(await group.locator(".lpA-meta button").count(),0);
    assert.equal(await fold(row("grid")).count(),0);
    await group.locator(".lpA-preview").click();
    assert.deepEqual(await list(group).locator("[data-binding]").evaluateAll(bs=>bs.map(b=>b.dataset.binding)),[
      "bonbons@material","bonbons@effect:register-use","bonbons@effect:soften-use","bonbons@effect:screen-use"]);
    // The material, filters and child paths share the branch from the same fold arrow.
    for(const width of [240,360]){
      await page.locator("#aside").evaluate((el,w)=>el.style.width=w+"px",width);
      const geometry=await branch(group).evaluate(ul=>{
        const box=(el,selector)=>el.querySelector(selector).getBoundingClientRect();
        const center=r=>r.left+r.width/2;
        const child=ul.querySelector(":scope > .lpA-li > .layer-row");
        const guide=getComputedStyle(ul,"::before");
        return {
          guideOffset:ul.getBoundingClientRect().left+parseFloat(guide.left)+parseFloat(guide.width)/2-center(box(ul.previousElementSibling,".lpA-fold")),
          offsets:[...ul.querySelectorAll(":scope > .lpA-use")].map(use=>[
            center(box(use,".lpA-shader-eye"))-center(box(child,".lpA-eye")),
            box(use,".lp-kind").left-box(child,".layer-thumbnail").left,
            box(use,".lpA-shader-name").left-box(use,".lp-kind").right-4
          ])
        };
      });
      assert.ok(Math.abs(geometry.guideOffset)<1);
      assert.ok(geometry.offsets.flat().every(v=>Math.abs(v)<1),JSON.stringify(geometry));
    }
    const blur=list(group).locator('[data-binding="bonbons@effect:soften-use"]');
    const screen=list(group).locator('[data-binding="bonbons@effect:screen-use"]');
    assert.equal(await blur.getAttribute("aria-pressed"),"true");
    assert.equal(await screen.getAttribute("aria-pressed"),"false");
    await blur.hover();
    const card=page.locator("#floatCard");
    await card.waitFor({state:"visible"});
    assert.match(await card.textContent(),/sigma/);
    const box=await card.boundingBox();
    assert.ok(box.x+box.width<=(await page.locator("#aside").boundingBox()).x);
    await blur.click();
    assert.equal(await blur.getAttribute("aria-pressed"),"false");
    assert.ok(await blur.evaluate(b=>b===document.activeElement));
    await blur.press("Space");
    assert.equal(await blur.getAttribute("aria-pressed"),"true");
    assert.equal(await screen.getAttribute("aria-pressed"),"false");
    assert.equal(await list(group).locator("[aria-expanded],.lp-desc").count(),0);
    await fold(group).click();
    assert.equal(await list(group).count(),0);
    assert.equal(await tone.getAttribute("data-layer-type"),"adjustmentLayer");
    await fold(tone).click();
    assert.deepEqual(await list(tone).locator("[data-binding]").evaluateAll(bs=>bs.map(b=>b.dataset.binding)),[
      "print-tone@effect:warm-use","print-tone@effect:halftone-use"]);
    await fold(tone).click();
    await leaf.focus();await leaf.press("ArrowRight");
    assert.equal(await list(leaf).locator("[data-binding]").count(),2);
    await list(leaf).getByRole("button",{name:/定位取样来源/}).click();
    assert.equal(await row("behind").getAttribute("aria-selected"),"true");
    assert.equal(await tone.getAttribute("aria-expanded"),"false");
    await page.getByRole("button",{name:"查找图层"}).click();
    await page.getByRole("searchbox").fill("取样罐壁");
    await fold(leaf).click();
    assert.equal(await list(leaf).count(),0);
    await fold(leaf).click();
    assert.equal(await list(leaf).locator("[data-binding]").count(),2);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
