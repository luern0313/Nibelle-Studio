const {test}=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {pathToFileURL}=require("node:url"),{chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

test("studio tabs retain the camera, layer baseline and original image across switches",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1120,height:780}});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));

    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    const picker=page.locator("#file"),referencePicker=page.locator("#referenceFile");
    const compare=page.getByRole("button",{name:"对比原图"});
    const tab=name=>page.getByRole("tab",{name,exact:true});
    const close=name=>page.getByRole("button",{name:"关闭 "+name,exact:true});
    const ready=name=>page.waitForFunction(wanted=>
      document.getElementById("filename")?.textContent===wanted&&
      document.getElementById("view")?.dataset.quality==="exact",name);
    const svg=body=>'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64">'+body+'</svg>';
    const rect=(id,color)=>'<rect id="'+id+'" width="96" height="64" fill="'+color+'"/>';
    const file=(name,source)=>({name,mimeType:"image/svg+xml",buffer:Buffer.from(source)});
    const a=file("A.nibsvg",svg(rect("base","red")+rect("top","blue")));
    const b=file("B.svg",svg(rect("base","lime")));
    const c=file("C.nibsvg",svg(rect("base","orange")));
    const order=()=>page.locator("#layerTree>li>.layer-row").evaluateAll(rows=>rows.map(row=>row.dataset.layerId));
    const paper=()=>page.locator("#paper").evaluate(node=>{
      const {m41,m42}=new DOMMatrixReadOnly(node.style.transform);
      return [m41,m42];
    });
    const centerColor=color=>require("./tests/gpu-view.cjs").expectCenter(page,color);

    await picker.setInputFiles([a,file("bad.nibsvg","<broken>"),b,c]);
    await ready(c.name);
    assert.deepEqual(await page.getByRole("tab").allTextContents(),[a.name,b.name,c.name]);
    assert.match(await page.locator("#toast").innerText(),/bad\.nibsvg/);
    const activeRow=page.locator(".document-tab.active");
    const backgrounds=()=>activeRow.evaluate(node=>[node,...node.children].map(element=>getComputedStyle(element).backgroundColor));
    const resting=await backgrounds();
    await tab(c.name).hover();
    const hovering=await backgrounds();
    assert.notEqual(hovering[0],resting[0]);
    assert.deepEqual(hovering.slice(1),["rgba(0, 0, 0, 0)","rgba(0, 0, 0, 0)"]);
    await close(c.name).hover();
    assert.deepEqual(await backgrounds(),hovering);
    await tab(b.name).click();await ready(b.name);
    await close(c.name).click();
    assert.equal(await tab(b.name).getAttribute("aria-selected"),"true");

    const png=await page.evaluate(()=>{
      const canvas=document.createElement("canvas");
      canvas.width=96;canvas.height=64;
      canvas.getContext("2d").fillRect(0,0,96,64);
      return canvas.toDataURL().split(",")[1];
    });
    const image=name=>({name,mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    await tab(a.name).click();await ready(a.name);
    await page.locator("#zoom").click();
    await page.waitForFunction(()=>document.getElementById("zoom").textContent==="100%");
    const [x,y]=await paper();
    const moved=[x-32,y];
    await page.locator("#stage").press("ArrowRight");
    await page.waitForFunction(([x,y])=>{
      const {m41,m42}=new DOMMatrixReadOnly(document.getElementById("paper").style.transform);
      return m41===x&&m42===y;
    },moved);
    await page.locator('[data-layer-id="base"] [data-action="grip"]').press("Alt+ArrowUp");
    await page.locator("#soloLayer").click();
    await centerColor([255,0,0,255]);
    await referencePicker.setInputFiles(image("A.png"));
    await page.waitForFunction(()=>document.getElementById("compareReference").title.startsWith("A.png"));

    await tab(b.name).click();await ready(b.name);
    assert(await compare.isDisabled());
    assert.deepEqual(await order(),["base"]);
    await page.evaluate(()=>{
      const decode=HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode=function(){
        return new Promise(resolve=>{
          window.releaseReference=()=>{
            HTMLImageElement.prototype.decode=decode;
            resolve(decode.call(this));
          };
        });
      };
    });
    await referencePicker.setInputFiles(image("B.png"));
    await page.waitForFunction(()=>Boolean(window.releaseReference));
    await tab(a.name).click();await ready(a.name);
    await page.evaluate(()=>window.releaseReference());
    assert.match(await compare.getAttribute("title"),/^A\.png/);
    assert.equal(await page.locator("#zoom").textContent(),"100%");
    assert.deepEqual(await paper(),moved);
    assert.deepEqual(await order(),["base","top"]);
    assert.equal(await page.locator("#soloLayer").getAttribute("aria-pressed"),"true");
    await page.locator("#resetLayers").click();
    assert.deepEqual(await order(),["top","base"]);
    await centerColor([0,0,255,255]);

    await page.getByRole("button",{name:"查找图层"}).click();
    await page.getByRole("searchbox").fill("top");
    assert.deepEqual(await order(),["top"]);
    await tab(b.name).click();await ready(b.name);
    assert.match(await compare.getAttribute("title"),/^B\.png/);
    await page.locator("#export").click();
    const downloadEvent=page.waitForEvent("download");
    await page.locator("#save").click();
    const download=await downloadEvent;
    assert.equal(download.suggestedFilename(),"B.png");
    const exported=fs.readFileSync(await download.path());
    assert.deepEqual([exported.readUInt32BE(16),exported.readUInt32BE(20)],[96,64]);

    assert.equal(await page.getByRole("searchbox").isVisible(),false);
    await tab(a.name).press("Home");
    assert.equal(await tab(a.name).getAttribute("aria-selected"),"true");
    assert.equal(await page.getByRole("searchbox").inputValue(),"top");
    assert.deepEqual(await order(),["top"]);
    await page.getByRole("searchbox").press("Escape");
    assert.deepEqual(await order(),["top","base"]);
    await close(a.name).click();
    assert.equal(await tab(b.name).getAttribute("aria-selected"),"true");
    await close(b.name).click();
    assert(await page.locator("#emptyState").isVisible());
    assert(await page.locator("#export").isDisabled());
    assert.equal(await page.getByRole("tab").count(),0);
    await picker.setInputFiles(b);
    await ready(b.name);
    assert(await compare.isDisabled());
    assert.deepEqual(errors,[]);
  }finally{await browser.close()}
});
