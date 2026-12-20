// Reproducible UI workload. One camera input per animation frame; no renderer hooks in the app.
const {studioPath}=require("./tests/studio-entry.cjs");
const {chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");
const {pathToFileURL}=require("node:url");
const path=require("node:path");

async function measure(file, runs, dpr){
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:dpr});
    await page.addInitScript(()=>{
      const request=window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame=cb=>request(t=>{
        if(cb.name!=="draw"||!window.cameraSample)return cb(t);
        const start=performance.now();cb(t);
        const end=performance.now();
        window.cameraSample.work.push(end-start);
        window.cameraSample.response.push(end-window.cameraSample.lastInput);
      });
    });
    await page.goto(pathToFileURL(path.resolve(file)).href);
    const drawing=path.join(__dirname,"tests/fixtures/layered-geometry.svg");
    await page.locator("#file").setInputFiles(drawing);
    await page.waitForFunction(()=>document.getElementById("status").textContent.startsWith("已渲染"));
    const rows=[];
    for(let run=0;run<runs;run++)for(const mode of ["pan-1x","wheel","pan-4x"]){
      await page.locator("#fit").click();await page.locator("#zoom").click();
      if(mode==="pan-4x")for(let i=0;i<4;i++)await page.locator("#plus").click();
      const nav=await page.locator("#mini").boundingBox();
      await page.mouse.click(nav.x+.43*nav.width,nav.y+.43*nav.height);
      const box=await page.locator("#stage").boundingBox(),x=box.x+.49*box.width,y=box.y+.49*box.height;
      await page.mouse.move(x,y);if(mode!=="wheel")await page.mouse.down();
      await page.waitForTimeout(900);
      const row=await page.evaluate(async({mode,x,y})=>{
        const stage=document.getElementById("stage"),times=[],work=[],response=[];
        await new Promise(done=>{
          let i=0;
          function tick(time){
            times.push(time);
            if(i===48){done();return}
            const phase=(i+1)*Math.PI*2/48;
            window.cameraSample={work,response,lastInput:performance.now()};
            if(mode==="wheel")stage.dispatchEvent(new WheelEvent("wheel",{clientX:x,clientY:y,deltaY:i<24?-9:9,cancelable:true}));
            else stage.dispatchEvent(new PointerEvent("pointermove",{pointerId:1,buttons:1,clientX:x+Math.sin(phase)*140,clientY:y+Math.sin(2*phase)*52}));
            i++;requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
        window.cameraSample=null;
        const intervals=times.slice(1).map((t,i)=>t-times[i]);
        const p95=list=>list.slice().sort((a,b)=>a-b)[Math.ceil(list.length*.95)-1];
        return {fps:48000/(times.at(-1)-times[0]),frameP95:p95(intervals),over33:intervals.filter(t=>t>33.5).length,
          mainP95:p95(work),inputToDrawP95:p95(response),draws:work.length};
      },{mode,x,y});
      if(mode!=="wheel")await page.mouse.up();
      rows.push({run:run+1,mode,...row});
    }
    return {browser:browser.version(),drawing:path.basename(drawing),viewport:"1440×900",dpr,rows};
  }finally{await browser.close()}
}
measure(process.argv[2]||studioPath,Number(process.argv[3]||3),Number(process.argv[4]||1))
  .then(v=>console.log(JSON.stringify(v,null,2))).catch(e=>{console.error(e);process.exitCode=1});
