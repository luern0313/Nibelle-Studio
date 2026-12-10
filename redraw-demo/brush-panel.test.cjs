"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {sample,native,shaderWorkdir}=require("./tests/shader-study.cjs");
const {comparePng,readPng,savePng}=require("./tests/studio-png.cjs");

const studio=pathToFileURL(path.join(__dirname,"studio.html")).href;
const item=(page,id)=>page.locator('#brushList [data-preset-id="'+id+'"]');
const shaderDetail=(card,label)=>card.locator(".lp-desc-row").filter({has:card.page().locator("dt",{hasText:label})}).locator("dd");
async function hoverTexture(brush){
  const page=brush.page(),row=brush.locator(".bp-texture"),card=page.locator("#floatCard");
  await page.mouse.move(1,1);
  await row.hover();
  await card.waitFor({state:"visible"});
  assert.equal(await row.getAttribute("aria-describedby"),"floatCard");
  return card;
}
// A cheap signature of a canvas, enough to tell two renderings apart.
const signature=canvas=>canvas.evaluate(c=>{
  const data=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
  let alpha=0,hash=0;
  for(let i=0;i<data.length;i++){if(i%4===3)alpha+=data[i];hash=(hash*31+data[i])>>>0;}
  return {alpha,hash};
});
async function open(page,file){
  await page.locator("#file").setInputFiles(file);
  const name=typeof file==="string"?path.basename(file):file.name;
  await page.waitForFunction(n=>document.getElementById("filename")?.textContent===n&&document.querySelector("#view").dataset.quality==="exact",name);
  // Samples are drawn only while the brush page shows.
  if(await page.locator("#brushTab").getAttribute("aria-pressed")!=="true"){
    assert.equal(await page.locator("#brushList .bp-sample canvas").count(),0);
    await page.locator("#brushTab").click();
  }
  await page.waitForFunction(()=>[...document.querySelectorAll("#brushList .bp-sample")].every(s=>s.querySelector("canvas")));
}

// A group brush with a built-in texture, a fill brush, unused presets of both kinds and
// children the group brushes do not apply to.
const mixedBrushes={name:"brushes.nibsvg",mimeType:"image/svg+xml",buffer:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibsvg:paint:2" data-nibsvg-version="2" width="120" height="60" viewBox="0 0 120 60">
    <defs>
      <nib:brushTexture id="fibre" builtin="dry-fibre@1" seed="3"/>
      <nib:preset id="wash" extends="sys-fill" edgeBlur="1.4" label="湿染"/>
      <nib:preset id="soft-wash" extends="wash" label=" "/>
      <nib:preset id="hair" extends="sys-contour" texture="#fibre" label="发丝"/>
      <nib:preset id="hair-fine" extends="hair" wander="0" label="细发丝"/>
    </defs>
    <g id="mixed" aria-label="混合组" nib:brush="hair">
      <path id="h1" d="M5 10Q30 2 60 12" fill="none" stroke="#333" stroke-width="2"/>
      <path id="h2" d="M5 16Q30 8 60 18" fill="none" stroke="#333" stroke-width="2.4"/>
      <rect id="block" x="5" y="24" width="30" height="10" fill="#e9a"/>
    </g>
    <g id="paint" aria-label="色块" nib:brush="wash">
      <ellipse id="blob" cx="80" cy="40" rx="12" ry="8" fill="#ad8"/>
      <path id="line" d="M70 52Q90 44 110 54" fill="none" stroke="#333"/>
    </g>
    <path id="loose" d="M70 10Q90 4 110 12" fill="none" stroke="#333" nib:pressure="0:.4 1:1"/>
  </svg>`)};

test("设备恢复会重新建笔刷样张，离开笔刷页会中断正在绘制的行",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.goto(studio);
    if(!await gpuAvailable(page)||!await page.evaluate(()=>StudioGpu.prefetchEnabled)){t.skip("没有硬件 Worker WebGPU");return;}
    const defs=Array.from({length:65},(_,i)=>'<nib:preset id="p'+i+'" extends="sys-pen"/>').join("");
    const xml='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibsvg:paint:2" data-nibsvg-version="2" width="8" height="8"><defs>'+defs+'</defs><rect width="8" height="8" fill="red"/></svg>';
    await page.locator("#file").setInputFiles({name:"sheets.nibsvg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    await page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    await page.evaluate(()=>{
      window.sampleWork={sheets:0,chunks:0,stopped:0};
      const sheet=StudioGpu.sampleSheet,paint=StudioGpu.paintSample;
      const untilAborted=signal=>new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
      StudioGpu.sampleSheet=async(...args)=>{
        if(++sampleWork.sheets===1){
          await untilAborted(args.at(-1));
          throw new DOMException("已中断","AbortError");
        }
        return sheet(...args);
      };
      StudioGpu.paintSample=async(...args)=>{
        if(++sampleWork.chunks===1){
          await untilAborted(args.at(-1));
          sampleWork.stopped++;
          return false;
        }
        return paint(...args);
      };
    });
    await page.locator("#brushTab").click();
    await page.waitForFunction(()=>sampleWork.sheets===1);
    await page.workers().at(-1).evaluate(()=>gpuEndpoint.device.destroy());
    await page.waitForFunction(()=>sampleWork.sheets===2&&sampleWork.chunks===1);
    await page.locator("#infoTab").click();
    await page.waitForFunction(()=>sampleWork.stopped===1);
    assert.equal(await page.evaluate(()=>sampleWork.chunks),1);
    await page.locator("#brushTab").click();
    await page.waitForFunction(()=>document.querySelectorAll(".bp-sample canvas").length>=65);
    assert.equal(await page.locator(".bp-sample.is-failed").count(),0);
  }finally{await browser.close();}
});

test("取消后恢复纹理设置时，整批笔刷行和展开样张保留同一版像素",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    await page.goto(studio);
    const extra=Array.from({length:34},(_,i)=>'<nib:preset id="extra-'+i+'" extends="sys-pen"/>').join("");
    await open(page,{...mixedBrushes,buffer:Buffer.from(mixedBrushes.buffer.toString().replace("</defs>",extra+"</defs>"))});
    const hair=item(page,"hair"),toggle=hair.locator(".bp-toggle"),row=hair.locator(".bp-sample canvas"),large=hair.locator(".bp-large");
    await hair.locator("summary").click();
    await page.waitForFunction(()=>document.querySelector('[data-preset-id="hair"] .bp-large')?.dataset.key);
    const originalRow=await signature(row),originalLarge=await signature(large);
    await page.evaluate(()=>{
      const paint=StudioGpu.paintSample;
      StudioGpu.paintSample=async function(drawing,canvas,matrix,state,signal){
        const gate=window.sampleGate;
        if(gate&&JSON.parse(state).bypass.length&&canvas.width===gate.width&&++gate.calls===gate.stopAt){
          gate.pending=true;
          await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
          gate.cancelled=true;
          return false;
        }
        return paint.call(this,drawing,canvas,matrix,state,signal);
      };
    });
    for(const [target,stopAt] of [[row,2],[large,1]]){
      const width=await target.evaluate(c=>c.width);
      await page.evaluate(([width,stopAt])=>{window.sampleGate={width,stopAt,calls:0};},[width,stopAt]);
      await toggle.click();await page.waitForFunction(()=>sampleGate.pending);
      // Coverage distinguishes the texture settings and detects a cleared sample.
      // Repeated 2D readback can round unpremultiplied colour differently.
      if(target===row)assert.equal((await signature(row)).alpha,originalRow.alpha);
      assert.equal((await signature(large)).alpha,originalLarge.alpha);
      await toggle.click();await page.waitForFunction(()=>sampleGate.cancelled);
      await page.waitForFunction(old=>{
        const c=document.querySelector('[data-preset-id="hair"] .bp-sample canvas'),p=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
        let alpha=0;for(let i=3;i<p.length;i+=4)alpha+=p[i];return alpha===old;
      },originalRow.alpha);
      assert.equal((await signature(large)).alpha,originalLarge.alpha);
    }
  }finally{await browser.close();}
});

test("笔刷列表按引擎类型分组，列出未使用的预设、继承的纹理和所在组",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(studio);
    assert.ok(await gpuAvailable(page),await page.locator("#toast").textContent());
    await open(page,mixedBrushes);
    // The brush page sits between the layer and information pages; one page shows at a time.
    assert.deepEqual(await page.locator(".side-tabs button").evaluateAll(es=>es.map(e=>e.id+":"+e.getAttribute("aria-pressed"))),
      ["layerTab:false","brushTab:true","infoTab:false"]);
    assert.deepEqual(await Promise.all(["#layerPanel","#brushPanel","#documentPanel"].map(s=>page.locator(s).isVisible())),[false,true,false]);
    const ids=kind=>page.locator('.bp-group[data-kind="'+kind+'"] li').evaluateAll(es=>es.map(e=>e.dataset.presetId));
    // A group brush only reaches children it applies to: the block and the open line stay plain.
    assert.deepEqual(await ids("stroke"),["hair","sys-pen","sys-contour","hair-fine"]);
    assert.deepEqual(await ids("shape"),["wash","sys-fill","soft-wash"]);
    const total=kind=>page.locator('.bp-group[data-kind="'+kind+'"] .bp-count').evaluateAll(es=>
      es.reduce((n,e)=>n+(parseInt(e.textContent.replace(/,/g,""),10)||0),0));
    assert.deepEqual([await page.locator("#pens").textContent(),await page.locator("#fills").textContent()],["3","1"]);
    assert.deepEqual([await total("stroke"),await total("shape")],[3,1]);
    const hair=item(page,"hair"),fine=item(page,"hair-fine");
    assert.equal(await hair.locator("summary .bp-count").textContent(),"2 笔");
    assert.equal(await hair.locator("summary .bp-sub").textContent(),"hair");
    const softWash=item(page,"soft-wash");
    assert.equal(await softWash.locator("summary .bp-name").textContent(),"未命名笔刷");
    assert.equal(await softWash.locator("summary .bp-sub").textContent(),"soft-wash");
    assert.equal(await page.locator("#brushList summary .bp-chip").count(),0);
    assert.equal(await page.locator("#brushList .bp-texture").count(),0);
    assert.equal(await fine.locator("summary .bp-count").textContent(),"未使用");
    assert.match(await fine.getAttribute("class"),/is-unused/);
    for(const canvas of await page.locator("#brushList .bp-sample canvas").all())assert.ok((await signature(canvas)).alpha>0);

    await fine.locator("summary").click();
    assert.equal(await fine.locator(".bp-toggle").count(),0);
    const fineTexture=fine.locator(".bp-texture");
    assert.match(await fineTexture.innerText(),/fibre/,"纹理沿继承链取得");
    assert.equal(await fineTexture.evaluate(row=>row.tabIndex),0);
    assert.equal(await fine.locator(".lp-desc").count(),0);
    const card=await hoverTexture(fine);
    assert.match(await card.locator(".lp-desc-code").innerText(),/dry-fibre@1/);
    const sidebar=await page.locator("#aside").boundingBox(),float=await card.boundingBox();
    assert.ok(float.x+float.width<sidebar.x,"Shader 浮窗位于侧栏左边");
    assert.match(await fine.locator(".bp-facts").first().innerText(),/未使用，样张按 2/);
    await fine.locator('[data-act="brush"][data-id="hair"]').click();
    assert.ok(await hair.locator("summary").evaluate(e=>e===document.activeElement));
    assert.match(await hair.locator(".bp-facts").first().innerText(),/2\.2（2\.04–2\.36）/);
    const toggle=hair.locator('button.bp-texture.bp-toggle[data-act="texture"]'),before=await signature(hair.locator(".bp-sample canvas"));
    assert.match(await toggle.innerText(),/fibre/);
    assert.equal(await toggle.getAttribute("aria-pressed"),"true");
    await hoverTexture(hair);
    assert.equal(await shaderDetail(card,"使用").count(),0);
    await toggle.click();
    await card.waitFor({state:"hidden"});
    assert.equal(await toggle.getAttribute("aria-pressed"),"false");
    assert.ok(await toggle.evaluate(row=>row===document.activeElement));
    await hoverTexture(hair);
    assert.equal(await shaderDetail(card,"状态").textContent(),"已关闭");
    await page.waitForFunction(old=>{
      const c=document.querySelector('#brushList [data-preset-id="hair"] .bp-sample canvas');
      const d=c.getContext("2d").getImageData(0,0,c.width,c.height).data;let h=0;for(let i=0;i<d.length;i++)h=(h*31+d[i])>>>0;
      return h!==old;
    },before.hash);
    await item(page,"sys-pen").locator("summary").click();
    assert.deepEqual(await item(page,"sys-pen").locator(".bp-places button span").allTextContents(),["loose","1"]);

    // Each drawing keeps its scroll position and open rows; the chosen page stays.
    const panel=page.locator("#brushPanel");
    await panel.evaluate(e=>{e.scrollTop=e.scrollHeight;});
    const scrolled=await panel.evaluate(e=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(e.scrollTop)))));
    assert.ok(scrolled>100,"展开三行后可以滚动");
    await page.locator("#file").setInputFiles({name:"plain.svg",mimeType:"image/svg+xml",
      buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect id="r" width="40" height="20" fill="#9bc"/></svg>')});
    await page.waitForFunction(()=>document.getElementById("filename")?.textContent==="plain.svg"&&document.querySelector("#view").dataset.quality==="exact");
    assert.equal(await page.locator("#brushTab").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#brushEmpty").isVisible(),true);
    assert.equal(await page.locator("#brushEmpty").textContent(),"没有笔刷");
    assert.equal(await page.locator("#brushList").isVisible(),false);
    await page.locator("#documents [role=tab]",{hasText:"brushes.nibsvg"}).click();
    await page.waitForFunction(()=>document.getElementById("filename")?.textContent==="brushes.nibsvg");
    assert.ok(Math.abs(await panel.evaluate(e=>e.scrollTop)-scrolled)<=1);
    assert.equal(await hair.locator("details").getAttribute("open"),"");

    await hair.locator(".bp-places button").click();
    assert.equal(await page.locator("#layerTab").getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#layerPanel").isVisible(),true);
    assert.equal(await page.locator('.layer-row[data-layer-id="mixed"]').getAttribute("aria-selected"),"true");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test("关闭笔刷纹理作用于该笔的全部笔迹，单笔覆盖、导出与恢复按钮随之一致",async t=>{
  const dir=shaderWorkdir(t),draft=path.join(dir,"draft");
  fs.cpSync(sample,draft,{recursive:true});
  const scene=path.join(draft,"scene.svg");
  let xml=fs.readFileSync(scene,"utf8");
  const preset='<nib:preset id="fine-ink" extends="sys-pen" texture="#dry"/>';
  assert.equal(xml.split(preset).length,2);
  xml=xml.replace(preset,()=>preset+'<nib:preset id="spare-ink" extends="sys-contour" texture="#dry" label="备用干笔"/>');
  assert.equal(xml.split("</svg>").length,2);
  xml=xml.replace("</svg>",()=>'<path id="stroke-2" aria-label="第二笔" fill="none" stroke="#5b4051" stroke-width="3" nib:brush="fine-ink" d="M18 34Q47 26 78 31T127 29"/>'+
    '<path id="stroke-own" aria-label="单笔纹理" fill="none" stroke="#5b4051" stroke-width="3" nib:brush="fine-ink" nib:texture="#dry" d="M18 44Q47 36 78 41T127 39"/></svg>');
  fs.writeFileSync(scene,xml,"utf8");
  const art=path.join(dir,"brushes.nibsvg");
  native("pack","--draft",draft,"--out",art);
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(studio);
    assert.ok(await gpuAvailable(page),await page.locator("#toast").textContent());
    await open(page,art);
    const ready=()=>page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    const ink=item(page,"fine-ink"),spare=item(page,"spare-ink");
    assert.equal(await ink.locator("summary .bp-count").textContent(),"3 笔");
    await ink.locator("summary").click();
    const toggle=ink.locator('button.bp-texture.bp-toggle[data-act="texture"]');
    assert.match(await toggle.innerText(),/dry/);
    const card=await hoverTexture(ink);
    assert.match(await card.locator(".lp-desc-code").innerText(),/ink\.wgsl › fibre\(\)/);
    assert.equal(await shaderDetail(card,"使用").count(),0);
    assert.equal(await shaderDetail(card,"单笔覆盖").textContent(),"1 笔");
    const filled=selector=>page.waitForFunction(s=>{
      const c=document.querySelector(s);
      return c&&c.width>1&&c.getContext("2d").getImageData(0,0,c.width,c.height).data.some(x=>x);
    },selector);
    await filled("#floatCard canvas");
    await filled('#brushList [data-preset-id="fine-ink"] .bp-large');
    const baseline=path.join(dir,"baseline.png");await savePng(page,baseline);
    const before=await signature(ink.locator(".bp-sample canvas"));
    await toggle.click();await ready();
    await card.waitFor({state:"hidden"});
    assert.equal(await toggle.getAttribute("aria-pressed"),"false");
    // Only the strokes that take the preset's texture: stroke-own names its own.
    const off=path.join(dir,"off.png"),expected=path.join(dir,"native-off.png");
    await savePng(page,off);
    native("render",art,"--bypass","stroke@texture","--bypass","stroke-2@texture","--out",expected);
    comparePng(off,expected,"关闭 fine-ink 的纹理",1);
    assert.ok(!readPng(off).data.equals(readPng(baseline).data));
    assert.notDeepEqual(await signature(ink.locator(".bp-sample canvas")),before);
    await hoverTexture(ink);
    await page.locator("#layerTab").click();
    await card.waitFor({state:"hidden"});
    await page.locator('.layer-row[data-layer-id="stroke-own"] [data-action="fold"]').click();
    assert.equal(await page.locator('[data-binding="stroke-own@texture"]').getAttribute("aria-pressed"),"true");
    assert.equal(await page.locator("#resetLayers").isDisabled(),false);
    await page.locator("#resetLayers").click();await ready();
    await page.locator("#brushTab").click();
    assert.equal(await toggle.getAttribute("aria-pressed"),"true");
    const restored=path.join(dir,"restored.png");await savePng(page,restored);
    comparePng(restored,baseline,"恢复后的导出");
    assert.match(await spare.getAttribute("class"),/is-unused/);
    await spare.locator("summary").click();
    assert.equal(await spare.locator(".bp-toggle").count(),0);
    await hoverTexture(spare);
    await filled("#floatCard canvas");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test("拖动侧栏时笔刷页随宽度重排，样张保留像素，松手后按新尺寸补绘一次",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    const errors=[];page.on("pageerror",e=>errors.push(String(e)));
    await page.goto(studio);
    assert.ok(await gpuAvailable(page),await page.locator("#toast").textContent());
    await open(page,mixedBrushes);
    // The page's device pixel ratio is 1, so a row sample's pixels equal its CSS size.
    const slot=()=>page.locator('[data-preset-id="hair"] .bp-sample').evaluate(e=>{
      const c=e.querySelector("canvas");return [e.clientWidth,e.clientHeight,c.width,c.height];
    });
    const largeSlots=()=>page.locator("#brushList details[open] .bp-large").evaluateAll(canvases=>
      canvases.map(c=>[c.clientWidth,c.clientHeight,c.width,c.height]));
    const wideLargeSlots=[[195,60,195,60],[195,60,195,60]];
    assert.deepEqual(await slot(),[52,16,52,16]);
    for(const id of ["hair","wash"])await item(page,id).locator("summary").click();
    await page.waitForFunction(()=>{
      const canvases=[...document.querySelectorAll("#brushList details[open] .bp-large")];
      return canvases.length===2&&canvases.every(c=>c.dataset.key);
    });
    assert.deepEqual(await largeSlots(),wideLargeSlots);
    await page.evaluate(()=>{
      window.brushDraws={large:0,rows:0};
      for(const key of ["large","rows"]){
        const draw=BrushSamples.prototype[key];
        BrushSamples.prototype[key]=async function(...args){const drawn=await draw.apply(this,args);if(drawn)brushDraws[key]++;return drawn;};
      }
    });
    const frame=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    const width=()=>page.locator("#aside").evaluate(e=>Math.round(e.getBoundingClientRect().width));
    async function drag(step){
      const handle=await page.locator("#sidebarResize").boundingBox(),y=handle.y+handle.height/2;
      let x=handle.x+handle.width/2;
      await page.mouse.move(x,y);await page.mouse.down();
      for(let i=0;i<8;i++){
        x+=step;await page.mouse.move(x,y);await frame();
        assert.equal(await page.locator("#brushPanel").evaluate(e=>e.scrollWidth-e.clientWidth),0,"拖动中没有横向滚动");
      }
    }
    // Dragging right narrows the sidebar to its 230 px minimum.
    await drag(20);
    assert.deepEqual(await page.evaluate(()=>brushDraws),{large:0,rows:0},"拖动中不重绘样张");
    await page.mouse.up();
    await page.waitForFunction(()=>brushDraws.rows>=1&&brushDraws.large>=2);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(()=>brushDraws),{large:2,rows:1},"松手后每张样张只补绘一次");
    assert.equal(await width(),230);
    assert.deepEqual(await slot(),[39,12,39,12]);
    assert.deepEqual(await largeSlots(),[[169,52,169,52],[169,52,169,52]]);
    const layout=()=>page.evaluate(()=>{
      const r=e=>e.getBoundingClientRect(),problems=[];
      const panel=document.getElementById("brushPanel"),style=getComputedStyle(panel);
      const left=r(panel).left+panel.clientLeft,right=left+panel.clientWidth;
      const dividerLeft=left+parseFloat(style.paddingLeft),dividerRight=right-parseFloat(style.paddingRight);
      const matches=(rect,start,end)=>Math.abs(rect.left-start)<1&&Math.abs(rect.right-end)<1;
      for(const heading of panel.querySelectorAll(".bp-group h4"))
        if(!matches(r(heading),dividerLeft,dividerRight)||getComputedStyle(heading).borderBottomWidth!=="1px")problems.push("group divider");
      for(const li of document.querySelectorAll("#brushList .bp-item")){
        const id=li.dataset.presetId;
        if(!matches(r(li.querySelector("summary")),left,right))problems.push(id+" summary");
        if(li.previousElementSibling&&(!matches(r(li),dividerLeft,dividerRight)||getComputedStyle(li).borderTopWidth!=="1px"))
          problems.push(id+" divider");
        const [sample,main,count]=[".bp-sample",".bp-main",".bp-count"].map(q=>r(li.querySelector(q)));
        if(sample.right>main.left+0.5||main.right>count.left+0.5)problems.push(id);
      }
      for(const row of panel.querySelectorAll(".bp-texture")){
        const box=r(row);
        if(box.left<dividerLeft-0.5||box.right>dividerRight+0.5||row.scrollWidth>row.clientWidth)
          problems.push("texture row");
        const range=document.createRange();
        range.selectNodeContents(row.querySelector(".bp-texture-name"));
        if(range.getClientRects().length!==1)problems.push("texture name wraps");
      }
      return problems;
    });
    assert.deepEqual(await layout(),[]);
    await drag(-20);
    await page.mouse.up();
    await page.waitForFunction(()=>brushDraws.rows>=2&&brushDraws.large>=4);
    assert.equal(await width(),390);
    assert.deepEqual(await slot(),[52,16,52,16]);
    assert.deepEqual(await largeSlots(),wideLargeSlots);
    assert.deepEqual(await layout(),[]);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
