"use strict";

const test=require("node:test"),assert=require("node:assert/strict");
const {mkdir,readFile,writeFile}=require("node:fs/promises");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const {gpuAvailable,expectCenter,installGPUReadback}=require("./tests/gpu-view.cjs");
const {native,shaderWorkdir}=require("./tests/shader-study.cjs");
const {PNG}=require("playwright-core/lib/utilsBundle");

const source=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="240" height="160" viewBox="">
  <defs><clipPath id="clip"><rect x="110" y="15" width="15" height="35"/></clipPath>
    <mask id="mask" mask-type="alpha" maskUnits="userSpaceOnUse" maskContentUnits="objectBoundingBox"><g><rect width=".5" height="1" fill="white"/></g></mask></defs>
  <rect id="back" width="240" height="160" fill="white"/>
  <g id="outer" transform="translate(16 12)"><g id="rig">
    <rect id="under" x="12" y="12" width="48" height="36" fill="red"/>
    <path id="front" data-paint-role="light" d="M12 12H60V48H12Z" fill="blue"/>
    <path id="curve" d="M8 78Q32 42 56 78" fill="none" stroke="black" stroke-width="1"/>
    <g opacity="0"><g><rect id="invisible-child" x="5" y="2" width="90" height="36" fill="black"/></g></g>
  </g></g>
  <rect id="clipped" x="100" y="10" width="42" height="44" clip-path="url(#clip)" fill="red"/>
  <rect id="base" x="115" y="76" width="15" height="20" fill="lime"/>
  <rect id="ref" x="100" y="71" width="40" height="30" nib:clipTo="#base" fill="blue"/>
  <rect id="masked" x="164" y="65" width="48" height="34" mask="url(#mask)" fill="purple"/>
</svg>`;
const row=(p,id)=>p.locator('.layer-row[data-layer-id="'+id+'"]');
const selection=p=>p.locator("#selectionOverlay [data-selection]");
const overlay=p=>p.locator("#selectionOverlay");
const frames=p=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
async function open(p,name){
  await p.locator("#file").setInputFiles({name,mimeType:"image/svg+xml",buffer:Buffer.from(source)});
  await p.waitForFunction(name=>document.querySelector("#filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",name);
}
// The synthetic page is fully in view, so the checkerboard bounds equal document bounds.
async function project(p,x,y){
  return p.evaluate(([x,y])=>{
    const [w,h]=document.querySelector("#dims").textContent.match(/\d+/g).map(Number);
    const b=document.querySelector("#paper").getBoundingClientRect();
    return [b.x+x*b.width/w,b.y+y*b.height/h];
  },[x,y]);
}
async function countMarks(p,selector){
  return selection(p).locator(selector).evaluateAll(paths=>paths.reduce((sum,p)=>sum+(p.getAttribute("d").match(/M/g)||[]).length,0));
}
async function pick(p,x,y,id,modifiers=[]){
  const point=await project(p,x,y);
  for(const key of modifiers)await p.keyboard.down(key);
  try{await p.mouse.click(...point);}finally{for(const key of modifiers.toReversed())await p.keyboard.up(key);}
  await row(p,id).locator('xpath=self::*[@aria-selected="true"]').waitFor();
  const key=await row(p,id).getAttribute("data-key");
  await p.locator('#selectionOverlay [data-selection="'+key+'"]').waitFor({state:"attached"});
  return key;
}
async function exportPng(p){
  await p.locator("#export").click();
  const download=p.waitForEvent("download");
  await p.locator("#save").click();
  return readFile(await(await download).path());
}

test("离线 Studio 画布工具的指针、图层、覆盖层和多标签联动",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860},deviceScaleFactor:2,acceptDownloads:true});
    const errors=[];p.on("pageerror",e=>errors.push(e.message));
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    if(!await gpuAvailable(p)){t.skip("需要硬件 WebGPU");return;}
    await open(p,"first.svg");
    assert.equal(await p.locator("#panTool").getAttribute("aria-pressed"),"true");
    await p.mouse.click(...await project(p,40,36));
    assert.equal(await p.locator('.layer-row[aria-selected="true"]').count(),0);
    const original=await exportPng(p);
    await p.mouse.move(...await project(p,40,36));
    await p.keyboard.press("v");
    assert.equal(await p.locator("#selectTool").getAttribute("aria-pressed"),"true");
    const hover=p.locator("#selectionOverlay [data-hover]");
    await hover.locator("path.so-hover").waitFor({state:"visible"});
    const expected=await hover.getAttribute("data-hover");
    assert.equal(await pick(p,40,36,"front"),expected);
    assert.equal(await row(p,"outer").getAttribute("aria-expanded"),"true");
    assert.equal(await p.evaluate(()=>document.activeElement.id),"stage");
    assert.equal(await hover.locator("path.so-hover").count(),0);
    assert.equal(await countMarks(p,".so-anchor"),4);
    const [edgeX,edgeY]=await project(p,76,36);
    await p.mouse.click(edgeX+1,edgeY);
    await row(p,"back").locator('xpath=self::*[@aria-selected="true"]').waitFor();
    // Jitter within four CSS pixels is still a click, without moving the camera.
    const still=await p.locator("#paper").boundingBox(),inside=await project(p,40,36);
    await p.mouse.move(...inside);await p.mouse.down();await p.mouse.move(inside[0]+2,inside[1]+1);await p.mouse.up();
    await row(p,"front").locator('xpath=self::*[@aria-selected="true"]').waitFor();
    assert.deepEqual(await p.locator("#paper").boundingBox(),still);
    await pick(p,40,36,"under",["Alt"]);await pick(p,40,36,"back",["Alt"]);await pick(p,40,36,"front",["Alt"]);
    await pick(p,117,30,"clipped");await pick(p,138,30,"back");
    await pick(p,120,82,"ref");await pick(p,103,82,"back");
    await pick(p,170,80,"masked");await pick(p,201,80,"back");

    // Real pointer hits the open quadratic exactly halfway between its two ends.
    await pick(p,48,72,"curve");
    assert.equal(await countMarks(p,".so-anchor"),2);
    assert.equal(await countMarks(p,".so-ctrl"),1);
    assert.equal(await countMarks(p,".so-arrow"),1);
    async function startAligned(){
      const box=await selection(p).locator(".so-first").boundingBox(),[x,y]=await project(p,24,90);
      assert.ok(Math.hypot(box.x+box.width/2-x,box.y+box.height/2-y)<1,"起点应贴合平移和缩放后的原图坐标");
    }
    await startAligned();
    const [x,y]=await project(p,40,36);
    await p.mouse.move(x,y);await hover.locator("path.so-hover").waitFor({state:"visible"});
    const before=await p.locator("#paper").boundingBox();
    await p.mouse.down();await p.mouse.move(x+19,y+14,{steps:4});await p.mouse.up();
    await frames(p);
    assert.equal(await row(p,"curve").getAttribute("aria-selected"),"true");
    const after=await p.locator("#paper").boundingBox();
    assert.ok(after.x>before.x+15&&after.y>before.y+10);
    await p.mouse.move(...await project(p,40,36));await hover.locator("path.so-hover").waitFor({state:"visible"});
    await p.mouse.wheel(0,60);await frames(p);
    assert.equal(await hover.locator("path.so-hover").count(),0);
    await startAligned();
    assert.deepEqual(await exportPng(p),original,"选中和悬停不会被画进导出 PNG");
    // The reference can be viewed through the geometry; mask coverage stands alone.
    const reference='<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="magenta"/></svg>';
    await p.locator("#referenceFile").setInputFiles({name:"reference.svg",mimeType:"image/svg+xml",buffer:Buffer.from(reference)});
    const compare=p.locator("#compareReference");
    await p.waitForFunction(()=>!document.querySelector("#compareReference").disabled);
    await compare.focus();await p.keyboard.down("Space");
    await p.locator("#referenceView").waitFor({state:"visible"});
    assert.ok(await selection(p).locator(".so-first").isVisible());
    await expectCenter(p,[31,111,229,255],"#selectionOverlay .so-first");await p.keyboard.up("Space");
    const mask=row(p,"masked").locator('[data-action="mask-preview"][data-kind="mask"]');
    await mask.focus();await p.keyboard.down("Space");
    await p.locator("#maskView").waitFor({state:"visible"});assert.ok(!await selection(p).isVisible());
    await p.keyboard.up("Space");await selection(p).locator(".so-first").waitFor({state:"visible"});

    await row(p,"outer").locator(".layer-name").click();
    await selection(p).locator("polygon.so-box").waitFor({state:"visible"});
    assert.equal(await selection(p).locator(".so-anchor,.so-arrow").count(),0);
    assert.equal(await selection(p).locator("path.so-line.so-faint").count(),3,"组轮廓仅包含两块可见色面和一条可见曲线");
    await row(p,"front").locator('[data-action="eye"]').click();
    await overlay(p).locator("[data-selection].so-hidden").waitFor({state:"attached"});
    await pick(p,40,36,"under");
    await row(p,"front").locator('[data-action="eye"]').click();
    await p.locator('#paintRoles [data-role="light"]').click();await pick(p,40,36,"under");
    await p.locator('#paintRoles [data-role="light"]').click();await pick(p,40,36,"front");
    await row(p,"outer").locator(".layer-name").click();
    await p.locator("#soloLayer").click();
    const soloChild=await pick(p,40,36,"front");
    assert.equal(await p.locator("#soloLayer").getAttribute("aria-pressed"),"true");
    await p.locator('[data-act="unsolo"]').click();
    assert.equal(await p.locator("#soloLayer").getAttribute("aria-pressed"),"false");
    assert.equal(await row(p,"front").getAttribute("aria-selected"),"true");
    assert.equal(await selection(p).getAttribute("data-selection"),soloChild);
    await row(p,"under").locator('[data-action="grip"]').press("Alt+ArrowUp");
    await pick(p,40,36,"under");
    await p.keyboard.press("Escape");
    assert.equal(await p.locator('.layer-row[aria-selected="true"]').count(),0);
    await pick(p,40,36,"under");
    await p.locator("#panTool").click();
    assert.ok(!await selection(p).isVisible());
    assert.equal(await row(p,"under").getAttribute("aria-selected"),"true");
    await p.locator("#selectTool").click();
    await selection(p).locator("path.so-line").first().waitFor({state:"visible"});
    await open(p,"second.svg");await pick(p,40,36,"front");
    await p.getByRole("tab",{name:"first.svg"}).click();
    assert.equal(await row(p,"under").getAttribute("aria-selected"),"true");
    assert.equal(await selection(p).getAttribute("data-selection"),await row(p,"under").getAttribute("data-key"));
    await p.keyboard.press("f");await frames(p);
    const paper=await p.locator("#paper").boundingBox();
    await p.mouse.click(paper.x-8,paper.y+5);await frames(p);
    assert.equal(await p.locator('.layer-row[aria-selected="true"]').count(),0);
    await p.keyboard.press("h");
    assert.equal(await p.locator("#panTool").getAttribute("aria-pressed"),"true");
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

async function openArtwork(p,file){
  await p.locator("#file").setInputFiles(file);
  await p.waitForFunction(name=>document.querySelector("#filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",path.basename(file));
}
test("选择工具按可见性准备虚线，工具切换不会补发旧点选",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860}});
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p));
    await p.evaluate(()=>{
      window.dashLoads=[];
      const fetch=StudioGpu.dashCenters;
      StudioGpu.dashCenters=async function(...args){
        dashLoads.push(args[1].length);
        const data=await fetch.apply(this,args);
        if(window.holdDashes)await new Promise(resolve=>{window.resumeDashes=resolve;});
        return data;
      };
    });
    const xml='<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">'+
      '<rect id="back" width="200" height="100" fill="white"/>'+
      '<g fill="none" stroke="black" stroke-width="2" stroke-dasharray="4 8">'+
      '<path id="first" d="M10 15H110"/><g id="more" display="none">'+
      '<path id="later" d="M0 0H30" transform="translate(20 40.5) scale(5 .5)"/></g></g></svg>';
    await p.locator("#file").setInputFiles({name:"deferred.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    await p.waitForFunction(()=>document.querySelector("#filename")?.textContent==="deferred.svg"&&document.querySelector("#view").dataset.quality==="exact");
    await p.locator("#zoom").click();await frames(p);
    assert.deepEqual(await p.evaluate(()=>dashLoads),[]);
    await p.keyboard.press("v");
    await pick(p,12,15,"first");
    assert.deepEqual(await p.evaluate(()=>dashLoads),[1]);
    await p.evaluate(()=>{window.holdDashes=true;});
    await row(p,"more").locator('[data-action="eye"]').click();
    await p.waitForFunction(()=>typeof window.resumeDashes==="function");
    await p.mouse.click(...await project(p,30,42.5));
    await p.keyboard.press("h");
    const selected=()=>p.locator('.layer-row[aria-selected="true"]').getAttribute("data-key");
    const before=await selected();
    await p.evaluate(()=>{window.holdDashes=false;window.resumeDashes();});
    await frames(p);
    assert.equal(await selected(),before);
    await p.keyboard.press("v");await pick(p,30,42.5,"later");
  }finally{await browser.close();}
});
test("虚线蒙版和直接点选沿用同一份分段，图层变化复用在途请求",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860}});
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p));
    await p.evaluate(()=>{
      const fetch=StudioGpu.dashCenters;
      window.dashLoads=[];
      StudioGpu.dashCenters=async function(...args){
        dashLoads.push([...args[1]]);
        const data=await fetch.apply(this,args);
        await new Promise(resolve=>{window.resumeDashes=resolve;});
        return data;
      };
    });
    const wave='d="M5 35'+'q3 -30 6 0q3 30 6 0'.repeat(24)+'" fill="none" stroke-width="5" stroke-dasharray="4 4" transform="scale(1.4 1.6)"';
    const xml='<svg xmlns="http://www.w3.org/2000/svg" width="260" height="290"><defs>'+
      '<mask id="visible-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="260" height="145"><path stroke="white" '+wave+'/></mask>'+
      '<mask id="unused-mask"><path stroke="white" '+wave+'/></mask></defs>'+
      '<rect id="back" width="260" height="290" fill="white"/>'+
      '<rect id="masked" width="260" height="145" mask="url(#visible-mask)"/>'+
      '<g transform="translate(0 145)" data-layer-open="true"><path id="wave" stroke="black" '+wave+'/></g>'+
      '<rect id="unrelated" x="5" y="275" width="10" height="10"/></svg>';
    await p.locator("#file").setInputFiles({name:"dash-coverage.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    await p.waitForFunction(()=>document.querySelector("#filename")?.textContent==="dash-coverage.svg"&&document.querySelector("#view").dataset.quality==="exact");
    const image=PNG.sync.read(await exportPng(p));
    const shade=(x,y)=>image.data[4*(y*image.width+x)];
    assert.equal(shade(112,28),255);
    assert.equal(shade(112,173),255);
    let painted;
    for(let y=24;y<47&&!painted;y++)for(let x=100;x<126&&!painted;x++){
      if(shade(x,y)===0)painted=[x+.5,y+.5];
    }
    assert.ok(painted,"虚线蒙版必须保留有墨像素");
    await p.locator("#zoom").click();await frames(p);
    assert.deepEqual(await p.evaluate(()=>dashLoads),[]);
    await p.keyboard.press("v");
    await p.waitForFunction(()=>typeof window.resumeDashes==="function");
    const eye=row(p,"unrelated").locator('[data-action="eye"]');
    await eye.click();await eye.click();
    assert.deepEqual((await p.evaluate(()=>dashLoads)).map(batch=>batch.length),[2]);
    await p.mouse.click(...await project(p,112.5,28.5));
    assert.equal(await row(p,"masked").getAttribute("aria-selected"),"false");
    await p.mouse.click(...await project(p,112.5,173.5));
    assert.equal(await row(p,"wave").getAttribute("aria-selected"),"false");
    await p.evaluate(()=>window.resumeDashes());
    await row(p,"back").locator('xpath=self::*[@aria-selected="true"]').waitFor();
    await pick(p,112.5,28.5,"back");
    await pick(p,...painted,"masked");
  }finally{await browser.close();}
});

test("共享蒙版在不同局部坐标之间切换时复用路径并保留层序",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage();
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p));
    const {hits,rebuilt}=await p.evaluate(async()=>{
      const rects=Array.from({length:5000},(_,i)=>
        "M"+(1000+i%30*3)+" "+(150+Math.floor(i/30)*1.5)+"h2v1h-2Z"
      );
      const owners=Array.from({length:48},(_,i)=>{
        const x=(i%2?5000:0)+i*.25;
        return '<rect id="r'+i+'" x="'+x+'" transform="translate('+(-x)+')" width="300" height="120" mask="url(#m)"/>';
      }).join("");
      const scene=await StudioGpu.open('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="140"><defs>'+
        '<mask id="m" mask-type="alpha" maskUnits="userSpaceOnUse" x="0" width="5400" height="140">'+
        '<path d="M5 5H295V105H5Z M5005 5H5295V105H5005Z '+rects.join(" ")+'" fill="white"/></mask></defs>'+
        '<rect id="back" width="300" height="140"/>'+owners+'</svg>');
      const pickAll=()=>CanvasHitTest.stackAt(scene,84.5,60.5,3).map(item=>item.node.a.id);
      const addPath=Path2D.prototype.addPath;
      let rebuilt=0;
      try{
        pickAll();
        Path2D.prototype.addPath=function(...args){rebuilt++;return addPath.apply(this,args);};
        return {hits:[pickAll(),pickAll()],rebuilt};
      }finally{
        Path2D.prototype.addPath=addPath;
        StudioGpu.release(scene);
      }
    });
    const layerIds=[...Array.from({length:48},(_,i)=>"r"+(47-i)),"back"];
    assert.deepEqual(hits,[layerIds,layerIds]);
    assert.equal(rebuilt,0,"预热后，多个实例不应反复重建蒙版路径");
  }finally{await browser.close();}
});

test("画布镂空无需等待蒙版，点击只等待自己依赖的虚线批次",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860}});
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p));
    await p.evaluate(()=>{
      window.dashBatches=[];
      const fetch=StudioGpu.dashCenters;
      StudioGpu.dashCenters=async function(...args){
        const data=await fetch.apply(this,args);
        await new Promise(resolve=>dashBatches.push(resolve));
        return data;
      };
    });
    const hole='d="M10 45H150V75H10Z M35 50H125V70H35Z" fill="red" fill-rule="evenodd"';
    const xml='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><defs>'+
      '<mask id="m" maskUnits="userSpaceOnUse" x="0" y="0" width="160" height="120">'+
      '<path d="M10 60H150" fill="none" stroke="white" stroke-width="12" stroke-dasharray="11 4"/></mask></defs>'+
      '<rect id="back" width="160" height="120" fill="green"/>'+
      '<g mask="url(#m)" data-layer-open="true"><path id="group-hole" '+hole+'/></g>'+
      '<path id="hole" mask="url(#m)" '+hole+'/>'+
      '<path id="first" d="M10 22H150" fill="none" stroke="black" stroke-width="2" stroke-dasharray="12 4"/>'+
      '<path id="later" display="none" d="M10 100H150" fill="none" stroke="black" stroke-width="2" stroke-dasharray="12 4"/></svg>';
    await p.locator("#file").setInputFiles({name:"dash-wait.svg",mimeType:"image/svg+xml",buffer:Buffer.from(xml)});
    await p.waitForFunction(()=>document.querySelector("#filename")?.textContent==="dash-wait.svg"&&document.querySelector("#view").dataset.quality==="exact");
    await p.locator("#zoom").click();await frames(p);
    await p.keyboard.press("v");
    await p.waitForFunction(()=>window.dashBatches.length===1);
    const selected=()=>p.locator('.layer-row[aria-selected="true"]').getAttribute("data-layer-id",{timeout:1500});
    await p.mouse.click(...await project(p,60,60));
    assert.equal(await selected(),"back","顶层及祖先蒙版都无需为镂空等待");
    await p.mouse.click(...await project(p,27,60));
    assert.equal(await selected(),"back","依赖虚线蒙版的实心位置必须等到分段返回");
    await row(p,"later").locator('[data-action="eye"]').click();
    await p.mouse.click(...await project(p,18,22));
    assert.equal(await selected(),"later");
    await p.evaluate(()=>window.dashBatches[0]());
    await p.waitForFunction(()=>window.dashBatches.length===2);
    assert.equal(await selected(),"first","第一批完成应立即回放，不受远处第二批阻塞");
    await p.mouse.click(...await project(p,18,100));
    assert.equal(await selected(),"first","指针命中第二批虚线时保留原选择");
    await p.evaluate(()=>window.dashBatches[1]());
    await row(p,"later").locator('xpath=self::*[@aria-selected="true"]').waitFor({timeout:3000});
    await pick(p,27,60,"hole");
  }finally{await browser.close();}
});

test("裁切边界的命中与 viewBox 原点无关，并保留色面尖端",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage();
    await installGPUReadback(p);
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p));
    const results=await p.evaluate(async()=>{
      const captures=[];
      for(const origin of [0,16384]){
        const rect=(x,y,w,h)=>'M'+(origin+x)+' '+(origin+y)+'h'+w+'v'+h+'h-'+w+'Z';
        const points=(...pairs)=>pairs.map(([x,y])=>(x+origin)+' '+(y+origin)).join(" L");
        const svg='<svg xmlns="http://www.w3.org/2000/svg" width="120" height="100" viewBox="'+origin+' '+origin+' 120 100"><defs>'+
          '<clipPath id="up"><path d="'+rect(0,0,120,50)+' '+rect(0,70,4,3)+'"/></clipPath>'+
          '<clipPath id="down"><path d="'+rect(0,50,120,50)+' '+rect(0,10,4,3)+'"/></clipPath>'+
          '<clipPath id="paper"><path d="'+rect(0,0,120,100)+'"/></clipPath></defs>'+
          '<path id="back" d="'+rect(0,0,120,100)+'" fill="white"/>'+
          '<g clip-path="url(#up)"><path id="seam" clip-path="url(#down)" d="M'+points([60,50],[100,50])+'" fill="none" stroke="black"/></g>'+
          '<path id="tip" clip-path="url(#paper)" d="M'+points([40.5,85.5],[85.5,55.5],[95.5,80.5])+'Z"/></svg>';
        const scene=await StudioGpu.open(svg);
        try{
          const canvas=await gpuImage(scene),ctx=canvas.getContext("2d");
          captures.push([[70,50,0],[70.5,51.5,3],[40.5,85.5,3]].map(([x,y,tolerance])=>({
            shade:ctx.getImageData(Math.floor(x),Math.floor(y),1,1).data[0],
            id:CanvasHitTest.at(scene,x,y,tolerance)?.node.a.id
          })));
        }finally{StudioGpu.release(scene);}
      }
      return captures;
    });
    assert.deepEqual(results[0],results[1]);
    assert.deepEqual(results[0].map(v=>v.id),["back","back","tip"]);
    assert.deepEqual(results[0].slice(0,2).map(v=>v.shade),[255,255]);
    assert.ok(results[0][2].shade<255,"尖端应有实际覆盖");
  }finally{await browser.close();}
});

async function arrowPositions(p){
  return selection(p).locator("path.so-arrow").evaluateAll(paths=>paths.flatMap(path=>
    path.getAttribute("d").split(/(?=M)/).filter(Boolean).map(d=>{
      const triangle=document.createElementNS("http://www.w3.org/2000/svg","path");
      triangle.setAttribute("d",d);
      const screen=path.getScreenCTM(),tip=triangle.getPointAtLength(0).matrixTransform(screen);
      const base=triangle.getPointAtLength(triangle.getTotalLength()/2).matrixTransform(screen);
      return {x:tip.x,y:tip.y,dx:tip.x-base.x,dy:tip.y-base.y};
    })));
}

test("窗口 WebGPU 无 Worker 和 OffscreenCanvas 时，仍按实际墨迹点选并显示各子路径箭头",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860},deviceScaleFactor:1});
    await p.addInitScript(()=>{delete window.Worker;delete window.OffscreenCanvas;});
    const errors=[];p.on("pageerror",e=>errors.push(e.message));
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p),await p.locator("#toast").textContent());
    assert.ok(await p.evaluate(()=>!globalThis.Worker&&!globalThis.OffscreenCanvas&&!StudioGpu.prefetchEnabled));
    await p.evaluate(()=>{
      const open=LayerPanel.prototype.open;
      LayerPanel.prototype.open=function(scene,...args){
        window.pickingFixtureScene=scene;LayerPanel.prototype.open=open;
        return open.call(this,scene,...args);
      };
    });
    await openArtwork(p,path.join(__dirname,"tests/fixtures/canvas-picking.svg"));
    const firstStrokeHit=await p.evaluate(()=>{
      const shape=PathGeometry.shape;
      let reparsed=false;
      PathGeometry.shape=function(node){
        if(node.a.id==="loop-stroke")reparsed=true;
        return shape(node);
      };
      try{
        const hit=CanvasHitTest.at(window.pickingFixtureScene,330.5,235.5)?.node.a.id;
        return {hit,reparsed};
      }finally{PathGeometry.shape=shape;}
    });
    assert.deepEqual(firstStrokeHit,{hit:"loop-stroke",reparsed:false});
    const strokeMetadata=await p.evaluate(()=>{
      const ids=["transparent-stroke-opacity","transparent-dashed-color","translucent-stroke"];
      return ids.map(id=>{
        const node=window.pickingFixtureScene.tree.children.find(child=>child.a.id===id);
        return {center:node.strokeCenter==null?null:node.strokeCenter.length>0,dash:node.dash??null};
      });
    });
    assert.deepEqual(strokeMetadata,[
      {center:null,dash:null},{center:null,dash:null},{center:true,dash:null}
    ],"完全透明的描边不生成点选几何，半透明的描边仍按正常路径处理");
    const curveMisses=await p.evaluate(()=>{
      const misses=[];
      for(const radius of [2,.75])for(let i=1;i<100;i++){
        const t=i/100,dx=160,dy=320*(1-2*t),offset=(2*radius/3)/Math.hypot(dx,dy);
        const x=20+160*t-dy*offset,y=200+320*t*(1-t)+dx*offset;
        const ids=CanvasHitTest.stackAt(window.pickingFixtureScene,x,y,radius).map(item=>item.node.a.id);
        if(!ids.includes("clipped-curve")||!ids.includes("plain-curve"))misses.push([radius,t,ids]);
      }
      return misses;
    });
    assert.deepEqual(curveMisses,[],"完整包住曲线的裁切应保留整条细线的点选容差");
    const image=PNG.sync.read(await exportPng(p));
    await p.locator("#selectTool").click();
    await p.locator("#zoom").click();await frames(p);
    const rgbAt=(x,y)=>image.data.subarray(4*(y*image.width+x),4*(y*image.width+x)+3);
    // This sharp join extends beyond the usual padding. The isolated half-opacity
    // stroke must reach the same pixel as the pointer on top of white paper.
    const gray=[...rgbAt(100,62)];
    assert.ok(gray.every(c=>Math.abs(c-128)<=2),"半透明尖角被截断或合成错误 "+gray);
    // Independently confirm each coordinate using the exported native-size GPU pixels.
    for(const [x,y,id] of [[100,59,"sharp"],[100,62,"sharp"],[34,70,"brush"],[75,70,"brush"],
        [15,34,"dashed"],[34,34,"back"],[75,34,"back"],[36,118,"from-clip"],[22,118,"back"],
        [36,138,"from-alpha"],[22,138,"back"],[112,118,"nested-use"],[86,118,"back"],
        [221,10,"back"],[250,15,"thin-visible"],[275,10,"edge-only"],
        [232,32,"round-dash"],[244,32,"back"],[232,46,"square-dash"],[244,46,"back"],
        [220,83,"back"],[262,83,"back"],[296,83,"back"],[307,83,"masked-lab"],
        [323,83,"back"],[344,83,"back"],[366,83,"masked-lab"],[384,83,"back"],
        [234,120,"back"],[252,120,"joint-window"],[247,158,"back"],[247,161,"back"],
        [0,149,"back"],[0,170,"back"],[1,157,"across-page"],
        [300,174,"back"],[310,173,"back"],[300,160,"back"],[325,161,"back"],[312,160,"mixed-dashes"],
        [225,250,"back"],[245,250,"back"],[302,250,"back"],[272,250,"mixed-stroke"],[330,235,"loop-stroke"],
        [210,274,"back"],[210,286,"back"],[210,298,"translucent-stroke"]]){
      const rgb=rgbAt(x,y);
      assert.equal(rgb.some(c=>c<230),id!=="back",id+" GPU pixel "+[x,y]+" = "+[...rgb]);
      await pick(p,x+.5,y+.5,id);
    }
    const seam=await p.evaluate(()=>[0,3].map(r=>CanvasHitTest.at(window.pickingFixtureScene,245,160,r)?.node.a.id));
    assert.deepEqual(seam,["back","back"],"两块裁切只有公共边，不能证明该处存在可见墨迹");
    // Content thumbnails use the same paint bounds as compositing. A smooth
    // ring has no corner to extend, even when it inherits a high miter limit.
    await pick(p,384.5,150.5,"round-thumbnail");
    const thumb=row(p,"round-thumbnail").locator(".layer-thumbnail canvas");
    await thumb.waitFor();
    const inkWidth=await thumb.evaluate(image=>{
      const canvas=document.createElement("canvas");canvas.width=image.width;canvas.height=image.height;
      const ctx=canvas.getContext("2d");ctx.drawImage(image,0,0);
      const {data,width}=ctx.getImageData(0,0,canvas.width,canvas.height);
      let first=width,last=-1;
      for(let i=3;i<data.length;i+=4)if(data[i]>15){
        const x=((i-3)/4)%width;
        first=Math.min(first,x);last=Math.max(last,x);
      }
      return last-first+1;
    });
    assert.ok(inkWidth>=20,"圆在 48px 缩略图中应保留正常取景，实际墨迹宽 "+inkWidth);
    // The transformed stroke is one pixel high. At this blank pixel the centreline
    // is still within the three-screen-pixel radius of the actual painted dash.
    for(const [x,y,id] of [[220,34,"round-dash"],[220,48,"square-dash"],[250,17,"thin-visible"],
        [275,8,"edge-only"],[252,122,"joint-window"]]){
      assert.deepEqual([...rgbAt(x,y)],[255,255,255],id+" 近旁像素");
      await pick(p,x+.5,y+.5,id);
    }
    await pick(p,142,105,"multi");
    async function verifyArrows(){
      const a=await arrowPositions(p);
      assert.equal(a.length,2);assert.equal(await countMarks(p,".so-first"),2);
      for(const [i,x,y,dx,dy] of [[0,154,105,1,0],[1,130,145,0,1]]){
        const [endX,endY]=await project(p,x,y),arrow=a[i];
        assert.ok(Math.hypot(arrow.x-endX-14*dx,arrow.y-endY-14*dy)<1,JSON.stringify(arrow));
        assert.ok(Math.hypot(arrow.dx-10*dx,arrow.dy-10*dy)<1,"终点箭头的朝向和屏幕尺寸");
      }
    }
    await verifyArrows();
    await p.locator("#fit").click();await frames(p);await verifyArrows();
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});

test("自定义材质可以在透明填色上产生像素，禁用后回到下方色面",async t=>{
  const dir=shaderWorkdir(t),draft=path.join(dir,"draft"),art=path.join(dir,"alpha.nibl");
  await mkdir(path.join(draft,"shaders"),{recursive:true});
  await writeFile(path.join(draft,"scene.svg"),`<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="200" height="180">
    <defs><nib:module id="module" src="shaders/alpha.wgsl"/><nib:program id="prg" kind="material" module="#module" fn="solid" abi="1"/>
    <nib:material id="solid" program="#prg"/></defs><rect id="back" width="200" height="180" fill="white"/>
    <rect id="material" x="30" y="35" width="60" height="65" fill="transparent" nib:material="#solid"/>
    <nib:paintLayer id="generator" x="110" y="35" width="60" height="65" fill="transparent" nib:material="#solid"/></svg>`,"utf8");
  await writeFile(path.join(draft,"shaders/alpha.wgsl"),"fn solid(s:NibSurface)->vec4f { return vec4f(1.,0.,0.,1.); }","utf8");
  native("pack","--draft",draft,"--out",art);
  const browser=await chromium.launch(launchOptions());
  try{
    const p=await browser.newPage({viewport:{width:1220,height:860}});
    await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    assert.ok(await gpuAvailable(p),await p.locator("#toast").textContent());
    await openArtwork(p,art);await p.locator("#selectTool").click();
    const targets=[["material",50],["generator",130]];
    for(const enabled of [true,false]){
      if(!enabled)for(const [id] of targets){
        await row(p,id).locator('[data-action="fold"]').click();
        await p.locator('[data-binding="'+id+'@material"]').click();
      }
      const img=PNG.sync.read(await exportPng(p));
      for(const [id,x] of targets){
        const i=(img.width*50+x)*4;
        assert.deepEqual([...img.data.subarray(i,i+4)],enabled?[255,0,0,255]:[255,255,255,255]);
        await pick(p,x+.5,50.5,enabled?id:"back");
      }
    }
  }finally{await browser.close();}
});
