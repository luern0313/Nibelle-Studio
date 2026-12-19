"use strict";
const {gpuAvailable}=require("./tests/gpu-view.cjs");
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {pathToFileURL}=require("node:url"),{spawnSync}=require("node:child_process");
const {chromium}=require("playwright"),{launchOptions}=require("./cli/renderer.cjs");
const system={win32:"windows",darwin:"macos",linux:"linux"}[process.platform];
const arch=system==="windows"?"x64":process.arch;
const binary=path.join(__dirname,"cli/bin",system+"-"+arch,system==="windows"?"nibelle.exe":"nibelle");
const source=path.join(__dirname,"tests/fixtures/gpu-formats.svg");

test("native and offline Studio share the GPU painter, crop grid, transparency and layer state",async t=>{
  const probe=spawnSync(binary,["probe"],{encoding:"utf8"});
  if(probe.status===75){t.skip("没有原生图形适配器");return}
  assert.equal(probe.status,0,probe.error?.message||probe.stderr);
  if(JSON.parse(probe.stdout).software){t.skip("没有硬件适配器");return}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nibelle-engine-test-"));
  const browser=await chromium.launch(launchOptions());
  try{
    function native(file,params=[]){
      const out=path.join(dir,file);const r=spawnSync(binary,["render",source,...params,"--out",out],{encoding:"utf8"});
      assert.equal(r.status,0,r.stderr);assert.doesNotMatch(r.stderr,/renderer_fallback/);return fs.readFileSync(out).toString("base64");
    }
    const full=native("full.png"),crop=native("crop.png",["--region","997","12","42","68"]);
    const page=await browser.newPage({acceptDownloads:true});
    await page.addInitScript(()=>{
      if(!globalThis.GPUAdapter)return;
      const request=GPUAdapter.prototype.requestDevice;
      GPUAdapter.prototype.requestDevice=async function(...args){
        const device=await request.apply(this,args);window.testDevice=device;return device;
      };
    });
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    if(!await gpuAvailable(page)){
      const hasAdapter=await page.evaluate(async()=>Boolean(await navigator.gpu?.requestAdapter()));
      if(!hasAdapter){t.skip("浏览器未提供可用 WebGPU");return}
      assert.fail(await page.locator("#toast").textContent());
    }
    const errors=[];page.on("pageerror",e=>errors.push(e.message));
    await page.locator("#file").setInputFiles(source);
    const ready=()=>page.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact");
    await ready();assert.ok(await page.evaluate(()=>StudioGpu.enabled));
    async function save(name){
      await page.locator("#export").click();const done=page.waitForEvent("download");await page.locator("#save").click();
      const dest=path.join(dir,name);await(await done).saveAs(dest);return fs.readFileSync(dest).toString("base64");
    }
    const web=await save("web.png");
    const pixels=await page.evaluate(async ([native,web,crop])=>{
      async function decode(s){
        const img=await createImageBitmap(new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))]));
        const can=document.createElement("canvas");can.width=img.width;can.height=img.height;const ctx=can.getContext("2d");ctx.drawImage(img,0,0);img.close();return ctx;
      }
      const a=await decode(native),b=await decode(web),c=await decode(crop);
      const diff=(l,r)=>{let peakA=0,mean=0;for(let i=0;i<l.length;i+=4){const aa=l[i+3],ba=r[i+3];peakA=Math.max(peakA,Math.abs(aa-ba));mean+=Math.max(...[0,1,2].map(k=>Math.abs(l[i+k]*aa-r[i+k]*ba)/255),Math.abs(aa-ba));}return {peakA,mean:mean/(l.length/4)}};
      const image=b.getImageData(0,0,1042,96).data;
      return {between:diff(a.getImageData(0,0,1042,96).data,image),seam:diff(a.getImageData(997,12,42,68).data,c.getImageData(0,0,42,68).data),outside:image[3],inside:Array.from(b.getImageData(512,24,1,1).data)};
    },[full,web,crop]);
    assert.equal(pixels.outside,0);assert.deepEqual(pixels.inside,[218,229,243,255]);
    assert.ok(pixels.between.mean<1&&pixels.between.peakA<12,JSON.stringify(pixels));assert.ok(pixels.seam.mean<0.3,JSON.stringify(pixels));
    const sample=await page.locator("#paper").evaluate(el=>{
      const b=el.getBoundingClientRect();return {x:Math.floor(b.x+512*b.width/1042),y:Math.floor(b.y+24*b.height/96),width:1,height:1};
    });
    async function screenPixel(){
      const encoded=(await page.screenshot({clip:sample})).toString("base64");
      return page.evaluate(async b64=>{
        const img=await createImageBitmap(new Blob([Uint8Array.from(atob(b64),s=>s.charCodeAt(0))]));
        const c=document.createElement("canvas");c.width=c.height=1;const ctx=c.getContext("2d");
        ctx.drawImage(img,0,0);img.close();return [...ctx.getImageData(0,0,1,1).data];
      },encoded);
    }
    assert.deepEqual(await screenPixel(),pixels.inside);
    const art=page.locator('[data-layer-id="art"]');
    await art.locator('[data-action="fold"]').click();
    const eye=page.locator('[data-layer-id="base"] [data-action="eye"]');
    await eye.click();await ready();assert.notDeepEqual(await screenPixel(),pixels.inside);
    await eye.click();await ready();assert.deepEqual(await screenPixel(),pixels.inside);
    await page.locator("#grid").click();
    const previous=await page.evaluate(()=>StudioGpu.previewVersion);
    async function destroyDevice(){
      if(await page.evaluate(()=>StudioGpu.prefetchEnabled)){
        const worker=page.workers().at(-1);
        assert.ok(worker,"the active GPU worker must own the device");
        await worker.evaluate(()=>gpuEndpoint.device.destroy());
      }else await page.evaluate(()=>window.testDevice.destroy());
    }
    await destroyDevice();
    await page.waitForFunction(n=>StudioGpu.enabled&&StudioGpu.previewVersion>n,previous);await ready();
    await destroyDevice();
    await page.waitForFunction(()=>!StudioGpu.enabled&&document.getElementById("status").textContent==="GPU 不可用");
    assert.ok(await page.locator("#export").isDisabled());assert.deepEqual(errors,[]);
  }finally{await browser.close();for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));fs.rmdirSync(dir)}
});

test("closing the recovering document leaves the replacement GPU available for another file",async t=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    if(!await gpuAvailable(page)||!await page.evaluate(()=>StudioGpu.prefetchEnabled)){t.skip("没有硬件 Worker WebGPU");return;}
    const open=async name=>{
      await page.locator("#file").setInputFiles({name,mimeType:"image/svg+xml",buffer:Buffer.from('<svg width="12" height="12" xmlns="http://www.w3.org/2000/svg"><rect width="12" height="12" fill="red"/></svg>')});
      await page.waitForFunction(name=>document.querySelector("#filename")?.textContent===name&&document.querySelector("#view").dataset.quality==="exact",name);
    };
    await open("before.svg");
    await page.evaluate(()=>{
      const version=StudioGpu.previewVersion,post=Worker.prototype.postMessage;
      Worker.prototype.postMessage=function(data,...rest){
        if(data.op==="paint"&&StudioGpu.enabled&&StudioGpu.previewVersion>version&&!window.releaseRecoveryProbe){
          window.releaseRecoveryProbe=()=>post.call(this,data,...rest);
        }else post.call(this,data,...rest);
      };
    });
    await page.workers().at(-1).evaluate(()=>gpuEndpoint.device.destroy());
    await page.waitForFunction(()=>Boolean(window.releaseRecoveryProbe));
    await page.locator(".close-tab").click();
    await page.locator("#emptyState").waitFor();
    await page.evaluate(()=>releaseRecoveryProbe());
    assert.equal(await page.evaluate(()=>StudioGpu.enabled&&!StudioGpu.lost),true);
    await open("after.svg");
  }finally{await browser.close();}
});

test("missing GPU returns a diagnostic without replacing an existing output",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"nibelle-engine-unavailable-"));
  try{
    const opts={encoding:"utf8",env:{...process.env,NIBELLE_TEST_BACKEND:"none"}};
    const file=path.join(dir,"裁片.png");fs.writeFileSync(file,"previous");
    const run=spawnSync(binary,["render",source,"--region","8","6","45","19","--out",file],opts);
    assert.equal(run.status,75,run.stderr);assert.match(run.stderr,/GPU/);
    assert.equal(fs.readFileSync(file,"utf8"),"previous");
  }finally{for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));fs.rmdirSync(dir)}
});
