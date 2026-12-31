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
    help:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4.6 2.55Q12 12.5 12 14 M12 17v.2",
    warning:"M10.4 4a1.85 1.85 0 0 1 3.2 0l8.2 14.2a1.85 1.85 0 0 1-1.6 2.8H3.8a1.85 1.85 0 0 1-1.6-2.8Z M12 9v4 M12 16.7v.1",
    external:"M6 18 18 6 M6 6h12v12",chevron:"M6 9l6 6 6-6",arrow:"M4 12h16m-7-7 7 7-7 7",
    restore:"M4 10a8 8 0 1 1 2 8 M4 4v6h6",folder:"M3 7V5h6l3 3h8v3 M2 10h20l-3 10H4Z",download:"M12 3v12m-4-4 4 4 4-4 M4 16v4h16v-4",
    copy:"M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2Z M15 5q0-2-2-2H5q-2 0-2 2v8q0 2 2 2",
    file:"M6 2h8l5 5v15H6Z M14 2v6h5",sidebar:"M3 4h18v16H3Z M15 4v16",close:"M6 6l12 12M18 6 6 18",
    minus:"M5 12h14",plus:"M5 12h14M12 5v14",fit:"M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
    checker:"M3 3h18v18H3Z M3 9h18M3 15h18M9 3v18M15 3v18",
    refresh:"M20 5v5h-5 M19.3 9a8 8 0 1 0 .4 5",
    marquee:"M7 4H3v3 M11 4h2 M17 4h4v3 M21 11v2 M21 17v3h-4 M13 20h-2 M7 20H3v-3 M3 13v-2",
    hand:"M9 11.5V5.8a1.4 1.4 0 0 1 2.8 0v5.2 M11.8 10.5V4.6a1.4 1.4 0 0 1 2.8 0v5.9 M14.6 10.6V6a1.4 1.4 0 0 1 2.8 0v6.2 M17.4 9.4a1.4 1.4 0 0 1 2.8 0v4.8c0 4-2.9 6.8-6.6 6.8h-1.4c-2 0-3.4-.7-4.6-2.1L4.4 14.6a1.5 1.5 0 0 1 2.3-1.9L9 15",
    pointer:"M6.5 3.5v14.2l3.9-3.6 2.6 5.8 2.5-1.1-2.6-5.7 5.3-.2Z"
  };
  function glyph(name){
    return '<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
  }
  function createHelpCheckbox(host,{id,label,hintId,helpLabel,onChange}){
    const group=$("helpCheckbox").content.firstElementChild.cloneNode(true);
    const input=group.querySelector("input"),help=group.querySelector("button"),tip=group.querySelector(".help-tip");
    input.id=id;
    group.querySelector("label span").textContent=label;
    help.setAttribute("aria-label",helpLabel);
    tip.id=hintId;
    input.setAttribute("aria-describedby",hintId);
    help.setAttribute("aria-describedby",hintId);
    input.onchange=()=>onChange(input.checked);
    host.append(group);
    return {input,sync({checked,disabled,hint}){
      input.checked=checked;
      input.disabled=disabled;
      tip.textContent=hint;
    }};
  }
  const exportComparison=createHelpCheckbox($("exportComparisonSlot"),{
    id:"exportComparison",label:"导出与原图的对比图",hintId:"comparisonHint",helpLabel:"对比图导出说明",
    onChange:checked=>{exportSession.compare=checked;updateOutput();}
  });
  const feedbackComparison=createHelpCheckbox($("feedbackComparisonSlot"),{
    id:"feedbackComparison",label:"导出对比图",hintId:"feedbackComparisonHint",helpLabel:"对比反馈图说明",
    onChange:checked=>{
      documents.active.reference.includeInFeedback=checked;
      canvasTools.refresh();
    }
  });
  const welcome=$("welcome"),welcomeError=$("welcomeError");
  StudioExamples.mount({
    open:(file,version)=>openFiles([{file,example:version}]),
    report:text=>{welcomeError.textContent=text;}
  });
  for(const i of document.querySelectorAll("[data-icon]"))i.outerHTML=glyph(i.dataset.icon);
  const about=createAboutDialog($);
  const stage=$("stage"),tabList=$("documents");
  const toast=$("toast"),minus=$("minus"),plus=$("plus");
  let starting=true,recovering=false,mayRecoverDevice=true;
  const tabStrip=createTabStrip(tabList,stage,$("welcomeOpen"),glyph("file"),{activate:switchTab,close:closeTab});
  const documents=new StudioDocuments({
    mount:mountTab,unmount:unmountTab,
    releasePanels:scene=>sidebar.releaseScene(scene),probeSize:()=>overview.probeSize()
  });
  let preview=null,openQueue=Promise.resolve(),exportSession=null,clipboardJob=null;
  let reloadTarget=null;
  let storageWarning=false;
  const drawingExtensions=[".nibl",".svg"];
  const drawingTypes=[{description:"Nibelle / SVG 画稿",accept:{"image/svg+xml":drawingExtensions}}];
  $("file").accept=$("reloadFile").accept=drawingExtensions.join(",");
  let frameId=0,toastTimer,toastVersion=0;
  let pendingComposition=null,wheelPause=0,failedView=null;
  const comparison=createStudioComparison($,documents,{
    ready,queue,clearHover:()=>canvasTools.clearHover(),renderError,report:message,
    referenceChanged:()=>{
      if(exportDialog.open)updateComparisonOption();
      if(canvasTools.mode==="feedback")canvasTools.refresh();
    },
    rememberReference:tab=>saveWorkspace({tabs:[tabRecord(tab)]})
  });
  const toolOptions=createCanvasToolOptions($,copyLayerReference,{
    copy:copyFeedback,status:feedbackStatus,comparison:feedbackComparison,
    setAppend:append=>canvasTools.setFeedbackAppend(append)
  });
  const canvasTools=new CanvasTools(stage,$("canvasTools"),new CanvasOverlay($("selectionOverlay")),{
    options:toolOptions,
    select:item=>sidebar.selectFromCanvas(item),pan:panBy,zoom:setZoom,zoomRange,pinchBy,
    interaction:syncInteraction,ready,available:()=>ready()&&!comparison.masking,report:message
  });
  const overview=createStudioNavigator($,{
    current:()=>documents.active,ready,resizing:()=>sidebar.resizing,panBy,interaction:syncInteraction,
    forgetPointer:()=>canvasTools.forgetPointer(),
    requestProbe:tab=>{if(!tab.probeJob&&!pendingComposition&&!preview.invalidated)updateProbe(tab);}
  });
  const sidebar=createStudioSidebar($,{
    overview,changed:layersChanged,interaction:syncInteraction,copyLayerReference,
    showMask:(item,kind)=>{
      canvasTools.cancelFeedbackDrag();
      comparison.showMask(item,kind);
      canvasTools.refresh();
    },
    selectionChanged:()=>canvasTools.refresh(),selecting:()=>canvasTools.selecting
  });
  function layersChanged(edit){
    canvasTools.layersChanged();
    preview.invalidate(edit.damage);
    documents.active.probeJob?.abort();
    comparison.invalidate();
    pendingComposition={damage:Nibelle.mergeDamage(pendingComposition?.damage,edit.damage)};
    $("view").dataset.quality="preview";
    queue();
  }
  const dpr=()=>window.devicePixelRatio||1;
  let stagePixels;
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
    if(!ready())return;
    cancelInputs();
    canvasTools.cancelPreparation();
    preview.setCovered(true);
    playback.open(documents.active.scene);
    syncInteraction();
  };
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
    if(!documents.active&&StudioGpu.enabled){
      welcomeError.textContent=text;
      return;
    }
    toastVersion++;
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
    const saved=reference&&!reference.builtin?{name:reference.name,blob:reference.blob}:null;
    return {id,openedAt,name,bytes,source,handle,example,reference:saved};
  }
  function zoomRange(w=stage.clientWidth,h=stage.clientHeight,k=dpr()){
    return documents.active.camera.range(documents.active.scene,w,h,k);
  }
  function updateZoomButtons(w=stage.clientWidth,h=stage.clientHeight,k=dpr()){
    if(!ready()){
      minus.disabled=plus.disabled=true;
      return;
    }
    const {min,max}=zoomRange(w,h,k),zoom=documents.active.camera.zoom;
    const atMin=CameraPreview.sameScale(zoom,min),atMax=CameraPreview.sameScale(zoom,max);
    if(minus.disabled!==atMin)minus.disabled=atMin;
    if(plus.disabled!==atMax)plus.disabled=atMax;
  }
  function fit(){
    if(!documents.active)return;
    canvasTools.cancelFeedbackDrag();
    overview.finish();
    canvasTools.resetPinch();
    canvasTools.clearHover();
    const {scene,camera}=documents.active;
    camera.fit(scene,stage.clientWidth,stage.clientHeight,toolOptions.height,dpr());
    queue();
  }
  function syncViewport(){
    if(!ready())return;
    const {scene,camera}=documents.active;
    if(camera.needsFit(scene,stage.clientWidth,stage.clientHeight,dpr()))fit();
    else{canvasTools.resetPinch();queue();}
  }
  function originalSize(){
    if(!ready())return;
    documents.active.camera.fitMode=false;
    setZoom(1/dpr());
  }
  function zoomIn(){setZoom(documents.active.camera.zoom*Math.SQRT2);}
  function zoomOut(){setZoom(documents.active.camera.zoom/Math.SQRT2);}
  function setZoom(scale,x=stage.clientWidth/2,y){
    if(!ready())return;
    const {camera}=documents.active;
    y??=camera.centerY(stage.clientHeight);
    canvasTools.resetPinch();
    if(!camera.transform({scale,x,y,range:zoomRange()}))return;
    canvasTools.cancelFeedbackDrag();
    overview.finish();
    canvasTools.clearHover();
    clearTimeout(wheelPause);
    wheelPause=setTimeout(()=>{wheelPause=0;syncInteraction();},150);
    syncInteraction();
    preview.interrupt();
    queue();
  }
  function pinchBy(change){
    const camera=documents.active.camera,previous=camera.zoom;
    if(camera.transform(change)){
      // Captured pointers already suspend refinement until the last one lifts.
      if(camera.zoom!==previous){overview.finish();canvasTools.clearHover();}
      queue();
    }
    return camera.zoom;
  }
  function panBy(dx,dy){
    if(!documents.active.camera.transform({dx,dy}))return;
    canvasTools.cancelFeedbackDrag();
    queue();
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
    frameId=0;if(!ready()||playback.active)return;
    const {scene,camera:{zoom,panX,panY}}=documents.active;
    const w=stage.clientWidth,h=stage.clientHeight,k=dpr(),camera=physicalCamera(k);
    const origin=camera.offsetX+"px "+camera.offsetY+"px";
    if(stage.style.getPropertyValue("--canvas-origin")!==origin)stage.style.setProperty("--canvas-origin",origin);
    const [left,paperWidth]=paperExtent(panX,scene.width*zoom,w);
    const [top,paperHeight]=paperExtent(panY,scene.height*zoom,h);
    const p=$("paper").style;
    p.width=paperWidth+"px";p.height=paperHeight+"px";
    p.transform="translate("+left+"px,"+top+"px)";
    canvasTools.render();
    try{
      if(pendingComposition!==null){
        const {damage}=pendingComposition;
        pendingComposition=null;
        updateProbe(documents.active,damage);
      }
      preview.setCovered(comparison.covered||document.hidden);
      const result=preview.draw($("view"),camera,1/k,1/k);
      comparison.draw(camera);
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
    overview.focusbox(w,h);
  }
  function renderError(error){
    if(error?.name==="AbortError")return;
    if(StudioGpu.lost){recoverRenderer(error);return;}
    if(documents.active&&preview)failedView={scene:documents.active.scene,state:preview.state,camera:physicalCamera()};
    $("status").textContent="渲染失败";message(StudioGpu.message(error));
  }
  function updateProbe(tab,damage){
    documents.updateProbe(tab,image=>{
      if(tab!==documents.active)return;
      if(damage===undefined)preview.setProbe(image);
      else{
        const k=dpr();
        preview.compose(image,physicalCamera(k),damage,1/k,1/k);
      }
      overview.invalidate();queue();
    }).catch(error=>{if(tab===documents.active)renderError(error);});
  }
  function physicalCamera(k=dpr()){
    return documents.active.camera.physical(stage.getBoundingClientRect(),k,stagePixels);
  }
  function rendererReady(){return StudioGpu.enabled&&!StudioGpu.lost&&!recovering;}
  // Opening files during startup is safe: openQueue waits for workspace restoration.
  function canOpen(){return starting||rendererReady();}
  function ready(){return Boolean(documents.active?.probe)&&rendererReady();}
  function updateReloadButton(){
    const button=$("reloadDrawing");
    button.disabled=!ready()||documents.active.reloading;
    button.title=documents.active?.example?"重新加载示例画稿":
      documents.active&&!documents.active.handle?"重新选择当前画稿文件":"重新加载当前画稿";
  }
  function syncControls(){
    const disabled=!ready();
    if(!canOpen())resetFileDrag();
    $("paper").hidden=disabled;
    if(disabled){
      $("motion").hidden=true;
      $("zoom").textContent="—";
    }
    $("nav").inert=$("layerPanel").inert=$("brushPanel").inert=disabled;
    for(const id of ["openReference","export","playDrawing","zoom","fit","grid","panTool","selectTool"])$(id).disabled=disabled;
    const tooSmall=!disabled&&Nibelle.outputSize(documents.active.scene,1).includes(0);
    $("feedbackTool").disabled=disabled||tooSmall;
    $("feedbackTool").title=tooSmall?"画稿原尺寸不足 1 像素，无法框选。":"框选";
    canvasTools.refresh();
    comparison.syncControls();
    updateZoomButtons();
    updateReloadButton();
  }
  function updateWorkspace(){
    $("emptyState").hidden=Boolean(documents.active);
    if(!documents.active){
      $("emptyState").scrollTop=0;
      toast.hidden=true;
    }else if(ready())welcomeError.textContent="";
    syncControls();
    if(rendererReady())$("status").textContent=documents.active?"正在渲染…":"请打开文件";
    overview.invalidate();
  }
  function unmountTab(nextScene){
    clipboardJob?.abort();
    const saved=sidebar.save();
    playback.close();
    if(exportSession&&exportSession.scene!==nextScene&&exportDialog.open)exportDialog.close();
    overview.finish();
    sidebar.cancel();
    comparison.showMask(null);
    preview?.dispose();
    preview=null;pendingComposition=null;failedView=null;
    clearTimeout(wheelPause);wheelPause=0;
    return saved;
  }
  function mountTab(tab){
    canvasTools.open(tab);
    comparison.open();
    if(tab){
      sidebar.open(tab.scene,tab.bytes,tab.panelState);
      if(tab.example){
        const update=StudioExamples.updateFor(tab);
        if(update)replaceDrawing(tab,update,canUpdateExample);
        else if(!tab.reference&&!tab.referenceLoading)comparison.attachReference(tab,StudioExamples.referenceFor(tab));
      }
      if(tab.probe){
        const oldView=$("view"),fresh=oldView.cloneNode(false);
        fresh.style.transform="";fresh.dataset.quality="preview";oldView.replaceWith(fresh);
        preview=new GpuCameraPreview(tab.scene,queue,tab.probe.image,renderError);
        if(tab.probe.state!==LayerStack.forScene(tab.scene).renderState()){
          preview.invalidate(null);pendingComposition={damage:null};
        }
      }
      syncInteraction();
      stage.setAttribute("role","tabpanel");
      stage.tabIndex=0;
    }else{
      sidebar.close();
      stage.removeAttribute("role");
      stage.removeAttribute("tabindex");
    }
    updateWorkspace();
    tabStrip.select(tab?.id??null);
    syncViewport();
  }
  async function selectTab(tab){
    try{return await documents.activate(tab)}
    catch(e){if(e.name!=="AbortError")message("打开失败，"+e.message);return false}
  }
  async function closeTab(id,preserve=false){
    const tab=documents.find(id);
    if(!tab)return;
    if(tab===documents.active&&!await selectTab(documents.neighbor(tab)))return;
    if(!documents.remove(tab))return;
    tabStrip.remove(id,preserve);
    saveWorkspace({removeId:id,activeId:documents.active?.id??null});
  }
  function addTab(scene,record,probe){
    const tab=documents.add(scene,record,probe);
    tabStrip.add(tab.id,tab.name,scene.title);
    return tab;
  }
  async function switchTab(id){
    const tab=documents.find(id);
    if(!tab)return false;
    if(!await selectTab(tab))return false;
    saveWorkspace({activeId:tab.id});
    return true;
  }
  async function openEntry({file,handle,example}){
    const selected=await handle;
    const fileHandle=selected?.kind==="file"?selected:null;
    const source=file??(fileHandle&&await fileHandle.getFile());
    if(!source)throw Error("请选择画稿文件");
    const drawing=await documents.read(source,fileHandle);
    drawing.record.example=example;
    return drawing;
  }
  function welcomeControls(busy,example=false){
    if(busy&&StudioGpu.enabled)welcomeError.textContent="";
    $("welcomeOpen").querySelector("span").textContent=busy&&!example?"正在打开…":"打开文件";
    for(const button of document.querySelectorAll("#open,#welcome button"))button.disabled=busy||!canOpen();
  }
  function openFiles(entries){
    if(!entries.length)return;
    StudioExamples.cancelPending();
    const previousToast=toastVersion;
    const trigger=welcome.contains(document.activeElement)?document.activeElement:null;
    openQueue=openQueue.then(async()=>{
      if(!documents.active)welcomeControls(true,entries[0].example);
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
        await documents.activate(added.at(-1));
        saveWorkspace({tabs:added.map(tabRecord),activeId:documents.active.id});
      }else if(!documents.active)$("status").textContent=StudioGpu.enabled?"请打开文件":"GPU 不可用";
      if(failures.length)message("打开失败，"+failures.join(" / "));
      else if(!storageWarning&&toastVersion===previousToast)toast.hidden=true;
    }).catch(e=>message("打开失败，"+StudioGpu.message(e))).finally(()=>{
      welcomeControls(false);
      if(trigger&&document.activeElement===document.body)tabStrip.focusActive(trigger);
    });
    return openQueue;
  }
  async function pickDrawings(){
    if(!canOpen())return;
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
  function canUpdateExample(tab){
    const layers=LayerStack.forScene(tab.scene);
    if(layers.modified||layers.selected)return false;
    if(tab!==documents.active)return !tab.panelState.find;
    if(clipboardJob&&!clipboardJob.signal.aborted)return false;
    return !(exportDialog.open||playback.active||comparison.covered||canvasTools.hasFeedback||sidebar.save().find);
  }
  async function replaceDrawing(tab,read,canApply=()=>true){
    const wanted=()=>documents.has(tab)&&canApply(tab);
    if(tab.reloading||!wanted())return;
    const previousToast=toastVersion;
    tab.reloading=true;
    updateReloadButton();
    try{
      const loaded=await read();
      if(!wanted())return;
      const {file,handle,example}=loaded;
      if(file.name!==tab.name)throw Error("请选择当前画稿 "+tab.name);
      const drawing=await documents.read(file,handle);
      if(example)drawing.record.example=example;
      if(!await documents.replace(tab,drawing,canApply))return;
      tabStrip.setTitle(tab.id,tab.scene.title||tab.name);
      if(example)saveWorkspace({exampleUpdate:tab});
      else if(!tab.example)saveWorkspace({tabs:[tabRecord(tab)]});
      if(documents.active===tab&&toastVersion===previousToast)message("已重新加载 "+tab.name);
    }catch(e){
      if(e.name!=="AbortError"&&documents.active===tab)message("重新加载失败，"+StudioGpu.message(e));
    }finally{
      tab.reloading=false;
      updateReloadButton();
    }
  }
  function reloadCurrent(){
    const tab=documents.active;
    if(!ready()||tab.reloading)return;
    if(tab.example){
      const cached=()=>({file:new File([tab.source],tab.name),handle:null});
      replaceDrawing(tab,StudioExamples.updateFor(tab)??cached);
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
        if(documents.has(tab)&&tab.handle===handle&&["NotFoundError","NotAllowedError","SecurityError"].includes(e.name)){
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
      const preferred=documents.find(activeId)??documents.tabs.at(-1);
      if(preferred&&!await selectTab(preferred))tabStrip.select(documents.active?.id??null);
      for(const [tab,reference] of references)comparison.attachReference(tab,reference);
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
  let dragCount=0;
  function resetFileDrag(){
    dragCount=0;
    $("drop").hidden=true;
  }
  for(const type of ["dragenter","dragover","dragleave","drop"])window.addEventListener(type,e=>{
    if(!e.dataTransfer.types.includes("Files"))return;e.preventDefault();
    if(exportSession?.releaseDrawing||$("aboutDialog").open||playback.active||!canOpen())return;
    if(type==="dragenter"){dragCount++;$("drop").hidden=false}
    if(type==="dragleave"&&--dragCount<=0)resetFileDrag();
    if(type==="drop"){
      resetFileDrag();
      const entries=Array.from(e.dataTransfer.items).filter(item=>item.kind==="file").map(item=>({
        file:item.getAsFile(),handle:item.getAsFileSystemHandle?.().catch(()=>null)
      }));
      openFiles(entries.length?entries:Array.from(e.dataTransfer.files,file=>({file})));
    }
  });
  $("fit").onclick=fit;$("zoom").onclick=originalSize;
  plus.onclick=zoomIn;minus.onclick=zoomOut;
  $("grid").onclick=()=>{$("grid").setAttribute("aria-pressed",$("paper").classList.toggle("checked"))};
  function syncInteraction(){
    const dragging=canvasTools.dragging||sidebar.resizing||overview.moving;
    preview?.setDragging(dragging);
    const busy=dragging||Boolean(wheelPause)||!rendererReady()||playback.active;
    sidebar.setPaused(busy);
  }
  function cancelInputs(){canvasTools.cancel();comparison.hideReference();sidebar.cancel();overview.finish();}
  window.addEventListener("blur",cancelInputs);
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden)cancelInputs();
    if(document.hidden&&playback.active)playback.player.play(false);
    preview?.setCovered(comparison.covered||document.hidden||playback.active);
    queue();
    sidebar.visibilityChanged();
  });
  stage.ondblclick=()=>{if(ready()&&canvasTools.mode==="pan")fit();};
  window.addEventListener("keydown",e=>{
    // Without closedby, repeated Escape can send a non-cancelable dialog event.
    if(e.key==="Escape"&&exportSession?.job?.copying){e.preventDefault();return;}
    if(e.isComposing||playback.active||$("aboutDialog").open||$("exportDialog").open)return;
    if(e.target!==feedbackComparison.input&&["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName))return;
    if(e.key==="Alt")canvasTools.altChanged(true);
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="o"){e.preventDefault();pickDrawings();return}
    if(!ready()||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key.toLowerCase()==="h")canvasTools.setMode("pan");
    if(e.key.toLowerCase()==="v")canvasTools.setMode("select");
    if(e.key==="Escape"){
      if(e.repeat||sidebar.cancelGesture()||UI.hideCard())return;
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
  const exportDialog=$("exportDialog"),saveButton=$("save"),copyButton=$("copy"),ratio=$("ratio");
  const closeExport=exportDialog.querySelector('[value="cancel"]');
  const canCopyPng=navigator.clipboard?.write&&window.ClipboardItem&&ClipboardItem.supports?.("image/png")!==false;
  closeOnBackdrop($("aboutDialog"));
  closeOnBackdrop(exportDialog,()=>!exportSession.job);
  exportDialog.oncancel=e=>{if(exportSession?.job?.copying)e.preventDefault();};
  function comparisonState(selected,busyHint,readyHint,missingHint){
    const tab=documents.active,image=readyReference(tab);
    return {
      checked:!!image&&selected,
      disabled:!image||!!busyHint,
      hint:busyHint||(tab.referenceLoading?"正在加载原图":image?readyHint:missingHint)
    };
  }
  function updateComparisonOption(){
    const {compare,job}=exportSession;
    const busy=job&&(job.copying?"正在复制…":"正在渲染…");
    const option=comparisonState(compare,busy,"可对比原图与临摹图效果",
      "如工程为 AI 临摹，在底栏加载原图后，\n可勾选此项对比原图与临摹图效果");
    exportSession.compare=option.checked;
    exportComparison.sync(option);
  }
  function comparisonLayout(w,h){
    const font=Math.max(12,Math.round(Math.min(w/32,h/20)));
    const column=Math.max(w,4*font),top=Math.round(2.5*font);
    const left=font+Math.floor((column-w)/2);
    return {width:2*column+3*font,height:top+h+font,top,left,right:left+column+font,font};
  }
  function updateOutput(error=""){
    if(!exportSession)return;
    const {scene,job}=exportSession;
    updateComparisonOption();
    let valid=false;
    try{
      const [w,h]=Nibelle.outputSize(scene,Number(ratio.value));
      if(!w||!h)throw Error("尺寸不足 1 像素，请提高倍率。");
      const {width,height}=exportSession.compare?comparisonLayout(w,h):{width:w,height:h};
      valid=Nibelle.fitsCanvas(width,height);
      $("outputDims").textContent=width+" × "+height+" px"+(valid?"":"，超出整图导出上限");
    }catch(error){$("outputDims").textContent=StudioGpu.message(error)}
    const disabled=!!job||!valid,copying=!!job?.copying;
    closeExport.disabled=copying;
    exportDialog.closedBy=copying?"none":"closerequest";
    ratio.disabled=!!job;
    saveButton.disabled=disabled;
    copyButton.disabled=disabled||!canCopyPng||!!clipboardJob;
    copyButton.querySelector("span").textContent=copying?"正在复制…":job?.button===copyButton?"正在渲染…":"复制到剪贴板";
    saveButton.querySelector("span").textContent=job?.button===saveButton?"正在渲染…":"保存 PNG";
    $("exportError").textContent=error||(canCopyPng?"":"当前浏览器环境不支持复制图片。");
  }
  function endExport(){
    exportSession?.job?.controller.abort();
    exportSession?.releaseDrawing?.();
    exportSession=null;
  }
  $("export").onclick=()=>{
    if(!ready())return;
    canvasTools.cancelFeedbackDrag();
    endExport();
    exportSession={scene:documents.active.scene,name:documents.active.name,job:null,compare:false};
    ratio.value="1";updateOutput();exportDialog.showModal();
  };
  exportDialog.onclose=()=>{if(!exportDialog.open)endExport();};
  ratio.onchange=()=>updateOutput();
  async function comparisonPng(reference,png,signal){
    const drawing=await createImageBitmap(png);
    try{
      const layout=comparisonLayout(drawing.width,drawing.height);
      return await studioSheetPng(layout,signal,ctx=>drawSheetRow(ctx,drawing,reference,layout),
        "无法生成对比图，请降低导出倍率后重试。");
    }finally{drawing.close();}
  }
  function downloadPng(blob,name,k,comparison){
    const a=document.createElement("a"),url=URL.createObjectURL(blob);
    const stem=name.slice(0,name.lastIndexOf("."))+(comparison?"-对比图":"");
    a.href=url;a.download=stem+(k===1?"":"@"+k+"x")+".png";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function clipboardError(error){
    return error.name==="NotAllowedError"?"浏览器未允许写入剪贴板，请检查权限后重试。":"复制失败，"+StudioGpu.message(error);
  }
  // The workspace stays interactive while copying. An unmount cancels any
  // pending render and prevents a late notification on the next drawing.
  async function copyFromWorkspace(write,success){
    if(clipboardJob){message("正在复制，请稍后重试。");return;}
    const job=clipboardJob=new AbortController();
    if(canvasTools.mode==="feedback")canvasTools.refresh();
    try{
      await write(job.signal);
      if(!job.signal.aborted)message(success);
    }catch(error){
      if(job.signal.aborted)return;
      job.abort();
      message(clipboardError(error));
    }finally{
      clipboardJob=null;
      if(canvasTools.mode==="feedback")canvasTools.refresh();
      if(exportDialog.open)updateOutput($("exportError").textContent);
    }
  }
  function copyLayerReference(value){
    if(!navigator.clipboard?.writeText){message("当前浏览器环境不支持复制文本。");return;}
    return copyFromWorkspace(()=>navigator.clipboard.writeText(value),"已复制："+value);
  }
  function feedbackStatus(){
    const option=comparisonState(documents.active.reference?.includeInFeedback!==false,clipboardJob&&"正在复制…",
      "勾选后，左侧显示原图，右侧显示画稿","如工程为 AI 临摹，加载原图后可生成对比反馈图");
    const content=option.checked?"原图与画稿":"仅画稿";
    const title=canCopyPng?"复制反馈截图（"+content+"）":"当前浏览器环境不支持复制图片。";
    return {disabled:!canCopyPng||!!clipboardJob,title,option};
  }
  function copyFeedback(){
    const regions=canvasTools.feedbackRegions;
    if(!regions)return;
    const {disabled,option}=feedbackStatus();
    if(disabled)return;
    const tab=documents.active,original=option.checked?tab.reference.image:null;
    return copyFromWorkspace(signal=>copyPng(CanvasFeedback.png(tab,regions,original,signal)),"反馈截图已复制，可连同修改要求发给 AI");
  }
  async function copyPng(png){
    // Start the write in the click handler. Observe both failures, since a
    // denied write can settle before the render or mask its error.
    const write=async()=>navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
    await Promise.all([png,write()]);
  }
  copyButton.onclick=saveButton.onclick=async({currentTarget:button})=>{
    if(!exportSession||button.disabled)return;
    const session=exportSession,k=Number(ratio.value),toClipboard=button===copyButton;
    const reference=session.compare?readyReference(documents.active):null;
    const job={button,controller:new AbortController(),copying:false};
    session.job=job;
    if(toClipboard){
      resetFileDrag();
      // A failed copy keeps this drawing available for retry or manual save.
      session.releaseDrawing??=documents.holdActive();
    }
    const current=()=>exportSession===session&&session.job===job&&exportDialog.open&&documents.active?.scene===session.scene;
    async function render(){
      // Present the busy state before GPU readback.
      await new Promise(resolve=>setTimeout(resolve,35));
      if(!current())throw new DOMException("导出已取消","AbortError");
      const {signal}=job.controller;
      const png=await StudioGpu.png(session.scene,k,LayerStack.forScene(session.scene).renderState(),signal);
      const blob=reference?await comparisonPng(reference,png,signal):png;
      if(!current())throw new DOMException("导出已取消","AbortError");
      // Once the clipboard has the PNG, aborting the render cannot cancel the write.
      if(toClipboard){job.copying=true;updateOutput();}
      return blob;
    }
    updateOutput();
    try{
      const png=render();
      if(toClipboard)await copyPng(png);
      else downloadPng(await png,session.name,k,!!reference);
      if(!current())return;
      exportDialog.close();message(toClipboard?"图片已复制到剪贴板":"PNG 已导出");
    }catch(error){
      if(!current())return;
      job.controller.abort();
      session.job=null;
      if(toClipboard){
        updateOutput(clipboardError(error));
      }else{
        exportDialog.close();message(StudioGpu.message(error));
      }
    }
  };
  function resize(){
    canvasTools.cancelFeedbackDrag();
    sidebar.resize();
    syncViewport();
  }
  new ResizeObserver(resize).observe(stage);
  // The physical grid can change without a CSS resize when moving between screens.
  if("devicePixelContentBoxSize" in ResizeObserverEntry.prototype&&CSS.supports("zoom","1")){
    new ResizeObserver(([entry])=>{
      stagePixels=entry.devicePixelContentBoxSize[0];
      queue();
    }).observe(stage,{box:"device-pixel-content-box"});
  }
  window.addEventListener("resize",resize);
  function syncRendererControls(reason=""){
    welcomeError.textContent=reason?"GPU 不可用，"+reason:"";
    welcomeControls(false);
    syncControls();
    if(reason){
      about.failed(reason);
      canvasTools.cancel();
      $("status").textContent="GPU 不可用";
      if(documents.active)message("GPU 不可用，"+reason);
    }else about.ready(StudioGpu.adapterInfo);
  }
  async function startRenderer(){
    let reason="";
    try{await StudioGpu.choose();}
    catch(error){StudioGpu.disable();reason=StudioGpu.message(error);}
    starting=false;
    syncRendererControls(reason);
  }
  async function recoverRenderer(error){
    if(recovering)return;
    recovering=true;
    clipboardJob?.abort();
    StudioExamples.cancelPending();
    const retry=StudioGpu.lost&&mayRecoverDevice;
    StudioGpu.disable();
    about.recovering();
    cancelInputs();
    canvasTools.cancelPreparation();
    playback.close();
    if(exportDialog.open)exportDialog.close();
    preview?.cancelRefinement();
    sidebar.suspend();
    welcomeControls(false);
    syncControls();
    $("status").textContent="正在恢复渲染器…";
    let reason="";
    try{
      if(!retry)reason=StudioGpu.message(error);
      else{
        mayRecoverDevice=false;
        await StudioGpu.choose();
        await documents.refreshBackend();
        if(StudioGpu.lost)throw Error("GPU 设备已丢失");
      }
    }catch(failure){StudioGpu.disable();reason=StudioGpu.message(failure);}
    finally{
      recovering=false;
      syncRendererControls(reason);
      if(StudioGpu.enabled){
        if(ready()){canvasTools.prepareDashes();overview.refresh();syncViewport();}
        else $("status").textContent="请打开文件";
        syncInteraction();
      }
    }
  }

  window.addEventListener("nibelle-device-lost",()=>queueMicrotask(()=>{
    if(StudioGpu.enabled&&StudioGpu.lost)recoverRenderer(Error("GPU 设备已丢失"));
  }));

  updateWorkspace();
  openQueue=startRenderer().then(()=>StudioGpu.enabled&&restoreWorkspace()).finally(()=>{
    $("restoring").hidden=true;
    welcome.hidden=false;
  });
})();
