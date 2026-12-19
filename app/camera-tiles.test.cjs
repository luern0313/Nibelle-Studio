const {test}=require("node:test"),assert=require("node:assert/strict");
const {chromium}=require("playwright"),path=require("node:path"),{pathToFileURL}=require("node:url");
const {launchOptions}=require("./render_png.cjs");
const studio=pathToFileURL(path.join(__dirname,"studio.html")).href;

test("settled inverse wheel steps reuse the original zoom level",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1120,height:800}});
    await page.goto(studio);await page.waitForFunction(()=>StudioGpu.enabled);
    await page.evaluate(()=>{
      const paint=StudioGpu.renderBitmap,draw=GpuCameraPreview.prototype.draw;
      window.viewJobs=[];
      StudioGpu.renderBitmap=function(scene,w,h,m,state,opts){
        if(opts?.priority==="view")viewJobs.push([w,h]);
        return paint.apply(this,arguments);
      };
      GpuCameraPreview.prototype.draw=function(view,camera,...args){
        const result=draw.call(this,view,camera,...args);
        if(result.exact){window.exactScale=camera.s;window.levels=this.cache.levels.map(level=>level.s);}
        return result;
      };
    });
    const art='<svg xmlns="http://www.w3.org/2000/svg" width="1900" height="1600"><rect width="1900" height="1600" fill="#397"/></svg>';
    await page.locator("#file").setInputFiles({name:"wheel.svg",mimeType:"image/svg+xml",buffer:Buffer.from(art)});
    await page.waitForFunction(()=>window.exactScale);
    await page.locator("#zoom").click();await page.waitForFunction(()=>exactScale===1);
    await page.locator("#stage").hover();
    await page.mouse.wheel(0,-150);await page.waitForFunction(()=>exactScale>1.5);
    const intermediate=await page.evaluate(()=>{viewJobs.length=0;return exactScale;});
    await page.mouse.wheel(0,150);await page.waitForFunction(()=>Math.abs(exactScale-1)<1e-12);
    assert.deepEqual(await page.evaluate(()=>({jobs:viewJobs,levels})),{jobs:[],levels:[1,intermediate]});
  }finally{await browser.close();}
});

test("one merged viewport, then only its exposed strip; reversing uses resident pixels",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1060,height:750},deviceScaleFactor:1});
    await page.goto(studio);
    await page.waitForFunction(()=>StudioGpu.enabled);
    await page.evaluate(()=>{
      window.jobs=[];const original=StudioGpu.renderBitmap,draw=GpuCameraPreview.prototype.draw;
      StudioGpu.renderBitmap=function(scene,w,h,m,state,options){
        jobs.push({w,h,x:m.e,y:m.f,s:m.a,priority:options?.priority});
        return original.apply(this,arguments);
      };
      GpuCameraPreview.prototype.draw=function(canvas,v,...args){
        const result=draw.call(this,canvas,v,...args);
        if(result.exact)window.pose={...v};
        return result;
      };
    });
    const art='<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="2000">'+
      '<rect width="2400" height="2000" fill="#397" opacity=".55"/><circle cx="1200" cy="1000" r="275" fill="#f96"/></svg>';
    await page.locator("#file").setInputFiles({name:"pan.svg",mimeType:"image/svg+xml",buffer:Buffer.from(art)});
    await page.waitForFunction(()=>window.pose);
    await page.evaluate(()=>jobs.length=0);await page.locator("#zoom").click();
    await page.waitForFunction(()=>pose.s===1);
    const first=await page.evaluate(()=>({pose,jobs:jobs.filter(j=>j.priority==="view")}));
    assert.equal(first.jobs.length,1);
    assert.deepEqual([first.jobs[0].w,first.jobs[0].h],[first.pose.w,first.pose.h]);
    await page.evaluate(()=>jobs.length=0);await page.locator("#stage").press("ArrowRight");
    await page.waitForFunction(x=>pose.x===x,first.pose.x-32);
    const pan=await page.evaluate(()=>jobs.filter(j=>j.priority==="view"));
    assert.deepEqual(pan.map(j=>[j.w,j.h]),[[32,first.pose.h]]);
    await page.evaluate(()=>jobs.length=0);await page.locator("#stage").press("ArrowLeft");
    await page.waitForFunction(x=>pose.x===x,first.pose.x);
    assert.deepEqual(await page.evaluate(()=>jobs.filter(j=>j.priority==="view")),[]);
    // Real panning often settles on a different device-pixel phase than the first view.
    // From that new position an integer move must still get a strip and a GPU-free return.
    await page.evaluate(()=>Object.defineProperty(StudioGpu,"prefetchEnabled",{value:false}));
    const stage=await page.locator("#stage").boundingBox(),x=Math.round(stage.x+100),y=Math.round(stage.y+100);
    async function move(dx,expectedX){
      await page.evaluate(()=>jobs.length=0);
      await page.mouse.move(x,y);await page.mouse.down();
      await page.evaluate(({x,y,dx})=>document.getElementById("stage").dispatchEvent(new PointerEvent("pointermove",{
        pointerId:1,buttons:1,clientX:x+dx,clientY:y,bubbles:true
      })),{x,y,dx});
      await page.mouse.up();
      await page.waitForFunction(expected=>Math.abs(pose.x-expected)<1e-6,expectedX);
      return page.evaluate(()=>jobs.filter(j=>j.priority==="view").map(j=>[j.w,j.h]));
    }
    const shifted=first.pose.x+.375;
    const fraction=await move(.375,shifted);
    assert(fraction.some(([w,h])=>w===first.pose.w&&h===first.pose.h),JSON.stringify(fraction));
    assert.deepEqual(await move(150,shifted+150),[[150,first.pose.h]]);
    assert.deepEqual(await move(-150,shifted),[]);
    assert.deepEqual(await move(-.375,first.pose.x),[]);
    await page.locator(".close-tab").click();
    assert.equal(await page.evaluate(()=>CameraTileCache.bytes),0);
  }finally{await browser.close();}
});

test("tile ownership, phase, LRU and partially invalidated regions",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();await page.goto(studio);
    const r=await page.evaluate(()=>{
      const cache=CameraTileCache,scene={width:1800,height:600};
      const doc=cache.document(scene,"{}",1),cam={s:1,x:.25,y:.5,w:500,h:450};
      const level=cache.activate(doc,scene,cam),source=new OffscreenCanvas(650,130);
      const strip={x:350,y:20,w:650,h:130};
      level.store(source,strip,null);
      const entire=level.missing(strip);
      level.invalidate({x:484,y:22,w:78,h:45});
      const damage=level.missing(strip);
      const phases=[level.aligned({...cam,x:32.25}),level.aligned({...cam,x:32.5})];
      // A small visible rectangle can straddle four full tile allocations.
      const oldLimit=cache.limit;cache.limit=512*512*4;
      const fits=level.fits({x:500,y:500,w:15,h:20});
      level.store(source,{x:1250,y:20,w:500,h:120},null);
      const within=cache.bytes<=cache.limit;cache.limit=oldLimit;
      cache.activate(doc,scene,{...cam,s:2});cache.activate(doc,scene,{...cam,s:4});
      const levels=doc.levels.map(l=>l.s);cache.release(scene);
      return {entire,damage,phases,fits,within,levels,released:cache.bytes};
    });
    assert.deepEqual(r,{entire:[],damage:[{x:484,y:22,w:78,h:45}],phases:[true,false],
      fits:false,within:true,levels:[4,2],released:0});
  }finally{await browser.close();}
});

test("idle work completes a nearly visible document and only follows the pan at high zoom",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1060,height:750},deviceScaleFactor:1});
    await page.goto(studio);await page.waitForFunction(()=>StudioGpu.enabled);
    await page.evaluate(()=>{
      const draw=GpuCameraPreview.prototype.draw;
      GpuCameraPreview.prototype.draw=function(canvas,v,...args){
        const result=draw.call(this,canvas,v,...args);
        window.testPreview=this;
        if(result.exact)window.pose={...v};
        return result;
      };
    });
    const art='<svg xmlns="http://www.w3.org/2000/svg" width="650" height="820"><rect width="650" height="820" fill="red"/></svg>';
    await page.locator("#file").setInputFiles({name:"fill.svg",mimeType:"image/svg+xml",buffer:Buffer.from(art)});
    await page.waitForFunction(()=>window.pose);await page.locator("#zoom").click();
    await page.waitForFunction(()=>{
      const level=testPreview.cache.levels[0];
      return pose.s===1&&level.s===1&&level.filled===level.bounds.w*level.bounds.h;
    });
    await page.evaluate(()=>{for(let n=0;n<4;n++)document.getElementById("plus").click();});
    await page.waitForFunction(()=>pose.s>3.9);
    const start=await page.evaluate(()=>({...pose,filled:testPreview.cache.levels[0].filled}));
    await page.locator("#stage").press("ArrowRight");await page.waitForFunction(x=>pose.x===x,start.x-32);
    await page.waitForFunction(initial=>{
      // More than the newly exposed strip has been populated in the direction of travel.
      return testPreview.cache.levels[0].filled>initial+pose.h*32;
    },start.filled);
    const result=await page.evaluate(()=>{
      const [large,previous]=testPreview.cache.levels;
      return {large:large.filled,whole:large.bounds.w*large.bounds.h,previous:previous.s,levels:testPreview.cache.levels.length};
    });
    assert.equal(result.levels,2);assert.equal(result.previous,1);
    assert(result.large<result.whole/2,JSON.stringify(result));
  }finally{await browser.close();}
});

test("moving cached strips, transparent pixels and the old viewport cover each device pixel once",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:800,height:400}});
    await page.goto(studio);
    await page.evaluate(()=>{
      const fixture=document.createElement("div");fixture.id="strip-fixture";
      fixture.style.cssText="position:fixed;top:0;left:0;width:150px;height:50px;background:white;z-index:1000";
      const motion=document.querySelector("#motion").cloneNode(true);
      const host=document.createElement("div");motion.insertBefore(host,motion.lastElementChild);
      fixture.append(motion);document.body.append(fixture);motion.hidden=false;
      const camera={s:1,x:0,y:0,w:150,h:50};
      const surface=(width,x,color)=>{
        const image=createRenderCanvas(width,50),ctx=image.getContext("2d");
        ctx.fillStyle=color;ctx.fillRect(0,0,width,50);
        return {image,s:1,x,y:0,w:width,h:50};
      };
      const base=surface(150,0,"red"),detail=surface(60,-70,"rgba(0,255,0,.5)");
      const cached=surface(90,0,"rgba(0,0,255,.5)").image;
      cached.getContext("2d").clearRect(16,0,16,50);
      const level=new CameraTileCache({width:150,height:50},camera);
      level.store(cached,{x:0,y:0,w:90,h:50},null);
      const alternate=level.rememberPhase({width:150,height:50},{...camera,x:.375});
      const yellow=surface(82,0,"rgba(255,255,0,.5)").image;
      alternate.store(yellow,{x:60,y:0,w:82,h:50},null);
      motion.firstElementChild.replaceChildren(base.image);motion.lastElementChild.replaceChildren(detail.image);
      CameraPreview.showTiles(motion,host,base,detail,level,camera,1,1,alternate);
    });
    const shot=await page.locator("#strip-fixture").screenshot();
    const actual=await page.evaluate(async b64=>{
      const im=await createImageBitmap(new Blob([Uint8Array.from(atob(b64),c=>c.charCodeAt(0))]));
      const c=createRenderCanvas(im.width,im.height),ctx=c.getContext("2d");ctx.drawImage(im,0,0);im.close();
      return [7,22,74,136,146].map(x=>Array.from(ctx.getImageData(x,25,1,1).data));
    },shot.toString("base64"));
    const [blue,white,green,yellow,red]=actual;
    assert(blue[0]>=126&&blue[0]<=128&&blue[1]===blue[0]&&blue[2]===255,JSON.stringify(blue));
    assert.deepEqual(white,[255,255,255,255]);
    assert(green[0]>=126&&green[0]<=128&&green[2]===green[0]&&green[1]===255,JSON.stringify(green));
    assert(yellow[0]===255&&yellow[1]===255&&yellow[2]>=126&&yellow[2]<=128,JSON.stringify(yellow));
    assert.deepEqual(red,[255,0,0,255]);
  }finally{await browser.close();}
});
