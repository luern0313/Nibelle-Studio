const {test}=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url"),{chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

test("brush resolution, typed geometry, inherited settings, raster output and import errors",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.waitForFunction(()=>StudioGpu.enabled);
    const result=await page.evaluate(async()=>{
      const parse=(body,version="2")=>StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="'+version+'" viewBox="0 0 70 30">'+body+'</svg>');
      const mark=attr=>'<path id="p" d="M3 15Q32 0 65 21" fill="none" stroke="brown" stroke-width="3" '+attr+'/>';
      const base='<defs><nib:preset id="leaf" extends="branch" start="light:2" end="lift:3"/><nib:preset id="branch" extends="sys-contour" edgeBlur=".32" wander=".22"/></defs>';
      const group=await parse(base+'<g nib:brush="branch" nib:wander=".07">'+mark('nib:brush="leaf" nib:edgeBlur="0" nib:variation="0"')+'</g>');
      const present=group.tree.painted[0].painted[0],pressure='0:.15 .45:1 1:0';
      const implicit=await parse(mark('nib:pressure="'+pressure+'"')),explicit=await parse(mark('nib:brush="sys-pen" nib:pressure="'+pressure+'"'));
      const scoped=await parse('<defs><pen:preset xmlns:pen="urn:nibelle:paint:2" id="local-pen" pressure="'+pressure+'"/></defs>'+
        mark('xmlns:ink="urn:nibelle:paint:2" ink:brush="local-pen"'));
      const rect=attr=>'<rect id="shape" x="4" y="8" width="58" height="12" rx="4" fill="url(#g)" stroke="url(#g)" '+attr+'/>';
      const grad='<linearGradient id="g"><stop stop-color="#f6c28e"/><stop offset="1" stop-color="#fff0bc"/></linearGradient>';
      const fill=await parse('<defs>'+grad+'<nib:preset id="wash" extends="sys-fill" edgeBlur="1.25"/></defs>'+rect('nib:brush="wash"'));
      const reference=await parse('<defs>'+grad+'</defs>'+rect('nib:edgeBlur="1.25"'));
      async function equal(a,b){
        const pixels=async s=>(await gpuImage(s,2)).getContext("2d").getImageData(0,0,140,60).data;
        const p=await pixels(a),q=await pixels(b);return p.every((v,i)=>v===q[i]);
      }
      const failures=[
        [()=>parse("", "99"),"版本"],[()=>parse('<defs><nib:preset id="sys-other"/></defs>'),"sys-other"],
        [()=>parse('<defs><nib:preset id="a" extends="b"/><nib:preset id="b" extends="a"/></defs>'),"循环"],
        [()=>parse('<defs><nib:preset id="a" extends="missing"/></defs>'),"missing"],
        [()=>parse('<defs><nib:preset id="a" extends="sys-fill" wander=".2"/></defs>'),"wander"],
        [()=>parse('<defs><nib:preset id="a" pressure="1:.5"/></defs>'),"a"],
        [()=>parse(mark('nib:brush="typo"')),"p"],[()=>parse('<nib:preset id="local"/>'),"defs"],
        [()=>parse('<defs><nib:preset id="p"/></defs>'+mark('')),"p"],
        [()=>parse(mark('nib:wander="1"').replace('id="p"','')),"id"],
        [()=>parse(mark('nib:brush="sys-pen"').replace('65 21','65 21Z')),"sys-pen"],
        [()=>parse(mark('nib:brush="sys-fill"')),"sys-fill"],
        [()=>parse('<g nib:brush="unknown"/>'),"unknown"]
      ];
      const plain=(await parse(mark(''))).tree.painted[0],soft=(await parse(mark('nib:edgeBlur=".7"'))).tree.painted[0];
      const combined=await parse('<g nib:edgeBlur=".8" nib:brush="sys-pen">'+mark('')+'</g>');
      return {
        defaults:[implicit.tree.painted[0].edgeBlur,Boolean(plain.pen),plain.edgeBlur,Boolean(soft.pen),soft.edgeBlur],
        group:[Boolean(present.pen),present.edgeBlur,group.presets.get("leaf").params.end],
        blur:[combined.tree.painted[0].edgeBlur,combined.tree.painted[0].painted[0].edgeBlur],
        counts:[fill.stats.shapeBrushes,fill.stats.brushes,fill.stats.usage.get("wash")],
        equivalent:[await equal(implicit,explicit),await equal(scoped,explicit),await equal(fill,reference),await equal(group,await parse(base+'<g nib:brush="branch" nib:wander=".07">'+mark('nib:brush="leaf" nib:edgeBlur="0" nib:variation="0"')+'</g>'))],
        errors:await Promise.all(failures.map(async([op,part])=>{try{await op();return false}catch(e){return String(e.message??e).includes(part)}}))
      };
    });
    assert.deepEqual(result.defaults,[.25,false,0,false,.7]);assert.deepEqual(result.group,[true,0,"lift:3"]);
    assert.deepEqual(result.blur,[.8,.25]);assert.deepEqual(result.counts,[1,0,1]);
    assert(result.equivalent.every(Boolean),JSON.stringify(result));assert(result.errors.every(Boolean),JSON.stringify(result));
    // The list holds every file preset and the system brushes used or extended.
    for(const [file,pens,fills,brushes] of [
      ["brush-swatch.svg","1","0",["pencil","sys-pen"]],
      ["layered-geometry.svg","2","2",["sys-contour","sys-fill","sys-pen"]]
    ]){
      await page.locator("#file").setInputFiles(path.join(__dirname,"tests/fixtures",file));
      await page.waitForFunction(name=>document.getElementById("filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",file);
      await page.locator("#infoTab").click();
      assert.equal(await page.locator("#pens").textContent(),pens);
      assert.equal(await page.locator("#fills").textContent(),fills);
      await page.locator("#brushTab").click();
      assert.deepEqual(await page.locator("#brushList li").evaluateAll(rows=>rows.map(row=>row.dataset.presetId).sort()),brushes);
    }

    const specimen='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" viewBox="0 0 70 30">'+
      '<defs><nib:preset id="parent" roughness=".32" start="light"/><nib:preset id="custom" label="自定义 / 细笔" extends="parent" flow="1" roughness="0.320" start="light:3" bias="-.28" ink="0:.25 1:1"/>'+
      '<nib:preset id="same-name" label="same-name"/></defs>'+
      '<g id="example" aria-label="局部 / 测试" data-layer-open="true"><path id="pen" d="M4 15H66" fill="none" stroke="brown" nib:brush="custom"/>'+
      '<rect id="paint" width="70" height="30" nib:brush="sys-fill" fill="#eed7c3"/>'+
      '<path id="plain" d="M4 20H13" stroke="#333" fill="none"/>'+
      '<path id="edge" d="M5 4H15" fill="none" stroke="brown" nib:brush="sys-contour"/></g></svg>';
    await page.locator("#file").setInputFiles({name:"preset-details.svg",mimeType:"image/svg+xml",buffer:Buffer.from(specimen)});
    await page.waitForFunction(()=>document.getElementById("filename")?.textContent==="preset-details.svg");
    // Most strokes first, system brushes first on a tie; unused presets close each group.
    assert.deepEqual(await page.locator("#brushList li").evaluateAll(rows=>rows.map(row=>row.dataset.presetId)),
      ["sys-contour","custom","sys-pen","parent","same-name","sys-fill"]);
    assert.deepEqual(await page.locator(".bp-group h4").allTextContents(),["中心线笔5","填色笔1"]);
    const custom=page.locator('[data-preset-id="custom"]');
    const system=page.locator('[data-preset-id="sys-fill"]');
    assert.equal(await custom.locator("summary .bp-name").innerText(),"自定义 / 细笔");
    assert.equal(await custom.locator("summary .bp-sub").innerText(),"custom");
    assert.equal(await system.locator("summary .bp-name").innerText(),"平涂笔");
    assert.equal(await system.locator("summary .bp-sub").innerText(),"sys-fill");
    assert.match(await system.locator("summary").innerText(),/1 笔/);
    const parent=page.locator('[data-preset-id="parent"]');
    assert.equal(await parent.locator("summary .bp-name").innerText(),"未命名笔刷");
    assert.equal(await parent.locator("summary .bp-sub").innerText(),"parent");
    assert.match(await parent.locator("summary").innerText(),/未使用/);
    assert.equal(await parent.getAttribute("class"),"bp-item is-unused");
    const sameName=page.locator('[data-preset-id="same-name"]');
    assert.equal(await sameName.locator("summary .bp-name").innerText(),"same-name");
    assert.equal(await sameName.locator("summary .bp-sub").count(),0);
    await custom.locator("summary").click();
    assert.deepEqual(await custom.locator('[data-act="brush"]').evaluateAll(es=>es.map(e=>e.dataset.id)),["sys-pen","parent"]);
    assert.equal(await custom.locator(".bp-facts b").innerText(),"自定义 / 细笔");
    const shown=brush=>brush.locator(".bp-params>div:not([hidden])").evaluateAll(rows=>rows.map(row=>row.dataset.param));
    const own=["ink","start","roughness","bias","flow"];
    assert.deepEqual(await shown(custom),own);
    const value=(brush,param)=>brush.locator('[data-param="'+param+'"] dd');
    const color=element=>element.evaluate(e=>getComputedStyle(e).color);
    const stroke=element=>element.locator("polyline").evaluate(e=>getComputedStyle(e).stroke);
    const inkColor=await color(custom.locator(".bp-name"));
    const faintColor=await color(custom.locator('[data-param="roughness"] dt code'));
    assert.notEqual(inkColor,faintColor);
    assert.equal(await value(custom,"bias").innerText(),"-0.28");
    assert.equal(await value(custom,"ink").locator(".bp-value").getAttribute("title"),"0:0.25 1:1");
    assert.equal(await value(custom,"start").innerText(),"轻落 3");
    assert.equal(await value(custom,"flow").innerText(),"1");
    assert.equal(await color(value(custom,"flow")),inkColor);
    assert.equal(await color(value(custom,"roughness")),inkColor);
    assert.equal(await stroke(value(custom,"ink")),inkColor);
    const showAll=custom.locator('[data-act="params"]');
    await showAll.click();
    assert.equal((await shown(custom)).length,15);
    assert.equal(await value(custom,"grain").textContent(),"3");
    assert.equal(await value(custom,"edgeBlur").textContent(),"0.25");
    assert.equal(await color(value(custom,"edgeBlur")),faintColor);
    assert.equal(await color(value(custom,"end")),faintColor);
    assert.equal(await stroke(value(custom,"pressure")),faintColor);
    await showAll.click();
    assert.deepEqual(await shown(custom),own);
    await custom.locator('[data-act="brush"][data-id="parent"]').click();
    assert.equal(await parent.locator("details").getAttribute("open"),"");
    assert.ok(await parent.locator("summary").evaluate(e=>e===document.activeElement));
    await system.locator("summary").click();
    assert.deepEqual(await shown(system),["edgeBlur"]);
    assert.equal(await system.locator('[data-act="params"]').count(),0);
    assert.equal(await value(system,"edgeBlur").innerText(),"0.85");
    assert.equal(await color(value(system,"edgeBlur")),inkColor);
    const contour=page.locator('[data-preset-id="sys-contour"]');
    await contour.locator("summary").click();
    assert.deepEqual(await shown(contour),["wander","variation","roughness","edgeBlur"]);
    assert.equal(await value(contour,"edgeBlur").innerText(),"0.5");
    await contour.locator('[data-act="params"]').click();
    assert.equal(await value(contour,"pressure").locator(".bp-value").getAttribute("title"),"0:1 1:1");
    await sameName.locator("summary").click();
    assert.deepEqual(await shown(sameName),[]);
    await sameName.locator('[data-act="params"]').click();
    assert.equal((await shown(sameName)).length,15);
    assert.deepEqual(await custom.locator(".bp-places button span").allTextContents(),["局部 / 测试","1"]);

    await page.locator("#layerTab").click();
    assert.equal(await page.locator('[data-layer-id="example"] .lpA-label').textContent(),"局部 / 测试");
    const layerBrush=id=>page.locator('.layer-row[data-layer-id="'+id+'"] .layer-brush');
    assert.equal(await layerBrush("pen").textContent(),"自定义 / 细笔");
    assert.equal(await layerBrush("paint").textContent(),"平涂笔");
    assert.equal(await layerBrush("edge").textContent(),"弹性轮廓笔");
    for(const id of ["example","plain"])assert.equal(await layerBrush(id).count(),0);
  }finally{await browser.close()}
});
