"use strict";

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
    if(!ready()||!documents.active.reference?.image||heldReference!==null||maskView)return false;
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
    const tab=documents.active,reference=tab?.reference;
    compareReference.disabled=!ready()||tab.referenceLoading||!reference?.image;
    compareReference.title=tab?.referenceLoading?"正在加载原图…":
      reference?.image?reference.name+"（按住显示原图，松开恢复画稿）":"请先加载原图";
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

// Full exports fit the whole reference. Feedback uses an already aligned
// source rectangle, with exactly the same destination as the drawing.
async function studioSheetPng(drawing,reference,layout,signal,annotate){
  signal.throwIfAborted();
  const {width,height,top,left,right,font,crop,w=drawing.width,h=drawing.height}=layout;
  const canvas=createRenderCanvas(width,height);
  try{
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#fff";
    ctx.fillRect(0,0,width,height);
    ctx.fillStyle="#242824";
    ctx.font='600 '+font+'px "Microsoft YaHei","PingFang SC",sans-serif';
    ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.imageSmoothingQuality="high";
    function column(x,title){
      ctx.fillText(title,x+w/2,top/2);
      ctx.clearRect(x,top,w,h);
    }
    if(reference){
      column(left,"原图");
      if(crop){
        ctx.drawImage(reference,crop.x,crop.y,crop.width,crop.height,left,top,w,h);
      }else{
        const scale=Math.min(w/reference.naturalWidth,h/reference.naturalHeight);
        const rw=reference.naturalWidth*scale,rh=reference.naturalHeight*scale;
        ctx.drawImage(reference,left+(w-rw)/2,top+(h-rh)/2,rw,rh);
      }
    }
    column(right,crop?"画稿":"临摹图");
    ctx.drawImage(drawing,right,top,w,h);
    annotate?.(ctx);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    signal.throwIfAborted();
    if(!blob)throw Error(crop?"无法生成反馈截图。":"无法生成对比图，请降低导出倍率后重试。");
    return blob;
  }finally{
    canvas.width=canvas.height=1;
  }
}
