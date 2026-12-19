const {test}=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),{pathToFileURL}=require("node:url");
const {chromium}=require("playwright"),{launchOptions}=require("./render_png.cjs");

test("layer edits keep the last committed pixels moving until the newest overview arrives",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1120,height:780},deviceScaleFactor:1});
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    const ready=()=>page.waitForFunction(()=>document.querySelector("#view").dataset.quality==="exact");
    const art='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100">'+
      '<rect id="base" width="160" height="100" fill="blue"/>'+
      '<rect id="middle" x="80" width="80" height="100" fill="green"/>'+
      '<rect id="top" x="80" width="80" height="100" fill="red"/></svg>';
    await page.locator("#file").setInputFiles({name:"edit.svg",mimeType:"image/svg+xml",buffer:Buffer.from(art)});
    await ready();
    // Two genuine rendered overviews will be delivered in reverse order.
    await page.evaluate(()=>{
      const paint=StudioGpu.paint;window.releaseOverviews=[];
      StudioGpu.paint=async function(...args){
        const result=await paint.apply(this,args);
        if(args[5]?.priority==="view")await new Promise(done=>releaseOverviews.push(done));
        return result;
      };
    });
    const b=await page.locator("#paper").boundingBox();
    const clip={x:Math.floor(b.x+b.width/2-16),y:Math.floor(b.y+b.height/2),width:1,height:1};
    const pixel=async()=>{
      const shot=await page.screenshot({clip});
      return page.evaluate(async raw=>{
        const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(raw),c=>c.charCodeAt(0))]));
        const canvas=new OffscreenCanvas(1,1),ctx=canvas.getContext("2d");
        ctx.drawImage(bitmap,0,0);bitmap.close();return [...ctx.getImageData(0,0,1,1).data];
      },shot.toString("base64"));
    };
    const eye=id=>page.locator('[data-layer-id="'+id+'"] [data-action="eye"]').click();
    const blue=[0,0,255,255],red=[255,0,0,255];
    assert.deepEqual(await pixel(),blue);
    await eye("top");await page.waitForFunction(()=>releaseOverviews.length===1);
    assert.equal(await page.locator("#view").getAttribute("data-quality"),"preview");
    assert.deepEqual(await pixel(),blue,"before the replacement overview, keep the old pixels");
    await page.locator("#stage").press("ArrowRight");
    assert.deepEqual(await pixel(),red,"the committed frame must move with the camera");
    await eye("middle");await page.waitForFunction(()=>releaseOverviews.length===2);
    assert.deepEqual(await pixel(),red);
    await page.evaluate(()=>releaseOverviews[1]());await ready();
    assert.deepEqual(await pixel(),blue);
    await page.evaluate(()=>releaseOverviews[0]());
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.deepEqual(await pixel(),blue,"a superseded layer state must not replace the latest frame");
    assert.equal(await page.locator("#view").getAttribute("data-quality"),"exact");
  }finally{await browser.close();}
});

test("regional painting matches an independent composition through blur, masks, transforms and batched layer edits",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    // Preserve the original 970 × 754 GPU sample grid with the 46 px rail and 56 px header.
    const page=await browser.newPage({viewport:{width:1166,height:762},deviceScaleFactor:1.25});
    const support=require("./tests/gpu-view.cjs");await support.installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    const ready=()=>page.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact");
    const source='<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="320" height="220" viewBox="-20 0 300 200">'+
      '<defs><linearGradient id="fade"><stop stop-color="black"/><stop offset="1" stop-color="white"/></linearGradient>'+
      '<mask id="m" maskUnits="userSpaceOnUse" x="-30" y="-30" width="160" height="110"><rect x="-24" y="-20" width="110" height="80" fill="url(#fade)"/></mask>'+
      '<clipPath id="crop"><ellipse cx="40" cy="31" rx="46" ry="26"/></clipPath></defs>'+
      '<rect x="-30" width="310" height="230" fill="#da8" opacity=".6"/>'+
      '<g id="cluster" transform="translate(110 65) rotate(17) scale(-1.1 .84)" clip-path="url(#crop)" data-layer-open="true">'+
      '<g id="wet" nib:edgeBlur="2.3" mask="url(#m)" opacity=".8" data-layer-open="true">'+
      '<rect id="paint" width="64" height="48" fill="#b58"/><path id="shine" d="M2 36Q15 -15 61 17L57 30Z" fill="#ffe967" nib:alphaTo="#paint" nib:edgeProfile="0:.2 .4:1.4 1:.2"/>'+
      '<path id="sharp" d="M0 39L28 5L7 39" stroke="#145" fill="none" stroke-width="3" stroke-miterlimit="18"/></g></g>'+
      '<ellipse id="right" cx="186" cy="130" rx="13" ry="8" fill="#f94" nib:edgeBlur="1.6"/></svg>';
    await support.trackGPUFrames(page);
    await page.locator("#file").setInputFiles({name:"damage.svg",mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    await page.waitForFunction(()=>document.querySelector("#filename")?.textContent==="damage.svg");await ready();
    assert.deepEqual(await page.locator("#view").evaluate(c=>[c.width,c.height]),[970,754]);
    async function check(actions){
      await page.evaluate(actions=>{
        window.testRegion=undefined;
        const c=gpuFrames.get("view").copy;
        window.beforeEdit=c.getContext("2d").getImageData(0,0,c.width,c.height).data;
        for(const [id,action] of actions){
          const control=document.querySelector('[data-layer-id="'+id+'"] [data-action="'+action+'"]');
          if(action==="grip")control.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowUp",altKey:true,bubbles:true}));
          else control.click();
        }
      },actions);
      await ready();
      const result=await page.evaluate(async()=>{
        const {scene,copy:actual,matrix,state,region:rect}=gpuFrames.get("view");
        const v={w:actual.width,h:actual.height,x:matrix.e,y:matrix.f,s:matrix.a};
        const full=await gpuCrop(scene,v.w,v.h,matrix,state),preview={scene};
        const get=c=>c.getContext("2d").getImageData(0,0,v.w,v.h).data;
        const a=get(actual),b=get(full);
        let alpha=0,premul=0,outsideAlpha=0,outsideRGB=0;
        const delta=(a,b,i)=>Math.max(...[0,1,2].map(j=>Math.abs(a[i+j]*a[i+3]-b[i+j]*b[i+3])/255));
        for(let i=0;i<a.length;i+=4){
          const x=i/4%v.w,y=Math.floor(i/4/v.w);
          const outside=rect&&(x<rect.x||y<rect.y||x>=rect.x+rect.w||y>=rect.y+rect.h);
          if(outside){
            outsideAlpha=Math.max(outsideAlpha,Math.abs(a[i+3]-beforeEdit[i+3]));
            outsideRGB=Math.max(outsideRGB,delta(a,beforeEdit,i));
            // On a fractional document clip Chromium can rasterize an unrelated boundary
            // pixel differently when painting a lone background. A local edit must retain
            // the original boundary there. Everywhere else compare with a fresh full render.
            const edge=Math.min(Math.abs(x+.5-v.x),Math.abs(y+.5-v.y),
              Math.abs(x+.5-v.x-preview.scene.width*v.s),Math.abs(y+.5-v.y-preview.scene.height*v.s));
            if(edge<1)continue;
          }
          alpha=Math.max(alpha,Math.abs(a[i+3]-b[i+3]));premul=Math.max(premul,delta(a,b,i));
        }
        return {alpha,premul,outsideAlpha,outsideRGB,rect};
      });
      assert(result.alpha<=1&&result.premul<=1.1&&result.outsideAlpha===0&&result.outsideRGB<=1.1,JSON.stringify(result));return result.rect;
    }
    const one=await check([["shine","eye"]]);assert(one?.w>0);
    const two=await check([["sharp","eye"],["right","eye"]]);
    assert(two.w>one.w&&two.h>one.h);
    await check([["shine","eye"],["paint","grip"]]);
    await check([["wet","eye"]]);
    await check([["wet","eye"],["right","eye"],["sharp","eye"]]);
  }finally{await browser.close()}
});
