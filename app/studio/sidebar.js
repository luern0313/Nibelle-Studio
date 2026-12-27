"use strict";

// All three pages read the same document and publish edits through one path.
function createStudioSidebar($,{overview,changed,showMask,selectionChanged,selecting,interaction,copyLayerReference}){
  const aside=$("aside"),splitter=$("sidebarResize");
  const compact=matchMedia("(max-width:760px)"),models=new WeakMap();
  let sidebarDrag=null;
  const layers=new LayerPanel({commit,showMask,selectionChanged,copyLayerReference});
  // With no drawing, the inert layer panel routes clicks to the sidebar.
  aside.addEventListener("contextmenu",e=>{
    if(e.target!==aside||layers.doc)return;
    const {left,right,top,bottom}=layers.scroll.getBoundingClientRect();
    if(e.clientX>=left&&e.clientX<right&&e.clientY>=top&&e.clientY<bottom)e.preventDefault();
  });
  const brushes=new BrushPanel($("brushPanel"),{
    commit,reveal:item=>{showPanel("layers");layers.reveal(item);}
  });
  function commit(edit){
    if(!edit)return;
    layers.applyEdit(edit);
    brushes.sync();
    changed(edit);
  }
  function open(scene,bytes,saved){
    let doc=models.get(scene);
    if(doc&&doc.table.version!==StudioGpu.previewVersion){
      doc.table.dispose();
      doc=null;
    }
    if(!doc){
      doc=PanelModel.open(scene,new StudioShaderResources(scene));
      models.set(scene,doc);
    }
    layers.open(scene,doc,saved);
    brushes.open(scene,doc);
    stats(scene,bytes);
    renderShaders(doc);
  }
  function close(){
    for(const field of $("documentPanel").querySelectorAll("dd"))field.textContent="—";
    renderShaders(null);
    brushes.close();
    layers.close();
  }
  function releaseScene(scene){
    layers.releaseScene(scene);
    brushes.releaseScene(scene);
    models.get(scene)?.table.dispose();
    models.delete(scene);
  }
  // A scroll event can arrive after the page is hidden or another drawing has
  // taken its place. Read the visible page while it still has a scroll range.
  function rememberScroll(){
    layers.rememberScroll();
    brushes.rememberScroll();
  }
  function save(){
    rememberScroll();
    return layers.save();
  }
  function visibilityChanged(){
    if(document.hidden)rememberScroll();
    refresh();
  }
  function refresh(){
    layers.syncThumbnails();
    brushes.refresh();
  }
  function setPaused(paused){layers.setPaused(paused);brushes.setPaused(paused);}
  function suspend(){layers.suspend();brushes.setPaused(true);}
  function cancel(){layers.cancelInteraction();finishSidebarResize();}
  function resize(){if(!sidebarDrag&&!aside.hidden)updateSidebarHandle();}

  const sizeString=n=>n>=1048576?(n/1048576).toFixed(2)+" MB":(n/1024).toFixed(1)+" KB";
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
  }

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
    interaction();
    requestAnimationFrame(overview.refresh);
  }
  splitter.onpointerdown=e=>{
    if(e.button!==0||sidebarDrag||overview.captured)return;
    e.preventDefault();splitter.focus({preventScroll:true});
    sidebarDrag={id:e.pointerId,x:e.clientX,latestX:e.clientX,width:sidebarWidth(),frame:0};
    interaction();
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
    if(!show){rememberScroll();overview.finish();finishSidebarResize();}
    aside.hidden=!show;
    refresh();
    $("info").setAttribute("aria-expanded",String(show));
    if(show){
      updateSidebarHandle();overview.refresh();
      if(wasHidden&&selecting())layers.scrollToSelected();
    }
  }
  // The sidebar shows one page at a time; the choice is shared by every drawing.
  const sidePages={layers:["layerTab","layerPanel"],brushes:["brushTab","brushPanel"],info:["infoTab","documentPanel"]};
  function showPanel(name){
    rememberScroll();
    for(const [page,[tab,panel]] of Object.entries(sidePages)){
      $(panel).hidden=page!==name;
      $(tab).setAttribute("aria-pressed",String(page===name));
    }
    refresh();
  }
  function selectFromCanvas(item){
    if(!item){layers.select(null);return;}
    if($("layerPanel").hidden)showPanel("layers");
    layers.reveal(item,{focus:false});
  }
  for(const [page,[tab]] of Object.entries(sidePages))$(tab).onclick=()=>showPanel(page);
  $("info").onclick=()=>sidebar($("aside").hidden);$("hide").onclick=()=>sidebar(false);
  compact.addEventListener("change",()=>sidebar(!compact.matches));

  sidebar(!compact.matches);
  return {open,close,save,releaseScene,visibilityChanged,setPaused,suspend,
    selectFromCanvas,cancel,cancelGesture:()=>layers.cancelGesture(),resize,
    get resizing(){return Boolean(sidebarDrag);}};
}
