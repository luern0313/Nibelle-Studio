const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {launchOptions}=require("./cli/renderer.cjs");

test("paint references survive solo, transforms and worker hydration; edge softness follows each contour",async()=>{
  const browser=await chromium.launch(launchOptions());
  try{
    const page=await browser.newPage();
    await require("./tests/gpu-view.cjs").installGPUReadback(page);
    await page.goto(pathToFileURL(path.join(__dirname,"studio.html")).href);
    await page.waitForFunction(()=>StudioGpu.enabled);
    const result=await page.evaluate(async()=>{
      const wrap=body=>'<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="140" height="110">'+body+'</svg>';
      const base='<g id="base-group" transform="translate(20 10)" opacity=".5">'+
        '<path id="base" fill="red" fill-rule="evenodd" nib:edgeBlur="2" d="M10 10h64v52h-64z M28 24h20v14h-20z"/></g>';
      async function stencil(key,id){
        const scene=await StudioGpu.open(wrap(base+'<g transform="translate(-5 3)"><rect width="140" height="110" fill="blue" nib:'+key+'="#'+id+'"/></g>'));
        const state=JSON.stringify({hidden:["base-group"]});
        const canvas=await gpuImage(scene,1,state);
        const cc=canvas.getContext("2d");
        return {values:[[28,44],[34,44],[56,42],[37,65],[110,65]].map(([x,y])=>cc.getImageData(x,y,1,1).data[3]),
          worker:canvas.toDataURL()===(await gpuImage(scene,1,state)).toDataURL()};
      }
      const variable='nib:edgeProfile="0:0 .20:0 .43:4 .65:4 .80:0 1:0"';
      const d='M20 20h80v60h-80z';
      const xml=attr=>wrap('<path fill="#dd7650" d="'+d+'" '+attr+'/>');
      const s=await StudioGpu.open(xml(variable)),full=await gpuImage(s,2),cc=full.getContext("2d");
      const at=(x,y)=>cc.getImageData(x*2,y*2,1,1).data[3];
      const patch=await gpuCrop(s,54,40,new DOMMatrix([2,0,0,2,-170,-80]));
      const a=cc.getImageData(170,80,54,40).data,b=patch.getContext("2d").getImageData(0,0,54,40).data;
      let cropMax=0;for(let i=3;i<a.length;i+=4)cropMax=Math.max(cropMax,Math.abs(a[i]-b[i]));
      const invalid=await Promise.all([
        xml('nib:edgeProfile="0:1 1:2"'),xml(variable).replace(d,'M20 20h40'),
        wrap('<rect nib:clipTo="#missing"/>'),wrap('<g id="a"><rect nib:alphaTo="#a"/></g>'),
        wrap('<rect id="a" nib:alphaTo="#b"/><rect id="b" nib:alphaTo="#a"/>'),
        wrap('<defs><mask id="m"><rect nib:alphaTo="#base"/></mask></defs>'+base)
      ].map(async str=>{try{await StudioGpu.open(str);return false}catch{return true}}));
      function pixelDifference(left,right){
        const pixels=c=>c.getContext("2d").getImageData(0,0,c.width,c.height).data;
        const a=pixels(left),b=pixels(right);
        let max=0;
        for(let i=0;i<a.length;i+=4){
          max=Math.max(max,Math.abs(a[i+3]-b[i+3]));
          for(let j=i;j<i+3;j++)max=Math.max(max,Math.abs(a[j]*a[i+3]-b[j]*b[i+3])/255);
        }
        return max;
      }
      return {geometry:await stencil("clipTo","base"),alpha:await stencil("alphaTo","base-group"),
        hard:at(40,18),soft:at(102,55),inside:at(65,46),cropMax,
        hydrationDelta:pixelDifference(full,await gpuImage(xml(variable),2)),
        constant:(await gpuImage(xml('nib:edgeProfile="0:2 1:2"'))).toDataURL()===
          (await gpuImage(xml('nib:edgeBlur="2"'))).toDataURL(),invalid};
    });
    assert.deepEqual(result.geometry.values,[0,255,0,255,0]);
    const [soft,inside,hole,second,outside]=result.alpha.values;
    assert(soft>0&&soft<60&&inside>=120&&inside<=128&&hole<5&&second>=120&&outside===0,JSON.stringify(result));
    assert(result.geometry.worker&&result.alpha.worker&&result.hydrationDelta<=1&&result.constant,JSON.stringify(result));
    assert(result.hard===0&&result.soft>10&&result.soft<125&&result.inside===255&&result.cropMax<=2,JSON.stringify(result));
    assert(result.invalid.every(Boolean));
  }finally{await browser.close()}
});
