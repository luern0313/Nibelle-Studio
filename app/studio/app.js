"use strict";
// The same files also run on Pages and file: without contacting the Toy CDN.
(() => {
  if(!["https://www.bebox.net","https://www.bilibilitoy.com"].includes(location.origin))return;

  const warn=error=>console.warn("Toy 安全区不可用",error);
  async function watch(sdk){
    const controller=new AbortController(),{signal}=controller;
    window.addEventListener("pagehide",()=>controller.abort(),{once:true});
    function apply({safeArea}){
      if(signal.aborted)return;
      const style=document.documentElement.style;
      for(const side of ["top","right","bottom","left"]){
        style.setProperty("--toy-"+side,safeArea[side]+"px");
      }
      UI.hideCard();
    }
    const canListen=await sdk.isSupport("onContainerChange");
    if(signal.aborted)return;
    if(canListen){
      // The subscription delivers an initial state as well as subsequent changes.
      const stop=sdk.onContainerChange(apply);
      signal.addEventListener("abort",()=>stop());
      return;
    }
    if(!await sdk.isSupport("getContainerState")||signal.aborted)return;
    let latest=0;
    async function read(){
      const id=++latest;
      try{
        const state=await sdk.getContainerState();
        if(id===latest)apply(state);
      }catch(error){warn(error);}
    }
    window.addEventListener("resize",read,{signal});
    screen.orientation?.addEventListener("change",read,{signal});
    read();
  }
  function start(){
    const sdk=window.toy;
    if(!sdk)return;
    watch(sdk).catch(warn);
    window.addEventListener("pageshow",event=>{
      if(event.persisted)watch(sdk).catch(warn);
    });
  }
  if(window.toy)return start();
  const script=document.createElement("script");
  script.onload=start;
  script.onerror=warn;
  script.src="https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js";
  document.head.append(script);
})();

(() => {
  const $=id=>document.getElementById(id);
  const icons={
    play:"M6 4L20 12 6 20Z",pause:"M8 5v14M16 5v14",
    camera:"M8 4H5Q3 4 3 6V9 M16 4H19Q21 4 21 6V9 M21 15V18Q21 20 19 20H16 M8 20H5Q3 20 3 18V15 M16 12A4 4 0 1 1 8 12A4 4 0 1 1 16 12Z",
    fullscreen:"M9 4H4v5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
    shrink:"M4 9h5V4 M15 4v5h5 M20 15h-5v5 M9 20v-5H4",
    info:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 11v5 M12 7.5v.2",
    warning:"M10.4 4a1.85 1.85 0 0 1 3.2 0l8.2 14.2a1.85 1.85 0 0 1-1.6 2.8H3.8a1.85 1.85 0 0 1-1.6-2.8Z M12 9v4 M12 16.7v.1",
    external:"M6 18 18 6 M6 6h12v12",chevron:"M6 9l6 6 6-6",arrow:"M4 12h16m-7-7 7 7-7 7",
    restore:"M4 10a8 8 0 1 1 2 8 M4 4v6h6",folder:"M3 7V5h6l3 3h8v3 M2 10h20l-3 10H4Z",download:"M12 3v12m-4-4 4 4 4-4 M4 16v4h16v-4",
    file:"M6 2h8l5 5v15H6Z M14 2v6h5",sidebar:"M3 4h18v16H3Z M15 4v16",close:"M6 6l12 12M18 6 6 18",
    minus:"M5 12h14",plus:"M5 12h14M12 5v14",fit:"M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
    checker:"M3 3h18v18H3Z M3 9h18M3 15h18M9 3v18M15 3v18",
    refresh:"M20 5v5h-5 M19.3 9a8 8 0 1 0 .4 5",
    hand:"M9 11.5V5.8a1.4 1.4 0 0 1 2.8 0v5.2 M11.8 10.5V4.6a1.4 1.4 0 0 1 2.8 0v5.9 M14.6 10.6V6a1.4 1.4 0 0 1 2.8 0v6.2 M17.4 9.4a1.4 1.4 0 0 1 2.8 0v4.8c0 4-2.9 6.8-6.6 6.8h-1.4c-2 0-3.4-.7-4.6-2.1L4.4 14.6a1.5 1.5 0 0 1 2.3-1.9L9 15",
    pointer:"M6.5 3.5v14.2l3.9-3.6 2.6 5.8 2.5-1.1-2.6-5.7 5.3-.2Z"
  };
  function glyph(name){
    return '<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
  }
  const welcome=$("welcome"),welcomeError=$("welcomeError");
  StudioExamples.mount({
    open:file=>openFiles([{file,example:true}]),
    report:text=>{welcomeError.textContent=text;}
  });
  for(const i of document.querySelectorAll("[data-icon]"))i.outerHTML=glyph(i.dataset.icon);
  const about=createAboutDialog($);
  const stage=$("stage"),nav=$("nav"),mini=$("mini"),tabList=$("documents");
  const toast=$("toast"),minus=$("minus"),plus=$("plus");
  let backendRevision=0,recovering=false,mayRecoverDevice=true;
  const aside=$("aside"),splitter=$("sidebarResize");
  const referenceView=$("referenceView"),compareReference=$("compareReference");
  const compact=matchMedia("(max-width:760px)"),tabs=[];
  let activeTab=null,preview=null,openQueue=Promise.resolve(),tabId=0,exportSession=null;
  let referenceTarget=null,reloadTarget=null,heldReference=null,maskView=null;
  let storageWarning=false,lastOpenedAt=0;
  const drawingExtensions=[".nibl",".svg"];
  const drawingTypes=[{description:"Nibelle / SVG 画稿",accept:{"image/svg+xml":drawingExtensions}}];
  $("file").accept=$("reloadFile").accept=drawingExtensions.join(",");
  let frameId=0,toastTimer,navScale=1,navLeft=0,navTop=0,navDirty=true;
  let pendingComposition=null,sidebarDrag=null,navDrag=null,activationJob=null,wheelPause=0,failedView=null;
  const canvasTools=new CanvasTools(stage,$("canvasTools"),new CanvasOverlay($("selectionOverlay")),{
    select:selectFromCanvas,pan:panBy,zoom:setZoom,zoomRange,
    interaction:syncInteraction,available:()=>StudioGpu.enabled&&!maskView,report:message
  });
  const layers=new LayerPanel(edit=>{
    canvasTools.layersChanged();
    preview.invalidate(edit.damage);
    activeTab.probeJob?.abort();
    if(maskView){maskView.request?.abort();maskView.wanted=null;}
    pendingComposition={damage:Nibelle.mergeDamage(pendingComposition?.damage,edit.damage)};$("view").dataset.quality="preview";queue();
    brushes.sync();
  },showMask,()=>canvasTools.render());
  const brushes=new BrushPanel($("brushPanel"),{
    commit:edit=>layers.commit(edit),
    reveal:item=>{showPanel("layers");layers.reveal(item);}
  });
  const dpr=()=>window.devicePixelRatio||1;
  const playback=new PlaybackView($("playback"),()=>{
    preview?.setCovered(document.hidden);
    canvasTools.prepareDashes();
    syncInteraction();
    queue();
  },error=>{
    if(StudioGpu.lost)recoverRenderer(error);
    else message("绘制演示未能播放，"+StudioGpu.message(error));
  });
  $("playDrawing").onclick=()=>{
    if(!activeTab||!StudioGpu.enabled)return;
    cancelInputs();
    canvasTools.cancelPreparation();
    preview.setCovered(true);
    playback.open(activeTab.scene);
    syncInteraction();
  };
  const sizeString=n=>n>=1048576?(n/1048576).toFixed(2)+" MB":(n/1024).toFixed(1)+" KB";
  // Keep native scrolling inside a message without starting a canvas gesture.
  for(const type of ["wheel","pointerdown","pointermove","dblclick"]){
    toast.addEventListener(type,e=>e.stopPropagation(),{passive:true});
  }
  toast.onpointerenter=()=>canvasTools.forgetPointer();
  function scheduleToastHide(){
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>toast.hidden=true,5500);
  }
  toast.onscroll=scheduleToastHide;
  function message(text){
    if(!activeTab&&StudioGpu.enabled){
      welcomeError.textContent=text;
      return;
    }
    toast.textContent=text;toast.hidden=false;toast.scrollTop=0;
    scheduleToastHide();
  }
  function storageError(error){
    if(storageWarning)return;
    storageWarning=true;
    message("工作区保存或恢复失败，"+error.message);
  }
  function saveWorkspace(changes){
    StudioWorkspace.save(changes).catch(storageError);
  }
  function tabRecord(tab){
    const {id,openedAt,name,bytes,source,handle,example,reference}=tab;
    return {id,openedAt,name,bytes,source,handle,example,reference:reference&&{name:reference.name,blob:reference.blob}};
  }
  function placeReference(){
    const {scene,camera:{zoom,panX,panY}}=activeTab;
    referenceView.style.width=scene.width*zoom+"px";
    referenceView.style.height=scene.height*zoom+"px";
    referenceView.style.transform="translate("+panX+"px,"+panY+"px)";
  }
  function showReference(input){
    if(compareReference.disabled||heldReference!==null||maskView)return false;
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
    canvasTools.clearHover();
    if(maskView){
      clearTimeout(maskView.timer);maskView.request?.abort();
      StudioGpu.releaseSurface(maskView.canvas);maskView.canvas.remove();maskView=null;
    }
    queue();
    if(!item||!activeTab)return;
    hideReference();
    const canvas=document.createElement("canvas");
    canvas.id="maskView";canvas.hidden=true;canvas.setAttribute("aria-label","遮罩预览");
    stage.insertBefore(canvas,referenceView);
    maskView={item,kind,canvas,camera:null,wanted:null,request:null,timer:0};
  }
  function drawMask(camera){
    if(!maskView)return;
    const held=maskView,{item,kind,canvas}=held,old=held.camera,k=dpr();
    if(old){
      const scale=camera.s/old.s;
      canvas.style.transformOrigin="0 0";
      canvas.style.width=old.w/k+"px";canvas.style.height=old.h/k+"px";
      canvas.style.transform="matrix("+[scale,0,0,scale,(camera.x-old.x*scale)/k,(camera.y-old.y*scale)/k].join(",")+")";
    }
    if(CameraPreview.sameCamera(held.wanted,camera))return;
    held.wanted=camera;clearTimeout(held.timer);held.request?.abort();
    const scene=activeTab.scene,request=held.request=new AbortController();
    const paint=async()=>{
      const view=new DOMMatrix([camera.s,0,0,camera.s,camera.x,camera.y]);
      const state=JSON.parse(LayerStack.forScene(scene).renderState());
      state.coverage={owner:item.address,kind};
      try{
        const image=await StudioGpu.renderBitmap(scene,camera.w,camera.h,view,JSON.stringify(state),{priority:"view",signal:request.signal});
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
    const reference=activeTab?.reference?.image?activeTab.reference:null;
    hideReference();
    referenceView.replaceChildren(...(reference?[reference.image]:[]));
    compareReference.disabled=!reference;
    compareReference.title=reference?reference.name+"（按住显示原图，松开恢复画稿）":"请先打开原图";
  }
  async function attachReference(tab,reference,remember){
    if(!tab||!reference||!tabs.includes(tab))return;
    const ticket=++tab.referenceRevision;
    let url,image;
    try{
      const {name}=reference;
      // A disk-backed File can become unreadable after it changes on disk.
      const blob=remember?new Blob([await reference.blob.arrayBuffer()],{type:reference.blob.type}):reference.blob;
      if(!tabs.includes(tab)||ticket!==tab.referenceRevision)return;
      url=URL.createObjectURL(blob);image=new Image();image.alt="原图";image.src=url;
      await image.decode();
      if(!tabs.includes(tab)||ticket!==tab.referenceRevision)return;
      const previous=tab.reference;
      tab.reference={name,blob,image,url};
      if(activeTab===tab)showTabReference();
      if(previous?.url)URL.revokeObjectURL(previous.url);
      if(remember)saveWorkspace({tabs:[tabRecord(tab)]});
    }catch(e){
      if(activeTab===tab&&ticket===tab.referenceRevision)message("打开原图失败，"+e.message);
    }finally{
      if(url&&tab.reference?.image!==image)URL.revokeObjectURL(url);
    }
  }
  function fitScale(scene,w,h){
    const pad=Math.min(47,w*.05,h*.08);
    return Math.max(.001,Math.min((w-pad*2)/scene.width,(h-pad*2)/scene.height));
  }
  function zoomRange(w=stage.clientWidth,h=stage.clientHeight,k=dpr()){
    // Keep both fit and the scale at the start of this input reachable after a resize.
    const fit=fitScale(activeTab.scene,w,h),from=activeTab.camera.zoom;
    return {min:Math.min(.01/k,fit,from),max:Math.max(32/k,fit,from)};
  }
  function updateZoomButtons(w=stage.clientWidth,h=stage.clientHeight,k=dpr()){
    if(!activeTab||!StudioGpu.enabled){
      minus.disabled=plus.disabled=true;
      return;
    }
    const {min,max}=zoomRange(w,h,k),zoom=activeTab.camera.zoom;
    const atMin=CameraPreview.sameScale(zoom,min),atMax=CameraPreview.sameScale(zoom,max);
    if(minus.disabled!==atMin)minus.disabled=atMin;
    if(plus.disabled!==atMax)plus.disabled=atMax;
  }
  function fit(){
    if(!activeTab)return;
    finishNavigator();
    canvasTools.resetPinch();
    canvasTools.clearHover();
    const {scene,camera}=activeTab;
    const w=stage.clientWidth,h=stage.clientHeight;
    camera.zoom=fitScale(scene,w,h);
    camera.panX=(w-scene.width*camera.zoom)/2;camera.panY=(h-scene.height*camera.zoom)/2;
    camera.fitMode=true;queue();
  }
  function originalSize(){
    if(!activeTab||!StudioGpu.enabled)return;
    activeTab.camera.fitMode=false;
    setZoom(1/dpr());
  }
  function zoomIn(){setZoom(activeTab.camera.zoom*Math.SQRT2);}
  function zoomOut(){setZoom(activeTab.camera.zoom/Math.SQRT2);}
  function setZoom(scale,x,y,range){
    if(!activeTab||!StudioGpu.enabled)return;
    if(!range)canvasTools.resetPinch();
    const camera=activeTab.camera;
    const {min,max}=range??zoomRange();
    const next=Math.max(min,Math.min(max,scale));
    if(CameraPreview.sameScale(next,camera.zoom))return;
    finishNavigator();
    canvasTools.clearHover();
    // Captured pinches already suspend refinement until the last pointer lifts.
    if(!range){
      clearTimeout(wheelPause);
      wheelPause=setTimeout(()=>{wheelPause=0;syncInteraction();},150);
      syncInteraction();
      preview.interrupt();
    }
    const ratio=next/camera.zoom;
    x??=stage.clientWidth/2;y??=stage.clientHeight/2;
    camera.panX=x-(x-camera.panX)*ratio;camera.panY=y-(y-camera.panY)*ratio;
    camera.zoom=next;camera.fitMode=false;queue();
  }
  function panBy(dx,dy){
    if(!dx&&!dy)return;
    const camera=activeTab.camera;
    camera.panX+=dx;camera.panY+=dy;
    camera.fitMode=false;queue();
  }
  function queue(){if(!frameId)frameId=requestAnimationFrame(draw)}
  // Keep offscreen checker tiles out of the layer while preserving their 16 CSS px phase.
  function paperExtent(offset,length,viewport){
    const gutter=64;
    const skip=Math.max(0,Math.floor((-gutter-offset)/16)*16);
    const start=offset+Math.min(skip,length);
    return [start,Math.max(0,Math.min(offset+length-start,viewport+2*gutter+16))];
  }
  function draw(){
    frameId=0;if(!activeTab||!StudioGpu.enabled||playback.active)return;
    const {scene,camera:{zoom,panX,panY}}=activeTab;
    const w=stage.clientWidth,h=stage.clientHeight,k=dpr(),camera=physicalCamera(w,h,k);
    const [left,paperWidth]=paperExtent(panX,scene.width*zoom,w);
    const [top,paperHeight]=paperExtent(panY,scene.height*zoom,h);
    const p=$("paper").style;
    p.width=paperWidth+"px";p.height=paperHeight+"px";
    p.transform="translate("+left+"px,"+top+"px)";
    if(!referenceView.hidden)placeReference();
    canvasTools.render();
    try{
      if(pendingComposition!==null){
        const {damage}=pendingComposition;
        pendingComposition=null;
        updateProbe(activeTab,damage);
      }
      preview.setCovered(Boolean(maskView)||heldReference!==null||document.hidden);
      const result=preview.draw($("view"),camera,w/camera.w,h/camera.h);
      drawMask(camera);
      const view=$("view");
      const quality=result.exact?"exact":"preview";
      if(view.dataset.quality!==quality)view.dataset.quality=quality;
      const failed=failedView&&failedView.scene===scene&&failedView.state===preview.state&&CameraPreview.sameCamera(camera,failedView.camera);
      const status=result.exact?"已渲染（"+Math.round(result.ms)+" ms）":failed?"渲染失败":"浏览中";
      if($("status").textContent!==status)$("status").textContent=status;
    }catch(e){renderError(e);}
    const percent=zoom*k*100;
    const label=(percent<1?Number(percent.toFixed(2)):Math.round(percent))+"%";
    if($("zoom").textContent!==label)$("zoom").textContent=label;
    updateZoomButtons(w,h,k);
    focusbox(w,h);
  }
  function renderError(error){
    if(error?.name==="AbortError")return;
    if(StudioGpu.lost){recoverRenderer(error);return;}
    if(activeTab&&preview)failedView={scene:activeTab.scene,state:preview.state,camera:physicalCamera()};
    $("status").textContent="渲染失败";message(StudioGpu.message(error));
  }
  function focusbox(w=stage.clientWidth,h=stage.clientHeight){
    if(!activeTab||$("aside").hidden)return;
    const {scene,camera:{zoom,panX,panY}}=activeTab;
    const cap=(x,b)=>Math.max(0,Math.min(b,x));
    const left=cap(-panX/zoom,scene.width),right=cap((w-panX)/zoom,scene.width);
    const top=cap(-panY/zoom,scene.height),bottom=cap((h-panY)/zoom,scene.height);
    const box=$("focusbox");
    // A zero-sized box still has a border. Only a real intersection can be grabbed.
    if(left>=right||top>=bottom){box.hidden=true;return;}
    if(box.hidden)box.hidden=false;
    const f=box.style;
    f.transform="translate("+ (navLeft+left*navScale)+"px,"+(navTop+top*navScale)+"px)";
    f.width=(right-left)*navScale+"px";f.height=(bottom-top)*navScale+"px";
  }
  function thumbnail(){
    if(!activeTab||$("aside").hidden)return;
    if(!StudioGpu.enabled)return;
    const {scene}=activeTab;
    const nw=nav.clientWidth,nh=nav.clientHeight;
    navScale=Math.min(nw/scene.width,nh/scene.height);
    if(!navScale){finishNavigator();return;}
    const w=scene.width*navScale,h=scene.height*navScale,k=dpr();
    navLeft=(nw-w)/2;navTop=(nh-h)/2;
    mini.style.cssText="width:"+w+"px;height:"+h+"px;left:"+navLeft+"px;top:"+navTop+"px";
    focusbox();
    const pw=Math.max(1,Math.round(w*k)),ph=Math.max(1,Math.round(h*k));
    if(!navDirty&&(sidebarDrag||(mini.width===pw&&mini.height===ph)))return;
    const probe=activeTab.probe;
    if(!probe)return;
    if(!navDirty&&(pw>probe.width+1||ph>probe.height+1)){
      if(!activeTab.probeJob&&!pendingComposition&&!preview.invalidated)updateProbe(activeTab);
      return;
    }
    if(mini.width!==pw)mini.width=pw;
    if(mini.height!==ph)mini.height=ph;
    const ctx=mini.getContext("2d");ctx.clearRect(0,0,pw,ph);ctx.drawImage(probe,0,0,pw,ph);
    navDirty=false;
  }
  function shaderRow(doc,instance){
    const name=PanelModel.shaderName(instance),id=instance.resource;
    const row=UI.el("li",{tabIndex:0,dataset:{resource:id}},
      UI.el("span",null,name),name!==id?UI.el("span.shader-id",null,id):null);
    UI.hover(row,()=>describeBinding(doc,PanelModel.describeInstance(doc,instance)));
    return row;
  }
  function renderShaders(doc){
    const {count,groups}=PanelModel.shaderList(doc?.scene.instances??{});
    $("shaderCount").textContent=count.toLocaleString("en-US");
    $("shaderList").replaceChildren(...groups.map(({kind,title,items})=>
      UI.el("section",{dataset:{kind}},
        UI.el("h4",null,UI.el("span.lp-kind",null,UI.icon(kind)),title,
          UI.el("span",null,items.length.toLocaleString("en-US"))),
        UI.el("ul",null,items.map(instance=>shaderRow(doc,instance))))));
  }
  function stats(scene,bytes){
    $("dims").textContent=scene.width+" × "+scene.height+" px";$("bytes").textContent=sizeString(bytes);
    for(const id of ["paths","groups","gradients","pens"])$(id).textContent=scene.stats[id==="pens"?"brushes":id].toLocaleString("en-US");
    $("fills").textContent=scene.stats.shapeBrushes.toLocaleString("en-US");
    renderShaders(layers.doc);
    brushes.open(scene,layers.doc);
  }
  async function makeProbe(candidate,signal){
    const probe=document.createElement("canvas");
    const minimum=Math.min(200/candidate.width,140/candidate.height);
    const scale=Math.max(minimum,Math.min(nav.clientWidth*dpr()/candidate.width,nav.clientHeight*dpr()/candidate.height));
    probe.width=Math.max(1,Math.ceil(candidate.width*scale));
    probe.height=Math.max(1,Math.ceil(candidate.height*scale));
    const matrix=new DOMMatrix().scale(Math.min(probe.width/candidate.width,probe.height/candidate.height));
    try{
      const painted=await StudioGpu.paint(candidate,probe,matrix,LayerStack.forScene(candidate).renderState(),null,{priority:"view",signal});
      if(!painted)throw new DOMException("概览任务已取消","AbortError");
    }
    catch(error){StudioGpu.releaseSurface(probe);throw error;}
    return probe;
  }
  async function updateProbe(tab,damage){
    tab.probeJob?.abort();
    const job=tab.probeJob=new AbortController(),scene=tab.scene,state=LayerStack.forScene(scene).renderState();
    try{
      const image=await makeProbe(scene,job.signal);
      if(job.signal.aborted||tab.scene!==scene){releaseProbe(image);return;}
      const old=tab.probe;
      tab.probe=image;tab.probeState=state;
      if(tab===activeTab){
        const w=stage.clientWidth,h=stage.clientHeight,camera=physicalCamera(w,h);
        if(damage===undefined)preview.setProbe(image);else preview.compose(image,camera,damage,w/camera.w,h/camera.h);
        navDirty=true;thumbnail();queue();
      }
      if(old)releaseProbe(old);
    }catch(error){if(!job.signal.aborted&&tab===activeTab)renderError(error);}
    finally{if(tab.probeJob===job)tab.probeJob=null;}
  }
  function physicalCamera(width=stage.clientWidth,height=stage.clientHeight,k=dpr()){
    const {zoom,panX,panY}=activeTab.camera;
    return {w:Math.max(1,Math.round(width*k)),h:Math.max(1,Math.round(height*k)),s:zoom*k,x:panX*k,y:panY*k};
  }
  function refreshTabs(){
    for(const tab of tabs){
      const selected=tab===activeTab;
      tab.element.classList.toggle("active",selected);
      tab.button.setAttribute("aria-selected",String(selected));
      tab.button.tabIndex=selected?0:-1;
      if(selected)tab.label.id="filename";
      else tab.label.removeAttribute("id");
    }
    activeTab?.element.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function updateReloadButton(){
    const button=$("reloadDrawing");
    button.disabled=!activeTab||activeTab.reloading;
    button.title=activeTab?.example?"重新加载示例画稿":
      activeTab&&!activeTab.handle?"重新选择当前画稿文件":"重新加载当前画稿";
  }
  function updateWorkspace(){
    const ready=Boolean(activeTab)&&StudioGpu.enabled;
    $("emptyState").hidden=Boolean(activeTab);
    nav.inert=$("layerPanel").inert=!activeTab;
    if(!activeTab){
      $("emptyState").scrollTop=0;
      toast.hidden=true;
    }else if(ready)welcomeError.textContent="";
    $("paper").hidden=!ready;
    for(const id of ["openReference","export","playDrawing","zoom","fit","grid","panTool","selectTool"])$(id).disabled=!ready;
    updateZoomButtons();
    $("status").textContent=ready?"正在渲染…":"请打开文件";
    if(!ready)$("zoom").textContent="—";
    updateReloadButton();
    thumbnail();
  }
  async function activateTab(tab){
    activationJob?.controller.abort();activationJob=null;
    if(tab===activeTab)return true;
    if(tab&&!tab.probe){
      const job=activationJob={tab,controller:new AbortController()},scene=tab.scene;
      const state=LayerStack.forScene(scene).renderState();
      try{
        const image=await makeProbe(scene,job.controller.signal);
        if(!tabs.includes(tab)||tab.scene!==scene||job!==activationJob){releaseProbe(image);return false;}
        tab.probe=image;tab.probeState=state;
      }finally{if(activationJob===job)activationJob=null;}
    }
    if(activeTab)activeTab.panelState=layers.save();
    mountTab(tab,tab?.probe);
    return true;
  }
  function mountTab(tab,probe){
    playback.close();
    if(exportSession&&exportSession.scene!==tab?.scene&&exportDialog.open)exportDialog.close();
    finishNavigator();
    finishSidebarResize();
    showMask(null);
    preview?.dispose();
    preview=null;pendingComposition=null;navDirty=true;failedView=null;
    activeTab=tab;
    canvasTools.open(tab);
    showTabReference();
    if(tab){
      const oldView=$("view");const fresh=oldView.cloneNode(false);fresh.style.transform="";fresh.dataset.quality="preview";oldView.replaceWith(fresh);
      layers.open(tab.scene,tab.panelState);
      preview=new GpuCameraPreview(tab.scene,queue,probe,renderError);
      if(tab.probeState!==LayerStack.forScene(tab.scene).renderState()){
        preview.invalidate(null);pendingComposition={damage:null};
      }
      stats(tab.scene,tab.bytes);
      syncInteraction();
      stage.setAttribute("role","tabpanel");
      stage.tabIndex=0;
      stage.setAttribute("aria-label","作品画布，拖动平移，滚轮缩放");
      stage.setAttribute("aria-labelledby",tab.button.id);
    }else{
      for(const field of $("documentPanel").querySelectorAll("dd"))field.textContent="—";
      renderShaders(null);
      brushes.close();
      layers.close();mini.width=mini.height=1;
      stage.removeAttribute("role");
      stage.removeAttribute("tabindex");
      stage.removeAttribute("aria-label");
      stage.removeAttribute("aria-labelledby");
    }
    updateWorkspace();
    refreshTabs();
    if(tab){
      if(tab.camera.fitMode)fit();else queue();
    }
  }
  async function selectTab(tab){
    try{return await activateTab(tab)}
    catch(e){if(e.name!=="AbortError")message("打开失败，"+e.message);return false}
  }
  function tabControlVisible(button){
    const strip=tabList.getBoundingClientRect();
    const box=button.getBoundingClientRect();
    // Scrolling to an edge can leave a fractional pixel outside the strip.
    return box.left>=strip.left-1&&box.right<=strip.right+1;
  }
  function revealIfClipped(tab,control){
    if(tabControlVisible(control))return false;
    tab.element.scrollIntoView({block:"nearest",inline:"nearest"});
    return true;
  }
  function restoreTabFocus(focused,removed,index){
    // A surviving tab can slide offscreen. Never redirect Delete to another drawing.
    if(focused.isConnected&&tabControlVisible(focused))return;
    if(!focused.isConnected){
      const control=focused===removed.close?"close":"button";
      for(const tab of [tabs[index],tabs[index-1]]){
        if(tab&&tabControlVisible(tab[control]))return tab[control].focus({preventScroll:true});
      }
    }
    (activeTab?stage:$("welcomeOpen")).focus({preventScroll:true});
  }
  async function closeTab(tab,{preserveTabStrip=false}={}){
    let index=tabs.indexOf(tab);
    if(index<0)return;
    if(tab===activeTab&&!await selectTab(tabs[index+1]??tabs[index-1]??null))return;
    index=tabs.indexOf(tab);if(index<0||tab===activeTab)return;
    const focused=document.activeElement;
    const restore=preserveTabStrip&&tabList.contains(focused)&&focused!==tabList;
    tabs.splice(index,1);releaseTabRendering(tab);
    tab.element.remove();
    if(tab.reference?.url)URL.revokeObjectURL(tab.reference.url);
    saveWorkspace({removeId:tab.id,activeId:activeTab?.id??null});
    if(!preserveTabStrip){
      refreshTabs();
      (activeTab?.button??$("welcomeOpen")).focus({preventScroll:true});
    }else if(restore)restoreTabFocus(focused,tab,index);
  }
  function releaseTabRendering(tab){
    if(activationJob?.tab===tab){activationJob.controller.abort();activationJob=null;}
    tab.probeJob?.abort();
    if(tab.probe)releaseProbe(tab.probe);
    tab.probe=null;tab.probeJob=null;
    layers.releaseScene(tab.scene);brushes.releaseScene(tab.scene);
    StudioGpu.release(tab.scene);
  }
  function addTab(scene,record,probe=null){
    const {name,bytes,source,handle,example}=record,id=record.id??crypto.randomUUID();
    const openedAt=record.openedAt??Math.max(Date.now(),lastOpenedAt+1);
    lastOpenedAt=Math.max(lastOpenedAt,openedAt);
    const tab={id,openedAt,scene,name,bytes,source,handle,example,camera:{zoom:1,panX:0,panY:0,fitMode:true},
      panelState:{},reference:null,referenceRevision:0,reloading:false,probe,probeState:probe&&LayerStack.forScene(scene).renderState(),probeJob:null};
    const element=document.createElement("div"),button=document.createElement("button"),close=document.createElement("button");
    element.className="document-tab";element.setAttribute("role","presentation");
    button.type=close.type="button";
    button.id="document-tab-"+(++tabId);
    button.setAttribute("role","tab");button.setAttribute("aria-controls","stage");
    button.innerHTML=glyph("file")+"<span></span>";
    const label=button.lastElementChild;
    label.textContent=name;button.title=scene.title?scene.title:name;
    close.className="close-tab";close.textContent="×";
    close.title=close.ariaLabel="关闭 "+name;
    button.onclick=()=>switchTab(tab);
    close.onclick=e=>{
      if(e.detail===0&&revealIfClipped(tab,element))return;
      closeTab(tab);
    };
    close.onkeydown=e=>{
      if(e.repeat&&(e.key==="Enter"||e.key===" "))e.preventDefault();
    };
    element.onmousedown=e=>{if(e.button===1)e.preventDefault();};
    element.onauxclick=e=>{
      if(e.button!==1)return;
      e.preventDefault();
      closeTab(tab,{preserveTabStrip:tab!==activeTab});
    };
    Object.assign(tab,{element,button,close,label});
    element.append(button,close);tabList.append(element);
    tabs.push(tab);
    return tab;
  }
  async function switchTab(tab){
    if(!await selectTab(tab))return false;
    saveWorkspace({activeId:tab.id});
    return true;
  }
  tabList.addEventListener("wheel",e=>{
    const mode=e.deltaMode;
    if(e.deltaX||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    const {clientWidth,scrollWidth,scrollLeft}=tabList;
    if(scrollWidth<=clientWidth)return;
    const unit=mode===WheelEvent.DOM_DELTA_LINE?parseFloat(getComputedStyle(tabList).lineHeight):
      mode===WheelEvent.DOM_DELTA_PAGE?clientWidth:1;
    tabList.scrollLeft=scrollLeft+e.deltaY*unit;
    if(tabList.scrollLeft!==scrollLeft)e.preventDefault();
  },{passive:false});
  tabList.onkeydown=async e=>{
    const index=tabs.findIndex(tab=>tab.button===e.target);
    if(index<0)return;
    if(e.key==="Delete"){
      e.preventDefault();
      if(e.repeat)return;
      const tab=tabs[index];
      if(!revealIfClipped(tab,tab.button))closeTab(tab);
      return;
    }
    const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
    if(next===undefined)return;
    e.preventDefault();
    const tab=tabs[next];
    if(await switchTab(tab))tab.button.focus({preventScroll:true});
  };
  async function readDrawing(file,handle){
    const source=await file.arrayBuffer();
    const scene=await StudioGpu.open(source,file.name);
    try{return {scene,record:{name:file.name,bytes:file.size,source,handle},probe:await makeProbe(scene)};}
    catch(error){StudioGpu.release(scene);throw error;}
  }
  async function openEntry({file,handle,example}){
    const selected=await handle;
    const fileHandle=selected?.kind==="file"?selected:null;
    const source=file??(fileHandle&&await fileHandle.getFile());
    if(!source)throw Error("请选择画稿文件");
    const drawing=await readDrawing(source,fileHandle);
    drawing.record.example=example;
    return drawing;
  }
  function releaseProbe(probe){
    StudioGpu.releaseSurface(probe);
    probe.width=probe.height=1;
  }
  function welcomeControls(busy,example=false){
    if(busy&&StudioGpu.enabled)welcomeError.textContent="";
    $("welcomeOpen").querySelector("span").textContent=busy&&!example?"正在打开…":"打开文件";
    for(const button of document.querySelectorAll("#open,#welcome button"))button.disabled=busy||!StudioGpu.enabled;
  }
  function openFiles(entries){
    if(!entries.length)return;
    StudioExamples.cancelPending();
    const trigger=welcome.contains(document.activeElement)?document.activeElement:null;
    openQueue=openQueue.then(async()=>{
      if(!activeTab)welcomeControls(true,entries[0].example);
      const opened=[],failures=[];
      for(const entry of entries){
        try{opened.push(await openEntry(entry))}
        catch(e){
          const name=entry.file?.name||entry.handle?.name||"文件";
          failures.push(name+"（"+StudioGpu.message(e)+"）");
        }
      }
      const added=opened.map(({scene,record,probe})=>addTab(scene,record,probe));
      if(added.length){
        await activateTab(added.at(-1));
        saveWorkspace({tabs:added.map(tabRecord),activeId:activeTab.id});
      }else if(!activeTab)$("status").textContent=StudioGpu.enabled?"请打开文件":"GPU 不可用";
      if(failures.length)message("打开失败，"+failures.join(" / "));
      else if(!storageWarning)toast.hidden=true;
    }).catch(e=>message("打开失败，"+StudioGpu.message(e))).finally(()=>{
      welcomeControls(false);
      if(trigger&&document.activeElement===document.body)(activeTab?.button??trigger).focus();
    });
    return openQueue;
  }
  async function pickDrawings(){
    StudioExamples.cancelPending();
    if(typeof window.showOpenFilePicker!=="function"){$("file").click();return}
    try{
      const handles=await showOpenFilePicker({multiple:true,types:drawingTypes});
      openFiles(handles.map(handle=>({handle})));
    }catch(e){
      if(e.name==="SecurityError")$("file").click();
      else if(e.name!=="AbortError")message("打开失败，"+StudioGpu.message(e));
    }
  }
  async function replaceDrawing(tab,read){
    if(!tabs.includes(tab)||tab.reloading)return;
    tab.reloading=true;
    updateReloadButton();
    try{
      const {file,handle}=await read();
      if(!tabs.includes(tab))return;
      if(file.name!==tab.name)throw Error("请选择当前画稿 "+tab.name);
      const {scene,record,probe}=await readDrawing(file,handle);
      if(!tabs.includes(tab)){releaseProbe(probe);StudioGpu.release(scene);return}
      if(activeTab===tab){playback.close();preview.dispose();preview=null;}
      releaseTabRendering(tab);Object.assign(tab,record,{scene,probe,probeState:LayerStack.forScene(scene).renderState(),panelState:{}});
      tab.button.title=scene.title?scene.title:tab.name;
      if(activeTab===tab)mountTab(tab,probe);
      saveWorkspace({tabs:[tabRecord(tab)]});
      if(activeTab===tab)message("已重新加载 "+tab.name);
    }catch(e){
      if(e.name!=="AbortError"&&activeTab===tab)message("重新加载失败，"+StudioGpu.message(e));
    }finally{
      tab.reloading=false;
      updateReloadButton();
    }
  }
  function reloadCurrent(){
    const tab=activeTab;
    if(!tab||tab.reloading)return;
    if(tab.example){
      replaceDrawing(tab,()=>({file:new File([tab.source],tab.name),handle:null}));
      return;
    }
    if(!tab.handle&&typeof window.showOpenFilePicker!=="function"){
      reloadTarget=tab;$("reloadFile").click();return;
    }
    replaceDrawing(tab,async()=>{
      let handle=tab.handle;
      if(!handle)[handle]=await showOpenFilePicker({types:drawingTypes});
      try{
        if(await handle.requestPermission({mode:"read"})!=="granted"){
          throw new DOMException("文件读取权限未获授权。再次点击刷新可选择文件","NotAllowedError");
        }
        return {file:await handle.getFile(),handle};
      }catch(e){
        if(tabs.includes(tab)&&tab.handle===handle&&["NotFoundError","NotAllowedError","SecurityError"].includes(e.name)){
          tab.handle=null;saveWorkspace({tabs:[tabRecord(tab)]});
          throw Error("无法直接读取原文件。再次点击刷新可重新选择这份画稿");
        }
        throw e;
      }
    });
  }
  async function restoreWorkspace(){
    try{
      const {tabs:records,activeId}=await StudioWorkspace.load();
      const references=[];
      const failures=[];
      for(const record of records){
        try{
          const tab=addTab(await StudioGpu.open(record.source,record.name),record);
          if(record.reference){
            tab.reference=record.reference;
            references.push([tab,record.reference]);
          }
        }catch(e){failures.push(record.name+"（"+StudioGpu.message(e)+"）")}
      }
      const preferred=tabs.find(tab=>tab.id===activeId)??tabs.at(-1);
      if(preferred&&!await selectTab(preferred))refreshTabs();
      for(const [tab,reference] of references)attachReference(tab,reference,false);
      if(failures.length)message("未能恢复，"+failures.join(" / "));
    }catch(e){storageError(e)}
  }
  $("file").onchange=e=>{
    openFiles(Array.from(e.target.files,file=>({file})));
    e.target.value="";
  };
  const mac=/Mac/i.test(navigator.userAgentData?.platform||navigator.platform);
  for(const button of [$("open"),$("welcomeOpen")]){
    button.onclick=pickDrawings;
    button.title=mac?"打开文件（⌘+O）":"打开文件（Ctrl+O）";
    button.setAttribute("aria-keyshortcuts",mac?"Meta+O":"Control+O");
  }
  $("reloadDrawing").onclick=reloadCurrent;
  $("reloadFile").oncancel=()=>{reloadTarget=null};
  $("reloadFile").onchange=e=>{
    const tab=reloadTarget,file=e.target.files[0];
    reloadTarget=null;e.target.value="";
    if(tab&&file)replaceDrawing(tab,async()=>({file,handle:null}));
  };
  $("openReference").onclick=()=>{
    referenceTarget=activeTab;
    $("referenceFile").click();
  };
  $("referenceFile").oncancel=()=>{referenceTarget=null};
  $("referenceFile").onchange=e=>{
    const file=e.target.files[0];
    if(file)attachReference(referenceTarget??activeTab,{name:file.name,blob:file},true);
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
  let dragCount=0;
  for(const type of ["dragenter","dragover","dragleave","drop"])window.addEventListener(type,e=>{
    if(!e.dataTransfer.types.includes("Files"))return;e.preventDefault();
    if($("aboutDialog").open||playback.active)return;
    if(type==="dragenter"){dragCount++;$("drop").hidden=false}
    if(type==="dragleave"&&--dragCount<=0){dragCount=0;$("drop").hidden=true}
    if(type==="drop"){
      dragCount=0;$("drop").hidden=true;
      const entries=Array.from(e.dataTransfer.items).filter(item=>item.kind==="file").map(item=>({
        file:item.getAsFile(),handle:item.getAsFileSystemHandle?.().catch(()=>null)
      }));
      openFiles(entries.length?entries:Array.from(e.dataTransfer.files,file=>({file})));
    }
  });
  $("fit").onclick=fit;$("zoom").onclick=originalSize;
  plus.onclick=zoomIn;minus.onclick=zoomOut;
  $("grid").onclick=()=>{$("grid").setAttribute("aria-pressed",$("paper").classList.toggle("checked"))};
  function sidebarWidth(){
    return Math.round(aside.getBoundingClientRect().width);
  }
  function sidebarLimits(){
    const width=aside.parentElement.clientWidth;
    const max=Math.min(620,Math.round(compact.matches?width*.9:width-320));
    return {min:Math.min(230,max),max};
  }
  function updateSidebarHandle(width=sidebarWidth(),{min,max}=sidebarLimits()){
    if(aside.hidden)return;
    splitter.setAttribute("aria-valuemin",min);
    splitter.setAttribute("aria-valuemax",max);
    splitter.setAttribute("aria-valuenow",width);
    splitter.setAttribute("aria-valuetext",width+" 像素");
  }
  function setSidebarWidth(width){
    const limits=sidebarLimits();
    const next=Math.max(limits.min,Math.min(limits.max,Math.round(width)));
    aside.style.width=next+"px";
    updateSidebarHandle(next,limits);
  }
  function applySidebarDrag(){
    const drag=sidebarDrag;
    drag.frame=0;
    setSidebarWidth(drag.width+drag.x-drag.latestX);
  }
  function finishSidebarResize(event){
    if(!sidebarDrag||(event&&event.pointerId!==sidebarDrag.id))return;
    const {id,frame,latestX}=sidebarDrag;
    cancelAnimationFrame(frame);
    if(event?.type==="pointerup")sidebarDrag.latestX=event.clientX;
    if(frame||sidebarDrag.latestX!==latestX)applySidebarDrag();
    sidebarDrag=null;
    document.body.classList.remove("resizing-sidebar");
    if(splitter.hasPointerCapture(id))splitter.releasePointerCapture(id);
    syncInteraction();
    requestAnimationFrame(thumbnail);
  }
  splitter.onpointerdown=e=>{
    if(e.button!==0||sidebarDrag||navDrag)return;
    e.preventDefault();splitter.focus({preventScroll:true});
    sidebarDrag={id:e.pointerId,x:e.clientX,latestX:e.clientX,width:sidebarWidth(),frame:0};
    syncInteraction();
    splitter.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing-sidebar");
  };
  splitter.onpointermove=e=>{
    if(sidebarDrag?.id!==e.pointerId)return;
    sidebarDrag.latestX=e.clientX;
    if(!sidebarDrag.frame)sidebarDrag.frame=requestAnimationFrame(applySidebarDrag);
  };
  splitter.onpointerup=splitter.onpointercancel=splitter.onlostpointercapture=finishSidebarResize;
  splitter.ondblclick=e=>{
    if(e.button!==0)return;
    aside.style.removeProperty("width");
    updateSidebarHandle();
  };
  splitter.onkeydown=e=>{
    const {min,max}=sidebarLimits(),width=sidebarWidth();
    const next={ArrowLeft:width+16,ArrowRight:width-16,Home:min,End:max}[e.key];
    if(next===undefined)return;
    e.preventDefault();setSidebarWidth(next);
  };
  function sidebar(show){
    const wasHidden=aside.hidden;
    if(!show){finishNavigator();finishSidebarResize();}
    aside.hidden=!show;
    layers.syncThumbnails();brushes.refresh();
    $("info").setAttribute("aria-expanded",String(show));
    if(show){
      updateSidebarHandle();thumbnail();
      if(wasHidden&&canvasTools.selecting)layers.scrollToSelected();
    }
  }
  // The sidebar shows one page at a time; the choice is shared by every drawing.
  const sidePages={layers:["layerTab","layerPanel"],brushes:["brushTab","brushPanel"],info:["infoTab","documentPanel"]};
  function showPanel(name){
    for(const [page,[tab,panel]] of Object.entries(sidePages)){
      $(panel).hidden=page!==name;
      $(tab).setAttribute("aria-pressed",String(page===name));
    }
    layers.syncThumbnails();brushes.refresh();
  }
  function selectFromCanvas(item){
    if(!item){layers.select(null);return;}
    if($("layerPanel").hidden)showPanel("layers");
    layers.reveal(item,{focus:false});
  }
  for(const [page,[tab]] of Object.entries(sidePages))$(tab).onclick=()=>showPanel(page);
  $("info").onclick=()=>sidebar($("aside").hidden);$("hide").onclick=()=>sidebar(false);
  compact.addEventListener("change",()=>sidebar(!compact.matches));
  function syncInteraction(){
    const dragging=canvasTools.dragging||Boolean(sidebarDrag||navDrag?.moving);
    preview?.setDragging(dragging);
    const busy=dragging||Boolean(wheelPause)||recovering||playback.active;
    layers.thumbnails?.setPaused(busy);brushes.setPaused(busy);
  }
  function cancelInputs(){canvasTools.cancel();hideReference();layers.cancelInteraction();finishNavigator();finishSidebarResize();}
  window.addEventListener("blur",cancelInputs);
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)cancelInputs();
    if(document.hidden&&playback.active)playback.player.play(false);
    preview?.setCovered(Boolean(maskView)||heldReference!==null||document.hidden||playback.active);
    queue();
    layers.syncThumbnails();brushes.refresh();
  });
  stage.ondblclick=()=>{if(canvasTools.mode==="pan")fit();};
  // Project into the scaled drawing, including the part outside the current view.
  function navigatorPoint(e){
    const b=mini.getBoundingClientRect(),{scene,camera}=activeTab;
    const u=Math.max(0,Math.min(1,(e.clientX-b.left)/b.width));
    const v=Math.max(0,Math.min(1,(e.clientY-b.top)/b.height));
    return {x:u*scene.width*camera.zoom,y:v*scene.height*camera.zoom};
  }
  function locatePoint({x,y},grab){
    const {scene,camera}=activeTab;
    if(grab){
      // A clipped view can start beyond the edge. Keep that position reachable
      // for the whole drag, even when the drawn border exceeds the viewport.
      const shift=(start,delta,length)=>{
        const min=Math.min(0,start),max=Math.max(length,start);
        return Math.max(min,Math.min(max,start+delta));
      };
      x=shift(grab.centerX,x-grab.x,scene.width*camera.zoom);
      y=shift(grab.centerY,y-grab.y,scene.height*camera.zoom);
    }
    panBy(stage.clientWidth/2-x-camera.panX,stage.clientHeight/2-y-camera.panY);
  }
  mini.onpointerdown=e=>{
    if(!activeTab||!StudioGpu.enabled||!e.isPrimary||e.button!==0||sidebarDrag||navDrag)return;
    canvasTools.forgetPointer();
    const point=navigatorPoint(e),{camera}=activeTab,box=$("focusbox").getBoundingClientRect();
    const inside=e.clientX>=box.left&&e.clientX<box.right&&e.clientY>=box.top&&e.clientY<box.bottom;
    const grab=inside?{...point,centerX:stage.clientWidth/2-camera.panX,centerY:stage.clientHeight/2-camera.panY}:null;
    navDrag={id:e.pointerId,x:e.clientX,y:e.clientY,grab,moving:false};
    mini.setPointerCapture(e.pointerId);
    if(!inside)locatePoint(point);
  };
  function moveNavigator(e){
    const drag=navDrag;
    if(drag?.id!==e.pointerId)return;
    if(!drag.moving){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=(drag.grab?4:0)){
        if(e.type==="pointerup"&&drag.grab)locatePoint(navigatorPoint(e));
        return;
      }
      drag.moving=true;
      mini.classList.add("dragging");
      syncInteraction();
    }
    locatePoint(navigatorPoint(e),drag.grab);
  }
  function finishNavigator(e){
    if(!navDrag||(e&&navDrag.id!==e.pointerId))return;
    if(e?.type==="pointerup")moveNavigator(e);
    const {id,moving}=navDrag;
    navDrag=null;
    if(mini.hasPointerCapture(id))mini.releasePointerCapture(id);
    if(moving){
      mini.classList.remove("dragging");
      syncInteraction();
    }
  }
  mini.onpointermove=moveNavigator;
  mini.onpointerup=mini.onpointercancel=mini.onlostpointercapture=finishNavigator;
  window.addEventListener("keydown",e=>{
    if(e.isComposing||playback.active||$("aboutDialog").open||$("exportDialog").open||["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName))return;
    if(e.key==="Alt")canvasTools.altChanged(true);
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="o"){e.preventDefault();pickDrawings();return}
    if(!activeTab||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key.toLowerCase()==="h")canvasTools.setMode("pan");
    if(e.key.toLowerCase()==="v")canvasTools.setMode("select");
    if(e.key==="Escape"){
      if(e.repeat||layers.cancelGesture()||UI.hideCard())return;
      canvasTools.clearSelection();
    }
    if(e.key==="f"||e.key==="F")fit();
    if(e.key==="1")originalSize();
    if(e.key==="+"||e.key==="=")zoomIn();
    if(e.key==="-")zoomOut();
    if(e.target===stage&&e.key.startsWith("Arrow")){
      e.preventDefault();
      canvasTools.clearHover();
      panBy(({ArrowLeft:32,ArrowRight:-32}[e.key]||0),({ArrowUp:32,ArrowDown:-32}[e.key]||0));
    }
  });
  window.addEventListener("keyup",e=>{if(e.key==="Alt")canvasTools.altChanged(false);});
  function closeOnBackdrop(dialog,canClose=()=>true){
    // Dialog padding and drags across its children can also target the dialog.
    function onBackdrop(e){
      if(e.target!==dialog)return false;
      const {left,right,top,bottom}=dialog.getBoundingClientRect();
      return e.clientX<left||e.clientX>=right||e.clientY<top||e.clientY>=bottom;
    }
    let pointer=null;
    dialog.onpointerdown=e=>{
      pointer=e.isPrimary&&e.button===0&&onBackdrop(e)&&canClose()?e.pointerId:null;
    };
    const reset=()=>{pointer=null;};
    dialog.onpointercancel=reset;
    dialog.addEventListener("close",reset);
    dialog.onpointerup=e=>{
      if(e.pointerId!==pointer)return;
      pointer=null;
      if(e.button===0&&onBackdrop(e)&&canClose())dialog.close();
    };
  }
  const exportDialog=$("exportDialog"),saveButton=$("save"),ratio=$("ratio");
  closeOnBackdrop($("aboutDialog"));
  closeOnBackdrop(exportDialog,()=>!exportSession.busy);
  function updateOutput(){
    if(!exportSession)return;
    const {scene,busy}=exportSession;
    let valid=false;
    try{
      const [w,h]=Nibelle.outputSize(scene,Number(ratio.value));
      valid=Nibelle.fitsCanvas(w,h);
      $("outputDims").textContent=w+" × "+h+" px（"+(valid?"透明背景":"超出整图导出上限")+"）";
    }catch(error){$("outputDims").textContent=StudioGpu.message(error)}
    ratio.disabled=busy;saveButton.disabled=busy||!valid;
    saveButton.textContent=busy?"正在渲染…":"保存 PNG";
  }
  $("export").onclick=()=>{
    if(!activeTab)return;
    exportSession?.controller.abort();
    exportSession={scene:activeTab.scene,name:activeTab.name,busy:false,controller:new AbortController()};
    ratio.value="1";updateOutput();exportDialog.showModal();
  };
  exportDialog.onclose=()=>{
    if(!exportDialog.open){exportSession?.controller.abort();exportSession=null;}
  };
  ratio.onchange=updateOutput;
  saveButton.onclick=async()=>{
    if(!exportSession||saveButton.disabled)return;
    const session=exportSession,k=Number(ratio.value);
    const current=()=>exportSession===session&&exportDialog.open&&activeTab?.scene===session.scene;
    session.busy=true;updateOutput();
    try{
      // Present the busy state before GPU readback.
      await new Promise(resolve=>setTimeout(resolve,35));
      if(!current())return;
      const blob=await StudioGpu.png(session.scene,k,LayerStack.forScene(session.scene).renderState(),session.controller.signal);
      if(!current())return;
      const a=document.createElement("a"),url=URL.createObjectURL(blob);
      const stem=session.name.slice(0,session.name.lastIndexOf("."));
      a.href=url;a.download=stem+(k===1?"":"@"+k+"x")+".png";a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);exportDialog.close();message("PNG 已导出");
    }catch(error){if(current()){exportDialog.close();message(StudioGpu.message(error))}}
    finally{if(exportSession===session){session.busy=false;updateOutput()}}
  };
  function resize(){
    if(!sidebarDrag&&!aside.hidden)updateSidebarHandle();
    if(activeTab?.camera.fitMode)fit();
    else if(activeTab){canvasTools.resetPinch();queue();}
  }
  new ResizeObserver(resize).observe(stage);
  new ResizeObserver(thumbnail).observe(nav);
  window.addEventListener("resize",resize);
  function syncRendererControls(reason=""){
    welcomeError.textContent=reason?"GPU 不可用，"+reason:"";
    welcomeControls(false);
    $("export").disabled=!activeTab||!StudioGpu.enabled;
    updateZoomButtons();
    $("playDrawing").disabled=$("panTool").disabled=$("selectTool").disabled=$("export").disabled;
    if(reason){
      about.failed(reason);
      canvasTools.cancel();canvasTools.render();
      $("motion").hidden=true;
      $("status").textContent="GPU 不可用";
      if(activeTab)message("GPU 不可用，"+reason);
    }else about.ready(StudioGpu.adapterInfo);
  }
  async function refreshBackend(){
    if(!activeTab)return;
    const tab=activeTab;
    for(const entry of tabs){
      entry.probeJob?.abort();GpuCameraPreview.releaseScene(entry.scene);
      if(entry!==tab&&entry.probe){releaseProbe(entry.probe);entry.probe=null;}
    }
    const scene=tab.scene,state=LayerStack.forScene(scene).renderState();
    const current=()=>activeTab===tab&&tab.scene===scene;
    let image;
    try{image=await makeProbe(scene);}
    catch(error){
      if(!current()&&!StudioGpu.lost)return;
      throw error;
    }
    if(!current()){releaseProbe(image);return;}
    const old=tab.probe;
    tab.probe=image;tab.probeState=state;
    tab.panelState=layers.save();mountTab(tab,image);
    if(old)releaseProbe(old);
  }
  async function chooseRenderer(value,save){
    const ticket=++backendRevision;
    if(save)mayRecoverDevice=true;
    let reason="";
    try{await StudioGpu.choose(value,save);}
    catch(error){if(ticket!==backendRevision)return;StudioGpu.disable();reason=StudioGpu.message(error);}
    if(ticket!==backendRevision)return;
    syncRendererControls(reason);if(StudioGpu.enabled)await refreshBackend();

  }
  async function recoverRenderer(error){
    if(recovering)return;
    StudioExamples.cancelPending();
    canvasTools.cancel();
    finishNavigator();
    recovering=true;
    try{
      const lost=StudioGpu.lost;StudioGpu.disable();about.recovering();
      updateZoomButtons();
      playback.close();$("playDrawing").disabled=true;
      preview?.cancelRefinement();layers.thumbnails?.disconnect();brushes.setPaused(true);
      $("status").textContent="正在恢复渲染器…";$("export").disabled=true;
      if(lost&&mayRecoverDevice){mayRecoverDevice=false;await chooseRenderer(StudioGpu.preference,false);return;}
      syncRendererControls(StudioGpu.message(error));
    }catch(failure){StudioGpu.disable();syncRendererControls(StudioGpu.message(failure));}
    finally{recovering=false;if(StudioGpu.enabled)syncInteraction();}
  }

  window.addEventListener("nibelle-device-lost",()=>queueMicrotask(()=>{
    if(StudioGpu.enabled&&StudioGpu.lost)recoverRenderer(Error("GPU 设备已丢失"));
  }));

  sidebar(!compact.matches);
  updateWorkspace();
  openQueue=chooseRenderer("gpu",false).then(()=>StudioGpu.enabled&&restoreWorkspace()).finally(()=>{
    $("restoring").hidden=true;
    welcome.hidden=false;
  });
})();
