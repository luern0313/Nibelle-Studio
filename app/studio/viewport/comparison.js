"use strict";

function readyReference(tab){
  return tab?.referenceLoading?null:tab?.reference?.image??null;
}

// Reference images and masks share the area covering the current drawing.
// Each owns its own asynchronous work and can be dismissed independently.
function createStudioComparison($,documents,{ready,queue,clearHover,renderError,rememberReference,referenceChanged,report}){
  const stage=$("stage"),referenceView=$("referenceView"),compareReference=$("compareReference");
  let referenceTarget=null,heldReference=null,maskView=null;

  function placeReference(){
    const {scene,camera:{zoom,panX,panY}}=documents.active;
    referenceView.style.width=scene.width*zoom+"px";
    referenceView.style.height=scene.height*zoom+"px";
    referenceView.style.transform="translate("+panX+"px,"+panY+"px)";
  }
  function showReference(input){
    if(!ready()||!readyReference(documents.active)||heldReference!==null||maskView)return false;
    heldReference=input;
    placeReference();
    referenceView.hidden=false;
    compareReference.setAttribute("aria-pressed","true");
    queue();
    return true;
  }
  function hideReference(){
    if(heldReference===null)return;
    const input=heldReference;
    heldReference=null;
    referenceView.hidden=true;
    queue();
    compareReference.setAttribute("aria-pressed","false");
    if(typeof input==="number"&&compareReference.hasPointerCapture(input))compareReference.releasePointerCapture(input);
  }
  function showMask(item,kind){
    clearHover();
    if(maskView){
      clearTimeout(maskView.timer);maskView.request?.abort();
      StudioGpu.releaseSurface(maskView.canvas);maskView.canvas.remove();maskView=null;
    }
    queue();
    if(!item||!ready())return;
    hideReference();
    const canvas=document.createElement("canvas");
    canvas.id="maskView";canvas.hidden=true;canvas.setAttribute("aria-label","遮罩预览");
    stage.insertBefore(canvas,referenceView);
    maskView={item,kind,canvas,camera:null,wanted:null,request:null,timer:0};
  }
  function drawMask(camera){
    const held=maskView,{item,kind,canvas}=held,old=held.camera,k=window.devicePixelRatio||1;
    if(old){
      const scale=camera.s/old.s;
      canvas.style.transformOrigin="0 0";
      canvas.style.width=old.w/k+"px";canvas.style.height=old.h/k+"px";
      canvas.style.transform="matrix("+[scale,0,0,scale,(camera.x-old.x*scale)/k,(camera.y-old.y*scale)/k].join(",")+")";
    }
    if(CameraPreview.sameCamera(held.wanted,camera))return;
    held.wanted=camera;clearTimeout(held.timer);held.request?.abort();
    const scene=documents.active.scene,request=held.request=new AbortController();
    const paint=async()=>{
      const view=new DOMMatrix([camera.s,0,0,camera.s,camera.x,camera.y]);
      const state=LayerStack.forScene(scene).coverageState(item,kind);
      try{
        const image=await StudioGpu.renderBitmap(scene,camera.w,camera.h,view,state,{priority:"view",signal:request.signal});
        if(request.signal.aborted||maskView!==held){image.close();return;}
        canvas.width=camera.w;canvas.height=camera.h;
        canvas.getContext("bitmaprenderer").transferFromImageBitmap(image);
        canvas.style.width=camera.w/k+"px";canvas.style.height=camera.h/k+"px";canvas.style.transform="";
        held.camera=camera;canvas.hidden=false;
      }catch(error){if(!request.signal.aborted&&maskView===held)renderError(error);}
    };
    held.timer=setTimeout(paint,old?90:0);
  }
  function showTabReference(){
    const reference=documents.active?.reference?.image?documents.active.reference:null;
    hideReference();
    referenceView.replaceChildren(...(reference?[reference.image]:[]));
  }
  async function attachReference(tab,reference,remember=false){
    if(!tab||!reference||!documents.has(tab))return;
    // Reserve the revision before loading an example so a manual choice always wins.
    const ticket=++tab.referenceRevision;
    tab.referenceLoading=true;
    if(documents.active===tab){
      syncControls();
      referenceChanged();
    }
    let url,image;
    try{
      const loaded=await reference;
      if(!documents.has(tab)||ticket!==tab.referenceRevision)return;
      const {name,blob:source,builtin}=loaded;
      // A disk-backed File can become unreadable after it changes on disk.
      const blob=source instanceof File?new Blob([await source.arrayBuffer()],{type:source.type}):source;
      if(!documents.has(tab)||ticket!==tab.referenceRevision)return;
      url=URL.createObjectURL(blob);image=new Image();image.alt="原图";image.src=url;
      await image.decode();
      if(!documents.has(tab)||ticket!==tab.referenceRevision)return;
      const previous=tab.reference;
      tab.reference={name,blob,image,url,builtin};
      if(documents.active===tab)showTabReference();
      if(previous?.url)URL.revokeObjectURL(previous.url);
      if(remember)rememberReference(tab);
    }catch(e){
      if(documents.active===tab&&ticket===tab.referenceRevision)report("加载原图失败，"+e.message);
    }finally{
      if(url&&tab.reference?.image!==image)URL.revokeObjectURL(url);
      if(ticket===tab.referenceRevision){
        tab.referenceLoading=false;
        if(documents.active===tab){
          syncControls();
          referenceChanged();
        }
      }
    }
  }
  function syncControls(){
    const tab=documents.active,image=readyReference(tab);
    compareReference.disabled=!ready()||!image;
    compareReference.title=tab?.referenceLoading?"正在加载原图…":
      image?tab.reference.name+"（按住显示原图，松开恢复画稿）":"请先加载原图";
  }
  function invalidate(){
    if(!maskView)return;
    clearTimeout(maskView.timer);
    maskView.request?.abort();
    maskView.wanted=null;
  }
  function draw(camera){
    if(heldReference!==null)placeReference();
    if(maskView)drawMask(camera);
  }

  $("openReference").onclick=()=>{
    referenceTarget=documents.active;
    $("referenceFile").click();
  };
  $("referenceFile").oncancel=()=>{referenceTarget=null};
  $("referenceFile").onchange=e=>{
    const file=e.target.files[0];
    if(file)attachReference(referenceTarget??documents.active,{name:file.name,blob:file},true);
    referenceTarget=null;e.target.value="";
  };
  compareReference.onpointerdown=e=>{
    if(e.button===0&&showReference(e.pointerId))compareReference.setPointerCapture(e.pointerId);
  };
  function finishReferencePointer(e){
    if(heldReference===e.pointerId)hideReference();
  }
  compareReference.onpointerup=compareReference.onpointercancel=compareReference.onlostpointercapture=finishReferencePointer;
  compareReference.onkeydown=e=>{
    if(e.key!==" "&&e.key!=="Enter")return;
    e.preventDefault();
    if(!e.repeat)showReference(e.key);
  };
  compareReference.onkeyup=e=>{
    if(heldReference!==e.key)return;
    e.preventDefault();
    hideReference();
  };
  compareReference.onblur=hideReference;

  return {showMask,hideReference,draw,invalidate,syncControls,open:showTabReference,
    attachReference,
    get masking(){return Boolean(maskView);},
    get covered(){return Boolean(maskView)||heldReference!==null;}};
}

// Fit to the full drawing before cropping, just like #referenceView.
function drawSheetReference(ctx,image,left,top,w,h,crop){
  const width=crop?.scene.width??w,height=crop?.scene.height??h;
  const scale=Math.min(width/image.naturalWidth,height/image.naturalHeight);
  const rw=image.naturalWidth*scale,rh=image.naturalHeight*scale;
  const x=(width-rw)/2,y=(height-rh)/2;
  if(!crop){
    ctx.drawImage(image,left+x,top+y,rw,rh);
    return;
  }
  // Convert rounded 1x pixels back to document units, then to source pixels.
  // drawImage clips out-of-bounds source areas and leaves the margins clear.
  const [cols,rows]=Nibelle.outputSize(crop.scene,1);
  const sx=width/cols,sy=height/rows;
  ctx.drawImage(image,(crop.x*sx-x)/scale,(crop.y*sy-y)/scale,
    crop.width*sx/scale,crop.height*sy/scale,left,top,w,h);
}

function drawSheetRow(ctx,drawing,reference,layout){
  const {top,left,right,font,crop,titleY=top/2,w=drawing.width,h=drawing.height}=layout;
  ctx.fillStyle="#242824";
  ctx.font='600 '+font+'px "Microsoft YaHei","PingFang SC",sans-serif';
  ctx.textAlign="center";
  function column(x,title){
    ctx.fillText(title,x+w/2,titleY);
    ctx.clearRect(x,top,w,h);
  }
  if(reference){
    column(left,"原图");
    drawSheetReference(ctx,reference,left,top,w,h,crop);
  }
  column(right,crop?"画稿":"临摹图");
  ctx.drawImage(drawing,right,top,w,h);
}

async function studioSheetPng({width,height},signal,draw,error){
  signal.throwIfAborted();
  const canvas=createRenderCanvas(width,height);
  try{
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,width,height);
    ctx.textBaseline="middle";
    ctx.imageSmoothingQuality="high";
    await draw(ctx);
    signal.throwIfAborted();
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    signal.throwIfAborted();
    if(!blob)throw Error(error);
    return blob;
  }finally{
    canvas.width=canvas.height=1;
  }
}
