const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

test("工作区修复后可在同一页面重连，也会为数据库升级释放连接",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await page.route("http://localhost/workspace-storage",r=>r.fulfill({contentType:"text/html",body:"<title>workspace</title>"}));
    await page.goto("http://localhost/workspace-storage");
    await page.addScriptTag({path:path.join(__dirname,"studio/workspace-storage.js")});
    const result=await page.evaluate(async()=>{
      const name="nibsvg-studio",done=request=>new Promise((resolve,reject)=>{
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
        request.onblocked=()=>reject(Error("仍有连接阻止升级"));
      });
      (await done(indexedDB.open(name,2))).close();
      let error;
      try{await StudioWorkspace.load();}catch(e){error=e.name;}
      await done(indexedDB.deleteDatabase(name));
      await StudioWorkspace.save({activeId:"restored"});
      const {activeId}=await StudioWorkspace.load();
      (await done(indexedDB.open(name,2))).close();
      return [error,activeId];
    });
    assert.deepEqual(result,["VersionError","restored"]);
  }finally{await browser.close();}
});

test("offline workspace restores open drawings and references, and refresh reads the changed disk file",async()=>{
  const folder=fs.mkdtempSync(path.join(__dirname,"tests","nibsvg-workspace-test-"));
  const first=path.join(folder,"first.svg"),second=path.join(folder,"second.nibsvg");
  const image=color=>'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect id="fill" width="80" height="50" fill="'+color+'"/></svg>';
  fs.writeFileSync(first,image("red"),"utf8");
  fs.writeFileSync(second,image("blue"),"utf8");
  let context,page;
  const ready=name=>page.waitForFunction(wanted=>document.getElementById("filename")?.textContent===wanted&&
    document.getElementById("view")?.dataset.quality==="exact",name);
  const waitColor=color=>require("./tests/gpu-view.cjs").expectCenter(page,color);
  const compareButton=()=>page.getByRole("button",{name:"对比原图"});
  async function launch(){
    context=await chromium.launchPersistentContext(path.join(folder,"profile"),{...launchOptions(),viewport:{width:1120,height:780}});
    page=context.pages()[0];

    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
  }
  try{
    await launch();
    const cdp=await context.newCDPSession(page);
    const data={items:[],files:[first,second],dragOperationsMask:1};
    for(const type of ["dragEnter","dragOver","drop"])await cdp.send("Input.dispatchDragEvent",{type,x:200,y:300,data});
    await ready("second.nibsvg");
    assert.deepEqual(await page.getByRole("tab").allTextContents(),["first.svg","second.nibsvg"]);
    const png=await page.evaluate(()=>{
      const canvas=document.createElement("canvas");canvas.width=80;canvas.height=50;
      canvas.getContext("2d").fillRect(0,0,80,50);
      return canvas.toDataURL().split(",")[1];
    });
    const setReference=name=>page.locator("#referenceFile").setInputFiles({name,mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    await setReference("second.png");
    await page.waitForFunction(()=>document.getElementById("compareReference").title.startsWith("second.png"));
    await page.getByRole("tab",{name:"first.svg",exact:true}).click();
    await ready("first.svg");await waitColor([255,0,0,255]);
    await setReference("first.png");
    await page.waitForFunction(async()=>{
      const {tabs}=await StudioWorkspace.load();
      return tabs.length===2&&tabs.every(tab=>tab.handle?.kind==="file"&&tab.reference?.blob instanceof Blob);
    });
    assert.equal(await page.locator(".tools #openReference").count(),1);
    assert.equal(await page.locator(".tools #compareReference").count(),1);
    const referenceUrl=await page.locator("#referenceView img").getAttribute("src");
    fs.writeFileSync(first,image("lime"),"utf8");
    await page.getByRole("button",{name:"重新加载当前画稿"}).click();
    await waitColor([0,255,0,255]);
    assert.equal(await page.locator("#referenceView img").getAttribute("src"),referenceUrl);
    await page.waitForFunction(async()=>{
      const {tabs}=await StudioWorkspace.load();
      return new TextDecoder().decode(tabs.find(tab=>tab.name==="first.svg")?.source).includes('fill="lime"');
    });
    await context.close();context=null;

    await launch();
    await ready("first.svg");await waitColor([0,255,0,255]);
    assert.deepEqual(await page.getByRole("tab").allTextContents(),["first.svg","second.nibsvg"]);
    assert(await page.evaluate(async()=> (await StudioWorkspace.load()).tabs.every(tab=>tab.handle?.kind==="file")));
    await page.waitForFunction(()=>document.getElementById("compareReference").title.startsWith("first.png"));
    await compareButton().focus();
    await page.keyboard.down("Space");
    assert(await page.locator("#referenceView").isVisible());
    await page.keyboard.up("Space");
    assert(!(await page.locator("#referenceView").isVisible()));
    await page.getByRole("tab",{name:"second.nibsvg",exact:true}).click();
    await ready("second.nibsvg");
    assert.match(await compareButton().getAttribute("title"),/^second\.png/);
    await page.getByRole("button",{name:"关闭 second.nibsvg",exact:true}).click();
    await page.waitForFunction(async()=> (await StudioWorkspace.load()).tabs.length===1);
    await page.reload();
    await ready("first.svg");
    assert.deepEqual(await page.getByRole("tab").allTextContents(),["first.svg"]);
  }finally{
    await context?.close();
    assert.equal(path.dirname(path.resolve(folder)),path.join(__dirname,"tests"));
    assert(path.basename(folder).startsWith("nibsvg-workspace-test-"));
    fs.rmSync(folder,{recursive:true,force:true});
  }
});
