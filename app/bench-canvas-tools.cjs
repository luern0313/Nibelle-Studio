"use strict";
// node app/bench-canvas-tools.cjs [output-directory] [--baseline previous/index.html] (--art-dir directory | --stress-only)
// Opens the shipped offline page. Pointer, wheel, toolbar and tree input are real
// Chromium events; the scene/camera taps below only read the Studio's live state.
const {studioPath}=require("./tests/studio-entry.cjs");
const assert=require("node:assert/strict"),path=require("node:path");
const {tmpdir}=require("node:os");
const {mkdir,readFile,writeFile}=require("node:fs/promises"),{pathToFileURL}=require("node:url");
const {createHash}=require("node:crypto"),{parseArgs}=require("node:util");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const {PNG}=require("playwright-core/lib/utilsBundle");
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {values,positionals}=parseArgs({options:{baseline:{type:"string"},"art-dir":{type:"string"},"stress-only":{type:"boolean"}},allowPositionals:true});
if(!values["stress-only"]&&!values["art-dir"])throw Error("请用 --art-dir 指定包含 image_434.nibl 和 image_439.nibl 的目录，或用 --stress-only 只测压力场景");
const out=path.resolve(positionals[0]??path.join(tmpdir(),"nibelle-canvas-tools"));
const current=studioPath;
const viewport={width:1440,height:900};
const files=[
  {id:"434",target:"right-ringlets-middle-ringlet-edge-7",hover:"right-ringlets-crease-12",large:"stockings"},
  {id:"439",target:"portrait-face",leaf:"face-1",large:"fringe-main"}
];
const settle=p=>p.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact",null,{timeout:120000});
const frames=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
const row=(p,id)=>p.locator('.layer-row[data-layer-id="'+id+'"]');

function summary(values){
  assert.ok(values.length,"计时没有取得样本");
  const sorted=[...values].sort((a,b)=>a-b);
  const q=ratio=>Number(sorted[Math.max(0,Math.ceil(sorted.length*ratio)-1)].toFixed(2));
  return {samples:sorted.length,p50:q(.5),p95:q(.95),max:q(1)};
}
async function attach(p){
  await p.evaluate(()=>{
    const bench=window.canvasBench={},open=LayerPanel.prototype.open,draw=GpuCameraPreview.prototype.draw;
    LayerPanel.prototype.open=function(scene,...args){bench.scene=scene;bench.panel=this;return open.call(this,scene,...args);};
    GpuCameraPreview.prototype.draw=function(view,camera,...args){bench.camera=camera;return draw.call(this,view,camera,...args);};
    bench.item=id=>[...LayerStack.forScene(bench.scene).items.values()].find(item=>item.node.a.id===id);
    bench.project=(x,y)=>{
      const c=bench.camera,r=document.querySelector("#stage").getBoundingClientRect();
      return [r.x+(c.s*x+c.x)/devicePixelRatio,r.y+(c.s*y+c.y)/devicePixelRatio];
    };
    bench.box=item=>{
      const b=item.node.bounds,m=bench.scene.fit.multiply(LayerModel.worldMatrix(item));
      const pts=[[b.x,b.y],[b.x+b.w,b.y],[b.x,b.y+b.h],[b.x+b.w,b.y+b.h]].map(([x,y])=>m.transformPoint({x,y}));
      const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
      return {x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
    };
  });
}
async function focus(p,id){
  await p.keyboard.press("f");await frames(p);
  const {point,center,delta}=await p.evaluate(id=>{
    const b=canvasBench.box(canvasBench.item(id)),stage=document.querySelector("#stage").getBoundingClientRect();
    const zoom=canvasBench.camera.s/devicePixelRatio,desired=Math.min(stage.width*.62/b.w,stage.height*.65/b.h);
    return {point:canvasBench.project(b.x+b.w/2,b.y+b.h/2),center:[stage.x+stage.width/2,stage.y+stage.height/2],
      delta:-Math.log(desired/zoom)/.003};
  },id);
  await p.mouse.move(...point);await p.mouse.down();await p.mouse.move(...center,{steps:6});await p.mouse.up();
  for(let remaining=delta;Math.abs(remaining)>1;){
    const step=Math.sign(remaining)*Math.min(Math.abs(remaining),190);
    await p.mouse.wheel(0,step);await frames(p);remaining-=step;
  }
  await settle(p);
}
async function findPoint(p,id){
  return p.evaluate(id=>{
    const b=canvasBench,item=b.item(id),box=b.box(item),tolerance=3*devicePixelRatio/b.camera.s;
    const candidates=[];
    if(item.node.type==="path"){
      const path=document.createElementNS("http://www.w3.org/2000/svg","path");
      path.setAttribute("d",item.node.a.d);
      const m=b.scene.fit.multiply(LayerModel.worldMatrix(item)),length=path.getTotalLength();
      for(let i=0;i<101;i++)candidates.push(m.transformPoint(path.getPointAtLength(length*((i+50)%101)/100)));
    }
    for(let i=0;i<25;i++)for(let j=0;j<25;j++){
      candidates.push({x:box.x+box.w*((i+12)%25+.5)/25,y:box.y+box.h*((j+12)%25+.5)/25});
    }
    const stage=document.querySelector("#stage").getBoundingClientRect(),origin=b.project(0,0);
    const zoom=b.camera.s/devicePixelRatio;
    for(const {x,y} of candidates){
      const point=b.project(x,y).map(Math.round);
      if(point[0]<=stage.left||point[0]>=stage.right||point[1]<=stage.top||point[1]>=stage.bottom)continue;
      const hit=CanvasHitTest.at(b.scene,(point[0]-origin[0])/zoom,(point[1]-origin[1])/zoom,tolerance);
      if(hit&&(!item.node.path||hit===item))return {point,key:hit.key,id:hit.node.a.id??hit.name,
        documentPoint:[(point[0]-origin[0])/zoom,(point[1]-origin[1])/zoom]};
    }
    throw Error("没有找到可点击的对象 "+id);
  },id);
}
async function figureTarget(p,spec){
  if(!spec.leaf)return findPoint(p,spec.target);
  // A fixed probe at the group bounds' centre, independent of the picker.
  // The authored hierarchy is portrait-face > face > face-1.
  return p.evaluate(({target,leaf})=>{
    const b=canvasBench.box(canvasBench.item(target)),item=canvasBench.item(leaf);
    if(item.parent.node.a.id!=="face"||item.parent.parent.node.a.id!==target)throw Error("439 脸部样例的结构有变");
    const documentPoint=[b.x+b.w/2,b.y+b.h/2];
    return {point:canvasBench.project(...documentPoint).map(Math.round),documentPoint,key:item.key,id:leaf};
  },spec);
}
async function repeatProbe(p,id,documentPoint){
  return p.evaluate(({id,documentPoint})=>({id,documentPoint,key:canvasBench.item(id).key,
    point:canvasBench.project(...documentPoint).map(Math.round)}),{id,documentPoint});
}
async function screenshot(p,spec,dir,before){
  await focus(p,spec.target);
  const hit=before&&!spec.leaf?await repeatProbe(p,spec.target,before.clickDocumentPoint):await figureTarget(p,spec);
  await p.mouse.click(...hit.point);
  await p.locator('#selectionOverlay [data-selection="'+hit.key+'"]').waitFor({state:"attached"});
  assert.equal(await p.locator('.layer-row[aria-selected="true"]').getAttribute("data-key"),hit.key);
  if(!spec.hover){
    await row(p,spec.target).locator(".layer-name").click();
    await p.locator("#selectionOverlay [data-selection] .so-box").waitFor({state:"visible"});
  }
  let next=hit;
  if(spec.hover)next=before?await repeatProbe(p,spec.hover,before.hoverDocumentPoint):await findPoint(p,spec.hover);
  await p.mouse.move(...next.point);
  await p.locator('#selectionOverlay [data-hover="'+next.key+'"] path.so-hover').waitFor({state:"attached"});
  const selectedId=await p.locator('.layer-row[aria-selected="true"]').getAttribute("data-layer-id");
  const filename=spec.id+"-选择与悬停.png";
  await settle(p);
  const stable=await p.waitForFunction(()=>{
    const {scroll,thumbnails}=canvasBench.panel,view=scroll.getBoundingClientRect();
    if(thumbnails.paused||thumbnails.scheduled||thumbnails.drawing||thumbnails.pending.size)return false;
    if(scroll.getAnimations({subtree:true}).some(a=>a.animationName==="lp-flash"&&a.playState==="running"))return false;
    let visible=0,painted=0;
    for(const [item,kinds] of thumbnails.slots){
      for(const [kind,slot] of kinds){
        const rect=slot.getBoundingClientRect();
        if(rect.height<=0||rect.bottom<=view.top||rect.top>=view.bottom)continue;
        visible++;
        if(!thumbnails.images.get(item)?.has(kind))return false;
        // An empty geometric group has a completed, deliberately blank thumbnail.
        if(thumbnails.get(item,kind)==="")continue;
        if(!slot.querySelector("canvas"))return false;
        painted++;
      }
    }
    const selected=scroll.querySelector('[aria-selected="true"]').getBoundingClientRect();
    if(!visible||selected.top<view.top||selected.bottom>view.bottom)return false;
    return {visible,painted,selectedRowPosition:Number(((selected.top+selected.height/2-view.top)/view.height).toFixed(3))};
  },null,{timeout:120000});
  const sidebar=await stable.jsonValue();await stable.dispose();
  if(spec.hover)assert.ok(Math.abs(sidebar.selectedRowPosition-.5)<.1,"从画布点中的笔迹应居中定位");
  await p.locator("#toast").waitFor({state:"hidden"});
  await p.screenshot({path:path.join(dir,filename)});
  return {filename,clicked:hit.id,selected:selectedId,hover:next.id,sidebar,
    clickDocumentPoint:hit.documentPoint,hoverDocumentPoint:next.documentPoint,stage:await p.locator("#stage").boundingBox()};
}
async function narrowSidebar(p,spec){
  await p.locator("#sidebarResize").press("Home");await frames(p);
  const sidebarWidth=Math.round((await p.locator("#aside").boundingBox()).width);
  assert.equal(sidebarWidth,230);
  await p.locator('#layerPanel [data-act="collapse"]').click();
  await p.locator("#hide").click();await frames(p);
  await focus(p,spec.target);
  const hit=await figureTarget(p,spec);
  await p.mouse.click(...hit.point);
  await p.locator('#selectionOverlay [data-selection="'+hit.key+'"]').waitFor({state:"attached"});
  assert.ok(!await p.locator("#aside").isVisible());
  await p.locator("#info").click();
  await p.waitForFunction(key=>{
    const bounds=document.querySelector("#layerScroll").getBoundingClientRect();
    const row=document.querySelector('.layer-row[aria-selected="true"]');
    const rect=row?.getBoundingClientRect();
    return row?.dataset.key===key&&rect.height>0&&rect.top>=bounds.top&&rect.bottom<=bounds.bottom;
  },hit.key);
  assert.equal(Math.round((await p.locator("#aside").boundingBox()).width),sidebarWidth);
  return {sidebarWidth,revealed:hit.id};
}
async function measureHit(p){
  const data=await p.evaluate(()=>{
    const scene=canvasBench.scene,points=[],top=[],stack=[],tolerance=3*devicePixelRatio/canvasBench.camera.s;
    let seed=7;
    const rand=()=>(seed=seed*16807%2147483647)/2147483647;
    for(let i=0;i<400;i++)points.push([rand()*scene.width,rand()*scene.height]);
    for(const [x,y] of points){const t=performance.now();CanvasHitTest.at(scene,x,y,tolerance);top.push(performance.now()-t);}
    for(const [x,y] of points){const t=performance.now();CanvasHitTest.stackAt(scene,x,y,tolerance);stack.push(performance.now()-t);}
    const items=LayerStack.forScene(scene).items;
    return {items:items.size,shapes:[...items.values()].filter(it=>it.node.path).length,top,stack};
  });
  return {items:data.items,shapes:data.shapes,topmostMs:summary(data.top),allHitsMs:summary(data.stack)};
}
async function measureHover(p){
  const points=await p.evaluate(()=>{
    const bench=canvasBench,stage=document.querySelector("#stage");
    const selection=document.querySelector("#selectionOverlay [data-selection]");
    const originals=selection?[...selection.querySelectorAll("*")]:[];
    const frameTimes=[],latencies=[],hoverKeys=new Set();
    let first,last,added=0,removed=0,updates=0;
    const observer=new MutationObserver(records=>{
      for(const record of records){added+=record.addedNodes.length;removed+=record.removedNodes.length;}
    });
    if(selection)observer.observe(selection,{childList:true,subtree:true});
    // Window receives the bubbling event after Studio's stage listener has queued
    // the hover update. The following rAF reads its laid-out SVG before presentation.
    const move=e=>{
      if(e.target!==stage&&!stage.contains(e.target))return;
      const start=e.timeStamp;
      first??=start;last=start;
      requestAnimationFrame(()=>{
        const hover=document.querySelector("#selectionOverlay [data-hover]");
        if(hover){hover.getBoundingClientRect();hoverKeys.add(hover.dataset.hover);}
        latencies.push(performance.now()-start);updates++;
      });
    };
    let raf=0;
    const tick=t=>{frameTimes.push(t);raf=requestAnimationFrame(tick);};
    raf=requestAnimationFrame(tick);window.addEventListener("pointermove",move);
    bench.stop=()=>{
      cancelAnimationFrame(raf);window.removeEventListener("pointermove",move);observer.disconnect();
      const frames=frameTimes.filter(t=>t>=first&&t<=last);
      const now=document.querySelector("#selectionOverlay [data-selection]");
      return {intervals:frames.slice(1).map((t,i)=>t-frames[i]),latencies,updates,distinctHover:hoverKeys.size,
        selectionNodes:originals.length,added,removed,retained:selection===now&&originals.every(n=>now.contains(n))};
    };
    const points=[];
    for(let i=0;i<96;i++){
      const x=(.5+.28*Math.sin(i*.123))*bench.scene.width,y=(.48+.29*Math.sin(i*.172+.2))*bench.scene.height;
      points.push(bench.project(x,y));
    }
    return points;
  });
  for(const [x,y] of points)await p.mouse.move(x,y);
  await frames(p);
  const {intervals,latencies,...result}=await p.evaluate(()=>canvasBench.stop());
  assert.ok(result.distinctHover>=5&&result.updates>=points.length*.9,JSON.stringify(result));
  assert.ok(result.retained&&!result.added&&!result.removed,"悬停时重建了选中组");
  return {...result,frameIntervalMs:summary(intervals),inputToLayoutMs:summary(latencies)};
}
async function measure(browser,spec,pageFile,dir,before){
  const p=await browser.newPage({viewport,deviceScaleFactor:1}),errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try{
    await p.goto(pathToFileURL(pageFile).href);
    if(!await gpuAvailable(p))throw Error("需要硬件 WebGPU");
    await attach(p);
    await p.locator("#file").setInputFiles(path.resolve(values["art-dir"],"image_"+spec.id+".nibl"));
    await settle(p);
    await p.locator("#selectTool").click();
    const visual=await screenshot(p,spec,dir,before);
    await p.keyboard.press("f");await p.keyboard.press("Escape");await frames(p);await settle(p);
    const geometry=await measureHit(p),emptySelection=await measureHover(p);
    await row(p,spec.large).locator(".layer-name").click();
    await p.locator("#selectionOverlay [data-selection] .so-box").waitFor({state:"visible"});
    const largeGroup=await measureHover(p);
    assert.ok(largeGroup.selectionNodes>50);
    const narrow=await narrowSidebar(p,spec);
    assert.deepEqual(errors,[]);
    return {artwork:spec.id,visual,...geometry,emptySelection,largeGroup:{id:spec.large,...largeGroup},narrow};
  }finally{await p.close();}
}
async function loadSynthetic(p,name,body){
  const xml='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="200" height="180">'+
    '<rect id="back" width="200" height="180" fill="white"/>'+body+'</svg>';
  await p.locator("#file").setInputFiles({name,mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
  await p.waitForFunction(name=>document.querySelector("#filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",name,{timeout:120000});
}
async function sharedAlpha(p){
  const shapes=Array.from({length:900},(_,i)=>'<rect x="'+(i%2?170:20)+'" y="'+(10+i%150)+'" width="2" height="2"/>').join("");
  const uses=Array.from({length:18},(_,i)=>'<rect id="use-'+i+'" width="196" height="170" nib:alphaTo="#base"/>').join("");
  await loadSynthetic(p,"shared-alpha.svg",'<g id="base">'+shapes+'</g>'+uses);
  const data=await p.evaluate(()=>{
    const scene=canvasBench.scene,times=[],all=[];
    for(let i=0;i<9;i++)CanvasHitTest.at(scene,100+i,65+i,.75);
    for(let i=0;i<27;i++){
      const x=100+i%9,y=65+i%9;
      let t=performance.now();const top=CanvasHitTest.at(scene,x,y,.75);times.push(performance.now()-t);
      t=performance.now();const layers=CanvasHitTest.stackAt(scene,x,y,.75);all.push(performance.now()-t);
      if(top?.node.a.id!=="back"||layers.length!==1)throw Error("共享 Alpha 空隙命中错误");
    }
    // Count geometric predicates separately so the instrumentation never affects timings.
    const prototypes=[globalThis.CanvasRenderingContext2D?.prototype,globalThis.OffscreenCanvasRenderingContext2D?.prototype].filter(Boolean);
    const restore=[];let predicates=0;
    try{
      for(const proto of new Set(prototypes))for(const name of ["isPointInPath","isPointInStroke"]){
        const original=proto[name];
        proto[name]=function(...args){predicates++;return original.apply(this,args);};
        restore.push(()=>{proto[name]=original;});
      }
      CanvasHitTest.at(scene,104,69,.75);
    }finally{for(const reset of restore.reverse())reset();}
    const covered=CanvasHitTest.stackAt(scene,20.5,10.5,0).map(item=>item.node.a.id);
    return {times,all,predicates,layersAtCoveredPoint:covered.length,coveredTop:covered[0]};
  });
  assert.equal(data.coveredTop,"use-17");assert.equal(data.layersAtCoveredPoint,25);
  return {shapes:900,alphaReferences:18,emptyTop:"back",coveredTop:data.coveredTop,coveredLayers:data.layersAtCoveredPoint,
    emptyHitPredicates:data.predicates,topmostMs:summary(data.times),allHitsMs:summary(data.all)};
}
async function sharedResource(p,kind){
  const mask=kind==="mask";
  const shapes=Array.from({length:900},(_,i)=>'<rect x="'+(i%2?170:20)+'" y="'+(10+i%150)+'" width="2" height="2" fill="white"/>').join("");
  const definition=mask?'<mask id="resource" mask-type="alpha" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse" x="0" y="0" width="196" height="170">':'<clipPath id="resource">';
  const uses=Array.from({length:18},(_,i)=>'<rect id="use-'+i+'" width="196" height="170" transform="translate('+(mask?i*3:0)+' 0)" '+
    (mask?'mask':'clip-path')+'="url(#resource)"/>').join("");
  await loadSynthetic(p,kind+".svg","<defs>"+definition+shapes+"</"+kind+"></defs>"+uses);
  const data=await p.evaluate(mask=>{
    const scene=canvasBench.scene;
    const probes=Array.from({length:18},(_,i)=>({x:20.5+(mask?3*i:0),y:10.5,
      ids:mask?["use-"+i,"back"]:[...Array.from({length:18},(_,i)=>"use-"+(17-i)),"back"]}));
    const empty=Array.from({length:9},(_,i)=>({x:100+i,y:65+i,ids:["back"]}));
    function confirm(probe){
      const {x,y,ids}=probe,top=CanvasHitTest.at(scene,x,y,.75)?.node.a.id;
      const all=CanvasHitTest.stackAt(scene,x,y,.75).map(item=>item.node.a.id);
      if(top!==ids[0]||JSON.stringify(all)!==JSON.stringify(ids))throw Error("资源定位/层序错误 "+JSON.stringify({x,y,top,all,ids}));
    }
    for(const probe of [...probes,...empty])confirm(probe);
    // All translated owners retain the same source, but a point between adjacent
    // 2px rectangles belongs only to the paper. A cache keyed just by id fails here.
    if(mask)for(let i=0;i<17;i++)confirm({x:22.5+3*i,y:10.5,ids:["back"]});
    function timed(points){
      const top=[],all=[];
      for(let i=0;i<36;i++){
        const {x,y}=points[i%points.length];
        let t=performance.now();CanvasHitTest.at(scene,x,y,.75);top.push(performance.now()-t);
        t=performance.now();CanvasHitTest.stackAt(scene,x,y,.75);all.push(performance.now()-t);
      }
      return {top,all};
    }
    const emptyTimes=timed(empty),coveredTimes=timed(probes);
    // Count native method calls in separate lookups after timing. Each installed
    // wrapper is removed before continuing to another resource or Studio page.
    let work;
    const restore=[];
    function count(proto,method,counter){
      while(proto&&!Object.hasOwn(proto,method))proto=Object.getPrototypeOf(proto);
      if(!proto)return;
      const original=proto[method];
      proto[method]=function(...args){work[counter]++;return original.apply(this,args);};
      restore.push(()=>{proto[method]=original;});
    }
    function measured(lookup,{x,y}){
      work={pathPredicates:0,matrixProducts:0,matrixInverses:0,pointsTransformed:0};
      lookup(scene,x,y,.75);
      return work;
    }
    try{
      // Both compared pages use a detached HTML canvas for geometric predicates.
      // Older Studio pages may use an offscreen 2D context instead.
      for(const ctx of [globalThis.CanvasRenderingContext2D,globalThis.OffscreenCanvasRenderingContext2D]){
        count(ctx?.prototype,"isPointInPath","pathPredicates");count(ctx?.prototype,"isPointInStroke","pathPredicates");
      }
      for(const [method,counter] of [["multiply","matrixProducts"],["inverse","matrixInverses"],["transformPoint","pointsTransformed"]]){
        count(DOMMatrix.prototype,method,counter);
      }
      const calls=probe=>({topmost:measured(CanvasHitTest.at,probe),allHits:measured(CanvasHitTest.stackAt,probe)});
      return {emptyTimes,coveredTimes,emptyWork:calls(empty[4]),coveredWork:calls(probes.at(-1)),coveredIds:probes.at(-1).ids};
    }finally{for(const undo of restore.reverse())undo();}
  },mask);
  const timing=v=>({topmostMs:summary(v.top),allHitsMs:summary(v.all)});
  return {shapes:900,owners:18,ownerTranslationStep:mask?3:0,
    empty:{example:[104,69],expected:["back"],...timing(data.emptyTimes),work:data.emptyWork},
    covered:{example:[mask?71.5:20.5,10.5],expected:data.coveredIds,...timing(data.coveredTimes),work:data.coveredWork},
    ...(mask?{distinctOwnerProbes:18,interveningGaps:17}:{})};
}
async function longSelection(p){
  const route="M0 0"+"Q.4 1 .8 0Q.3 1 0 0".repeat(4096);
  await loadSynthetic(p,"8192-curves.svg",'<path id="long" d="'+route+'" fill="none" stroke="blue" stroke-width=".2"/>');
  await p.locator("#selectTool").click();
  const times=[];
  for(let i=0;i<9;i++){
    await row(p,"back").locator(".layer-name").click();
    await p.evaluate(()=>{
      // Capture at the tree and read layout after Studio's bubbling click listener.
      const tree=document.querySelector("#layerTree");
      tree.addEventListener("click",()=>{
        const start=performance.now();
        window.addEventListener("click",()=>{
          document.querySelector("#selectionOverlay [data-selection]").getBoundingClientRect();
          canvasBench.clickMs=performance.now()-start;
        },{once:true});
      },{capture:true,once:true});
    });
    await row(p,"long").locator(".layer-name").click();
    times.push(await p.evaluate(()=>canvasBench.clickMs));
  }
  const metrics=await p.evaluate(()=>{
    const svg=document.querySelector("#selectionOverlay"),layer=svg.querySelector("[data-selection]");
    const count=selector=>[...layer.querySelectorAll(selector)].reduce((sum,n)=>sum+
      (n.tagName==="path"?(n.getAttribute("d").match(/M/g)??[]).length:1),0);
    return {overlayElements:svg.querySelectorAll("*").length,anchors:count(".so-anchor"),
      controls:count(".so-ctrl"),arrows:count(".so-arrow"),selected:canvasBench.panel.doc.stack.selected.node.a.id};
  });
  assert.equal(metrics.selected,"long");assert.equal(metrics.anchors,8193);
  assert.equal(metrics.controls,2);assert.equal(metrics.arrows,1);
  return {segments:8192,...metrics,treeClickToLayoutMs:summary(times)};
}
// These cases distinguish early rejection from a full stroke/coverage search.
// The opening measurement stops after the worker has returned scene metadata.
async function edgeCosts(page){
  const results=await page.evaluate(async()=>{
    const paper='<rect id="back" width="240" height="150" fill="white"/>';
    const open=body=>StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="150">'+paper+body+'</svg>');
    async function pickCost(body){
      const scene=await open(body);
      try{
        const times=[];
        for(let i=-3;i<27;i++){
          const start=performance.now(),item=CanvasHitTest.at(scene,106+Math.abs(i)%5*.5,46.5,3);
          const ms=performance.now()-start;
          if(item?.node.a.id!=="back")throw Error("空白处误选了 "+item?.node.a.id);
          if(i>=0)times.push(ms);
        }
        return times;
      }finally{StudioGpu.release(scene);}
    }
    const hatch=Array.from({length:360},(_,i)=>'<path d="M20 '+(45+i/90)+'H160" fill="none" stroke="black" stroke-width=".15"/>').join("");
    const far=await pickCost('<defs><clipPath id="left"><rect x="5" y="16" width="28" height="110"/></clipPath></defs><g clip-path="url(#left)">'+hatch+'</g>');
    const layers=Array.from({length:3000},(_,i)=>'<rect x="'+i%8+'" y="'+i%16+'" width="180" height="105" fill="'+(i===2999?"black":"white")+'"/>').join("");
    const owners=Array.from({length:18},(_,i)=>'<rect width="200" height="110" mask="url(#dense)" transform="translate('+i+' 0)"/>').join("");
    const dense=await pickCost('<defs><mask id="dense" maskUnits="userSpaceOnUse" x="0" y="0" width="250" height="120">'+layers+'</mask></defs>'+owners);
    const grid='<g display="none" stroke="black" fill="none" stroke-dasharray="1 1">'+
      Array.from({length:64},(_,i)=>'<path d="M1 '+(i+1)+'H1000"/>').join("")+'</g>';
    const opening=[];let initialDashChars=0;
    for(let i=-1;i<7;i++){
      const start=performance.now(),scene=await open(grid);
      try{
        if(i>=0)opening.push(performance.now()-start);
        initialDashChars=scene.tree.painted.at(-1).painted.reduce((n,c)=>n+(c.dashCenter?.length??0),0);
      }finally{StudioGpu.release(scene);}
    }
    return {far,dense,opening,initialDashChars};
  });
  return {distantClippedHatch:summary(results.far),opaqueMaskTop:summary(results.dense),
    hiddenDashOpen:summary(results.opening),initialDashChars:results.initialDashChars};
}
async function denseDashes(p){
  const curves=180,longSegments=512;
  // These paths are visible layers outside the artboard. The view request can
  // then measure queue contention without also tessellating their strokes.
  const paths=Array.from({length:curves},(_,i)=>'<path d="M300 '+i+'Q1300 '+(i+30)+' 2300 '+i+'"/>').join("");
  const long='<path d="M300 120'+" Q310 150 320 120 Q310 150 300 120".repeat(longSegments/2)+'"/>';
  await p.locator("#panTool").click();
  await loadSynthetic(p,"dense-dashes.svg",
    '<g fill="none" stroke="black" stroke-dasharray="1 1">'+long+paths+'</g>'+
    '<path id="probe" d="M20 80H170" fill="none" stroke="blue" stroke-width="2" stroke-dasharray="12 18"/>');
  await p.evaluate(()=>{
    const post=Worker.prototype.postMessage,scene=canvasBench.scene;
    const work=canvasBench.denseDashes={batches:[],restore:()=>{Worker.prototype.postMessage=post;}};
    Worker.prototype.postMessage=function(message,...args){
      if(message.op==="dashCenters"){
        const batch={strokes:message.args.indices.length,start:performance.now()};
        work.batches.push(batch);
        this.addEventListener("message",function receive(event){
          if(event.data.id!==message.id)return;
          this.removeEventListener("message",receive);
          batch.end=performance.now();
          batch.interrupted=Boolean(event.data.cancelled);
        });
        if(work.batches.length===1)queueMicrotask(async()=>{
          work.viewStart=performance.now();
          try{
            const image=await StudioGpu.renderBitmap(scene,12,12,new DOMMatrix(),"{}",{priority:"view"});
            image.close();
            work.viewEnd=performance.now();
          }catch(error){work.error=String(error);}
        });
      }
      return post.call(this,message,...args);
    };
  });
  try{
    await p.locator("#selectTool").click();
    await p.waitForFunction(()=>{
      const {denseDashes:work,scene}=canvasBench;
      return work.error||work.viewEnd&&scene.dashed.every(node=>node.dashCenter!==undefined);
    },null,{timeout:120000});
    return await p.evaluate(({curves,longSegments})=>{
      const {scene,denseDashes:work}=canvasBench;
      if(work.error)throw Error(work.error);
      if(CanvasHitTest.at(scene,24,80,0)?.node.a.id!=="probe"||
          CanvasHitTest.at(scene,38,80,0)?.node.a.id!=="back")throw Error("虚线实段或空隙命中错误");
      const {batches,viewStart,viewEnd}=work,ready=batches.at(-1).end;
      const complete=batches.filter(b=>!b.interrupted);
      const ms=value=>Math.round(value*100)/100;
      return {curves,longSegments,batches:complete.length,interrupted:batches.length-complete.length,
        batchesBeforeViewport:complete.filter(b=>b.end<=viewEnd).length,
        maxStrokesPerBatch:Math.max(...batches.map(b=>b.strokes)),
        maxBatchMs:ms(Math.max(...batches.map(b=>b.end-b.start))),
        viewportMs:ms(viewEnd-viewStart),preparationMs:ms(ready-batches[0].start),viewportBeforeDashReady:viewEnd<ready};
    },{curves,longSegments});
  }finally{await p.evaluate(()=>canvasBench.denseDashes.restore());}
}
async function stress(browser,pageFile){
  const p=await browser.newPage({viewport,deviceScaleFactor:1}),errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  try{
    await p.goto(pathToFileURL(pageFile).href);
    if(!await gpuAvailable(p))throw Error("需要硬件 WebGPU");
    const worker=await p.evaluate(()=>StudioGpu.prefetchEnabled);
    await attach(p);
    const shared=await sharedAlpha(p),long=await longSelection(p);
    const clip=await sharedResource(p,"clipPath"),mask=await sharedResource(p,"mask"),edges=await edgeCosts(p);
    const dashes=worker?await denseDashes(p):{skipped:"需要 Worker WebGPU"};
    assert.deepEqual(errors,[]);
    return {htmlSha256:createHash("sha256").update(await readFile(pageFile)).digest("hex"),
      sharedAlpha:shared,longSelection:long,sharedClipPath:clip,translatedMask:mask,edges,denseDashes:dashes};
  }finally{await p.close();}
}
async function visualDifference(baseDir,finalDir,before,after){
  const old=PNG.sync.read(await readFile(path.join(baseDir,before.filename)));
  const fresh=PNG.sync.read(await readFile(path.join(finalDir,after.filename)));
  assert.deepEqual([fresh.width,fresh.height],[old.width,old.height]);
  assert.deepEqual(after.stage,before.stage,"对照截图需要相同的画布范围");
  const {x,y,width,height}=before.stage;
  const left=Math.ceil(x),top=Math.ceil(y),right=Math.floor(x+width),bottom=Math.floor(y+height);
  let changed=0,overEight=0;
  for(let row=top;row<bottom;row++)for(let col=left;col<right;col++){
    const i=4*(row*old.width+col);
    const delta=Math.max(Math.abs(old.data[i]-fresh.data[i]),Math.abs(old.data[i+1]-fresh.data[i+1]),Math.abs(old.data[i+2]-fresh.data[i+2]));
    if(delta>0)changed++;
    if(delta>8)overEight++;
  }
  return {canvasPixels:(right-left)*(bottom-top),differentRgbPixels:changed,pixelsOver8ChannelDelta:overEight};
}
(async()=>{
  const baseline=values.baseline&&path.resolve(values.baseline);
  const results=baseline?path.join(out,"本轮对照"):out;
  await mkdir(results,{recursive:true});
  const browser=await chromium.launch(launchOptions());
  try{
    const environment={browser:browser.version(),viewport,deviceScaleFactor:1};
    if(!values["stress-only"]){
      const archive=baseline?path.join(results,"修复前"):null,final=baseline?path.join(results,"修复后"):results;
      if(archive)await mkdir(archive,{recursive:true});
      await mkdir(final,{recursive:true});
      const report={...environment,works:[]};
      if(baseline)report.beforeHtmlSha256=createHash("sha256").update(await readFile(baseline)).digest("hex");
      report.afterHtmlSha256=createHash("sha256").update(await readFile(current)).digest("hex");
      for(const spec of files){
        const before=baseline?await measure(browser,spec,baseline,archive):null;
        const after=await measure(browser,spec,current,final,before?.visual);
        if(before){
          for(const field of ["clicked","selected","hover"])assert.equal(after.visual[field],before.visual[field]);
          const difference=await visualDifference(archive,final,before.visual,after.visual);
          report.works.push({artwork:spec.id,before,after,difference});
          console.log(spec.id,JSON.stringify({before:before.topmostMs,after:after.topmostMs,difference}));
        }else{report.works.push(after);console.log(JSON.stringify(after));}
      }
      await writeFile(path.join(results,baseline?"实稿对照.json":"画布工具实测.json"),JSON.stringify(report,null,2)+"\n","utf8");
    }
    const complex={...environment};
    if(baseline)complex.before=await stress(browser,baseline);
    complex.after=await stress(browser,current);
    if(!complex.after.denseDashes.skipped){
      assert.ok(complex.after.denseDashes.viewportBeforeDashReady,"视口绘制应能穿插在密集虚线准备之间");
    }
    if(complex.before){
      assert.ok(complex.after.sharedAlpha.emptyHitPredicates<=complex.before.sharedAlpha.emptyHitPredicates);
      assert.ok(complex.after.longSelection.overlayElements<=complex.before.longSelection.overlayElements);
      assert.ok(complex.after.sharedClipPath.empty.work.allHits.pathPredicates<=complex.before.sharedClipPath.empty.work.allHits.pathPredicates);
      assert.ok(complex.after.translatedMask.empty.work.allHits.matrixProducts<=complex.before.translatedMask.empty.work.allHits.matrixProducts);
    }
    console.log(JSON.stringify(complex));
    await writeFile(path.join(results,baseline?"复杂画稿对照.json":"复杂画稿实测.json"),JSON.stringify(complex,null,2)+"\n","utf8");
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
