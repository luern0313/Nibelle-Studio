"use strict";
const assert=require("node:assert/strict");

async function gpuAvailable(page){
  await page.waitForFunction(()=>StudioGpu.enabled||document.getElementById("status").textContent==="GPU 不可用");
  return page.evaluate(()=>StudioGpu.enabled);
}

// Sample the presented framebuffer, including WebGPU swap-chain presentation.
async function expectCenter(page,color,selector="#paper"){
  await page.waitForFunction(()=>document.querySelector("#view")?.dataset.quality==="exact");
  const deadline=Date.now()+6000;
  let pixel;
  do{
    const b=await page.locator(selector).boundingBox();
    const screenshot=await page.screenshot({clip:{x:Math.floor(b.x+b.width/2),y:Math.floor(b.y+b.height/2),width:1,height:1}});
    pixel=await page.evaluate(async base64=>{
      const img=await createImageBitmap(new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))]));
      const canvas=document.createElement("canvas");canvas.width=canvas.height=1;
      const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);img.close();
      return [...ctx.getImageData(0,0,1,1).data];
    },screenshot.toString("base64"));
    if(color.every((v,k)=>v===pixel[k]))return;
  }while(Date.now()<deadline);
  assert.deepEqual(pixel,color);
}
async function installGPUReadback(page){
  await page.addInitScript(()=>{
    window.gpuCrop=async(scene,w,h,matrix,state="{}")=>{
      const frame=document.createElement("canvas");frame.width=w;frame.height=h;
      const copy=document.createElement("canvas");copy.width=w;copy.height=h;
      try{
        await StudioGpu.paint(scene,frame,matrix,state);
        copy.getContext("2d",{willReadFrequently:true}).drawImage(frame,0,0);
      }finally{StudioGpu.releaseSurface(frame);}
      return copy;
    };
    window.gpuImage=async(xml,k=1,state="{}")=>{
      const doc=typeof xml==="string"?await StudioGpu.open(xml):xml;
      try{return await gpuCrop(doc,Math.round(doc.width*k),Math.round(doc.height*k),new DOMMatrix().scale(k),state);}
      finally{if(typeof xml==="string")StudioGpu.release(doc);}
    };
  });
}
async function trackGPUFrames(page){
  await page.evaluate(()=>{
    window.gpuFrames=new Map();
    const draw=GpuCameraPreview.prototype.draw;
    GpuCameraPreview.prototype.draw=function(canvas,camera,...args){
      const result=draw.call(this,canvas,camera,...args);
      if(!result.exact)return result;
      const copy=document.createElement("canvas");copy.width=canvas.width;copy.height=canvas.height;
      copy.getContext("2d",{willReadFrequently:true}).drawImage(canvas,0,0);
      const matrix=new DOMMatrix([camera.s,0,0,camera.s,camera.x,camera.y]);
      gpuFrames.set("view",{scene:this.scene,copy,matrix,state:this.state,region:this.lastDamage});
      gpuFrames.set("mini",{copy:document.getElementById("mini")});
      return result;
    };
  });
}
module.exports={gpuAvailable,expectCenter,installGPUReadback,trackGPUFrames};

