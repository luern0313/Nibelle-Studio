const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {launchOptions}=require("./render_png.cjs");

test("native edge blur: coverage, scaling, clipping, group composition and preview hydration",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.waitForFunction(()=>StudioGpu.enabled);
    const result=await page.evaluate(async()=>{
      const wrap=body=>'<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" viewBox="0 0 240 80">'+body+'</svg>';
      const form='<rect x="32" y="10" width="176" height="60" fill="#d76238"';
      const rect=(attr="")=>form+" "+attr+"/>";
      function img(s,k=1){return gpuImage(wrap(s),k)}
      const data=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
      const at=(c,x,y)=>[...c.getContext("2d").getImageData(x,y,1,1).data];
      function compare(a,b){
        const u=data(a),v=data(b);let alpha=0,premul=0;
        for(let i=0;i<u.length;i+=4){
          alpha=Math.max(alpha,Math.abs(u[i+3]-v[i+3]));
          for(let j=0;j<3;j++)premul=Math.max(premul,Math.abs(u[i+j]*u[i+3]-v[i+j]*v[i+3])/255);
        }
        return {alpha,premul};
      }
      const blur='nib:edgeBlur="2"';
      const measure=async k=>{
        const c=await img(rect(blur),k),pix=data(c),j=Math.round(39*k);
        const cross=level=>{
          for(let x=21*k;x<42*k;x++){
            const i=(j*c.width+x)*4+3,a=pix[i-4],b=pix[i];
            if(a<level&&b>=level)return (x-.5+(level-a)/(b-a))/k;
          }
        };
        return cross(229.5)-cross(25.5);
      };
      const g=await img('<g '+blur+'>'+rect()+'</g>'),single=await img(rect(blur));
      const clipped=await img('<defs><clipPath id="cut"><rect x="32" y="0" width="100" height="80"/></clipPath></defs><g clip-path="url(#cut)">'+rect(blur)+'</g>');
      const scene=await StudioGpu.open(wrap('<g transform="translate(2 1) scale(.9 1.1)">'+rect(blur)+'</g>'));
      const big=await gpuImage(scene,4);
      function crop(c,x,y,w,h){const a=document.createElement("canvas");a.width=w;a.height=h;a.getContext("2d").drawImage(c,x,y,w,h,0,0,w,h);return a}
      const viewport=await gpuCrop(scene,96,86,new DOMMatrix([4,0,0,4,-112,-79]));
      const pen='<defs><nib:preset id="p"/></defs><path id="line" nib:brush="p" d="M40 30H190" stroke="black" fill="none" stroke-width="5" '+blur+'/>';
      const preset=pen.replace(blur,'').replace('id="p"','id="p" edgeBlur="2"');
      const tileScene=await StudioGpu.open(wrap('<path d="M0 20L240 40V80H0Z" fill="red" '+blur+'/>'));
      const wide=await gpuImage(tileScene,4),strip=await gpuCrop(tileScene,50,110,new DOMMatrix([4,0,0,4,-750,-84]));
      return {noChange:compare(await img(rect()),await img(rect('nib:edgeBlur="0"'))),widths:[await measure(1),await measure(4)],
        rose:at(single,30,38),core:at(single,80,38),clipAlpha:at(clipped,31,38)[3],
        grouped:compare(g,single),fresh:compare(big,await gpuImage(wrap('<g transform="translate(2 1) scale(.9 1.1)">'+rect(blur)+'</g>'),4)),
        crop:compare(viewport,crop(big,112,79,96,86)),pen:at(await img(pen),100,34)[3],
        preset:compare(await img(pen),await img(preset)),tile:compare(strip,crop(wide,750,84,50,110)),
        bad:(await Promise.all(["-2","NaN",""].map(async v=>{try{await StudioGpu.open(wrap(rect('nib:edgeBlur="'+v+'"')));return false}catch{return true}}))).every(Boolean)};
    });
    assert.equal(result.noChange.alpha,0);assert.equal(result.noChange.premul,0);
    for(const width of result.widths)assert(width>4&&width<6.5,JSON.stringify(result));
    assert(Math.abs(result.widths[0]-result.widths[1])<1.05,JSON.stringify(result));
    assert(result.rose[3]>0&&result.rose[3]<100);assert.deepEqual(result.core,[215,98,56,255]);
    assert.equal(result.clipAlpha,0);assert.equal(result.grouped.alpha,0);
    assert.equal(result.fresh.alpha,0);assert(result.crop.alpha<=2&&result.crop.premul<=2,JSON.stringify(result));
    assert(result.pen>0&&result.bad);
    assert.equal(result.preset.alpha,0);assert(result.tile.alpha<=2,JSON.stringify(result.tile));
  }finally{await browser.close()}
});
