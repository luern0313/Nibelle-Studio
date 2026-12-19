"use strict";
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFile}=require("node:fs/promises");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./render_png.cjs");

const art='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="160" height="100">'+
  '<defs><clipPath id="cut" clipPathUnits="objectBoundingBox"><rect width=".5" height="1"/><rect x=".75" y=".75" width=".25" height=".25"/></clipPath>'+
  '<mask id="light" maskUnits="objectBoundingBox" x="0" y="0" width="1" height="1" maskContentUnits="objectBoundingBox">'+
  '<rect width=".5" height="1" fill="red"/><rect x=".5" width=".5" height="1" fill="white" opacity=".5"/></mask>'+
  '<mask id="alpha" mask-type="alpha" maskUnits="userSpaceOnUse" x="40" y="30" width="80" height="40">'+
  '<rect x="20" y="10" width="60" height="80" fill="black"/><rect x="80" y="30" width="40" height="40" fill="black" opacity=".25"/></mask>'+
  '<mask id="brush.柔边" mask-type="alpha"><path id="mask-stroke" d="M4 86H36" fill="none" stroke="black" stroke-width="8" nib:brush="sys-pen" nib:gaps=".3:.7" nib:edgeBlur="1.1"/></mask></defs>'+
  '<rect id="paper" width="160" height="100" fill="#145c84"/>'+
  '<g id="holder" transform="translate(10 5) scale(2 1)" data-layer-open="true"><g id="owner" transform="translate(10 15) scale(.5 1)" opacity=".5" data-layer-open="true" clip-path="url(#cut)" mask="url(#light)">'+
  '<rect id="child" x="10" y="10" width="80" height="40" fill="#cf7b54"/></g></g>'+
  '<g transform="translate(15 5)" id="base-group"><path id="base" d="M25 25h80v40h-80zM57 37h16v16H57z" fill-rule="evenodd" fill="#228833" opacity=".5"/></g>'+
  '<rect id="reference" transform="translate(5 10)" x="35" y="20" width="80" height="40" nib:clipTo="#base" nib:alphaTo="#base-group" fill="blue"/>'+
  '<rect id="alpha-owner" x="40" y="30" width="80" height="40" mask="url(#alpha)" fill="red" display="none"/>'+
  '<g id="empty" mask="url(#alpha)"/>'+
  '<path id="spine" d="M4 86H36" fill="none" stroke="black" stroke-width="8" nib:brush="sys-pen" nib:gaps=".3:.7" nib:edgeBlur="1.1"/>'+
  '<rect id="soft-reference" x="4" y="82" width="32" height="8" fill="red" nib:alphaTo="#spine"/>'+
  '<rect id="soft-mask" x="4" y="82" width="32" height="8" fill="red" mask="url(#brush.柔边)"/>'+
  '<g display="none" data-layer-open="true">'+'<g data-layer-open="true">'.repeat(6)+
  '<g id="deep" aria-label="发束高光" clip-path="url(#cut)" mask="url(#light)"><rect width="20" height="20"/></g>'+'</g>'.repeat(7)+
  '</svg>';
const row=(p,id)=>p.locator('.layer-row[data-layer-id="'+id+'"]');
const button=(p,id,kind)=>row(p,id).locator('[data-action="mask-preview"][data-kind="'+kind+'"]');
async function png(p){
  await p.locator("#export").click();
  const pending=p.waitForEvent("download");await p.locator("#save").click();
  return readFile(await(await pending).path());
}
// Sample the actual compositor output, including an overlay displayed on a WebGPU canvas.
async function screen(p,points){
  const r=await p.locator("#paper").boundingBox(),encoded=(await p.screenshot()).toString("base64");
  return p.evaluate(async ({encoded,coords})=>{
    const img=await createImageBitmap(new Blob([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))]));
    const c=document.createElement("canvas");c.width=img.width;c.height=img.height;
    const ctx=c.getContext("2d");ctx.drawImage(img,0,0);img.close();
    return coords.map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
  },{encoded,coords:points.map(([x,y])=>[Math.floor(r.x+x*r.width/160),Math.floor(r.y+y*r.height/100)])});
}
function thumb(b,points){return samplePicture(b.locator("img,canvas"),points)}
async function samplePicture(picture,points){
  await picture.waitFor();
  return picture.evaluate(async (src,points)=>{
    if(src.tagName==="IMG")await src.decode();
    const c=document.createElement("canvas");c.width=c.height=48;
    const ctx=c.getContext("2d");ctx.drawImage(src,0,0);
    return points.map(([x,y])=>[...ctx.getImageData(x,y,1,1).data]);
  },points);
}
function gray(actual,values,label){
  assert.equal(actual.length,values.length);
  for(const [i,p] of actual.entries()){
    assert.ok(p[3]===255 && p.slice(0,3).every(c=>Math.abs(c-values[i])<=1),label+" "+JSON.stringify(actual));
  }
}
for(const backend of ["gpu"]){
  test(backend+" shows each direct mask at the owner's coordinates and restores the drawing on release",async t=>{
    const browser=await chromium.launch(launchOptions());
    try{
      const p=await browser.newPage({viewport:{width:1360,height:960},acceptDownloads:true});
      await p.addInitScript(mode=>localStorage.setItem("nibelle-renderer",mode),backend);
      await p.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
      if(backend==="gpu"&&!await gpuAvailable(p)){
        const hw=await p.evaluate(async()=>{const a=await navigator.gpu?.requestAdapter();return a&&!a.info?.isFallbackAdapter&&!a.isFallbackAdapter});
        if(!hw){t.skip("没有硬件 WebGPU 适配器");return}
        assert.fail(await p.locator("#toast").textContent());
      }
      const errors=[];p.on("pageerror",e=>errors.push(e.message));p.on("console",m=>{if(m.text().includes("无法生成图层预览"))errors.push(m.text())});
      if(backend==="gpu")await p.evaluate(()=>{Nibelle.renderCoverage=()=>{throw Error("GPU inspected a mask through Canvas 2D")}});
      await p.setViewportSize({width:700,height:850});
      await p.evaluate(()=>{
        window.hiddenThumbnailJobs=0;
        const make=LayerThumbnails.prototype.make;
        LayerThumbnails.prototype.make=function(...args){
          if(document.querySelector("#layerTree").closest("[hidden]"))window.hiddenThumbnailJobs++;
          return make.apply(this,args);
        };
      });
      await p.locator("#file").setInputFiles({name:"masks.svg",mimeType:"image/svg+xml",buffer:Buffer.from(art)});
      await p.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact");
      assert.ok(await p.locator("#aside").isHidden());
      assert.equal(await p.evaluate(()=>window.hiddenThumbnailJobs),0);
      await p.setViewportSize({width:1360,height:960});await p.locator("#aside").waitFor();
      await p.waitForFunction(()=>{
        const view=document.querySelector("#view"),stage=document.querySelector("#stage");
        return view.dataset.quality==="exact"&&view.width===Math.round(stage.clientWidth*devicePixelRatio)&&
          view.height===Math.round(stage.clientHeight*devicePixelRatio);
      });
      assert.equal(await p.locator('[data-action="mask-preview"]').count(),10);
      assert.match(await button(p,"soft-mask","mask").getAttribute("title"),/#brush\.柔边（/);
      for(const id of ["soft-reference","soft-mask"]){
        const result=await samplePicture(row(p,id).locator("img.layer-thumbnail[src],.layer-thumbnail canvas"),[[9,24],[24,24],[9,20]]);
        assert.ok(result[0][3]>240,id+" painted segment");
        assert.equal(result[1][3],0,id+" thumbnail must preserve the mask's gap");
        const [edge]=await thumb(button(p,id,id==="soft-mask"?"mask":"alphaTo"),[[9,20]]);
        assert.ok(edge[0]>0&&edge[0]<250&&Math.abs(result[2][3]-edge[0])<=2,id+" soft coverage");
      }
      for(const id of ["paper","holder","child","base-group"])assert.equal(await row(p,id).locator('[data-action="mask-preview"]').count(),0,id);
      const docPoints=[[60,50],[100,50],[116,66],[80,50],[30,40]];
      const thumbPoints=[[14,24],[34,24],[42,32],[24,24]];
      const cases=[
        ["owner","clipPath",[255,0,255,0,0]],
        ["owner","mask",[54,128,128,128,0]],
        ["alpha-owner","mask",[255,64,64,64,0]],
        ["reference","clipTo",[255,255,255,0,0]],
        ["reference","alphaTo",[128,128,128,0,0]]
      ];
      const base=await screen(p,docPoints),before=await png(p);
      gray(await thumb(button(p,"empty","mask"),[[19,24],[29,24],[8,24]]),[255,64,0],"empty group with user-space mask");
      for(const [id,kind,values] of cases){
        const b=button(p,id,kind);
        gray(await thumb(b,thumbPoints),values.slice(0,4),id+" "+kind+" thumbnail");
        const left=await row(p,id).locator(".layer-thumbnail").boundingBox(),right=await b.boundingBox();
        assert.ok(right.x>=left.x+left.width-0.5);
        await b.scrollIntoViewIfNeeded();const box=await b.boundingBox();
        await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();
        await p.locator("#maskView").waitFor({state:"visible"});
        assert.equal(await b.getAttribute("aria-pressed"),"true");
        gray(await screen(p,docPoints),values,id+" "+kind+" stage");
        await p.mouse.move(10,10);await p.mouse.up();await p.locator("#maskView").waitFor({state:"detached"});
        assert.deepEqual(await screen(p,docPoints),base);
      }
      const b=button(p,"owner","mask");await b.focus();await p.keyboard.down("Space");
      await p.locator("#maskView").waitFor({state:"visible"});await p.keyboard.press("1");
      await p.waitForFunction(()=>document.querySelector("#zoom").textContent==="100%");
      gray(await screen(p,docPoints),cases[1][2],"at native zoom");
      await p.keyboard.up("Space");
      await p.locator("#maskView").waitFor({state:"detached"});
      await p.keyboard.down("Enter");await p.locator("#maskView").waitFor({state:"visible"});
      await p.evaluate(()=>window.dispatchEvent(new Event("blur")));await p.keyboard.up("Enter");
      await p.locator("#maskView").waitFor({state:"detached"});
      await b.evaluate(el=>el.addEventListener("pointerdown",e=>{window.heldMaskPointer=e.pointerId},{once:true}));
      const box=await b.boundingBox();await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();
      await p.locator("#maskView").waitFor({state:"visible"});
      await b.evaluate(el=>el.dispatchEvent(new PointerEvent("pointercancel",{bubbles:true,pointerId:window.heldMaskPointer})));
      await p.locator("#maskView").waitFor({state:"detached"});await p.mouse.up();
      assert.equal(await p.locator("#zoom").textContent(),"100%");
      assert.equal(await p.locator("#soloLayer").isDisabled(),true);
      assert.deepEqual(await png(p),before);
      await p.locator("#sidebarResize").press("Home");await row(p,"deep").scrollIntoViewIfNeeded();
      const layout=await row(p,"deep").evaluate(el=>{
        const list=document.querySelector("#layerScroll");
        return {label:el.querySelector(".layer-name").getBoundingClientRect().width,overflow:list.scrollWidth-list.clientWidth};
      });
      assert.ok(layout.label>=40&&layout.overflow===0,JSON.stringify(layout));
      await b.focus();await p.keyboard.down("Space");await p.locator("#maskView").waitFor({state:"visible"});
      await p.locator("#file").setInputFiles({name:"second.svg",mimeType:"image/svg+xml",buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')});
      await p.waitForFunction(()=>document.querySelector("#filename")?.textContent==="second.svg");
      await p.locator("#maskView").waitFor({state:"detached"});await p.keyboard.up("Space");
      const invalid='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><defs>'+
        '<clipPath id="cut"><rect width="20" height="20"/></clipPath>'+
        '<clipPath id="nested"><rect width="20" height="20" clip-path="url(#cut)"/></clipPath>'+
        '</defs><rect width="20" height="20" clip-path="url(#nested)"/></svg>';
      await p.locator("#file").setInputFiles({name:"invalid.svg",mimeType:"image/svg+xml",buffer:Buffer.from(invalid)});
      await p.waitForFunction(()=>document.querySelector("#toast").textContent.includes("打开失败"));
      assert.equal(await p.locator("#filename").textContent(),"second.svg");
      assert.ok(await p.evaluate(()=>StudioGpu.enabled));
      assert.deepEqual(errors,[]);
    }finally{await browser.close()}
  });
}

test("Alpha 引用预览与缩略图同步反映来源材质的开关",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1200,height:800}});
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="160" height="100">'+
      '<defs><nib:material id="dots" builtin="paper-dots@1"/></defs>'+
      '<nib:paintLayer id="source" x="0" y="0" width="160" height="100" fill="white" nib:material="#dots"/>'+
      '<rect id="owner" width="160" height="100" nib:alphaTo="#source" fill="red"/></svg>';
    await page.locator("#file").setInputFiles({name:"coverage.svg",mimeType:"image/svg+xml",buffer:Buffer.from(svg)});
    const coverage=button(page,"owner","alphaTo");
    await row(page,"source").locator('[data-action="fold"]').click();
    const toggle=page.locator('[data-binding="source@material"]');
    for(const expected of [255,0,255]){
      if(expected===0||await toggle.getAttribute("aria-pressed")==="false")await toggle.click();
      await page.waitForFunction(v=>{
        const image=document.querySelector('[data-layer-id="owner"] [data-kind="alphaTo"] canvas');
        if(!image)return false;
        const c=document.createElement("canvas"),ctx=c.getContext("2d");ctx.drawImage(image,0,0);
        return ctx.getImageData(image.width>>1,image.height>>1,1,1).data[0]===v;
      },expected,{timeout:5000});
      await coverage.focus();await page.keyboard.down("Space");
      await page.locator("#maskView").waitFor({state:"visible"});
      gray(await screen(page,[[80,50]]),[expected],"当前来源覆盖量");
      await page.keyboard.up("Space");
    }
  }finally{await browser.close();}
});
