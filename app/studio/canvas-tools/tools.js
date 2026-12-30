"use strict";

// One input sample transforms the two contact points. Painting never changes
// these anchors, so an outward move and its return survive even in one frame.
class PinchGesture {
  constructor(a,b,zoom,range,pinchBy){
    this.zoom=zoom;
    this.range=range;
    this.pinchBy=pinchBy;
    this.a=a;this.b=b;
    this.reset();
  }
  reset(){
    this.fromA=this.a;this.fromB=this.b;
    this.anchor();
  }
  anchor(){
    this.baseZoom=this.zoom;
    this.baseSpan=Math.hypot(this.a[0]-this.b[0],this.a[1]-this.b[1]);
    this.excess=0;
  }
  move(a,b){
    const ax=a[0]-this.a[0],ay=a[1]-this.a[1],bx=b[0]-this.b[0],by=b[1]-this.b[1];
    if(!ax&&!ay&&!bx&&!by)return;
    // A sample can contain two unequal steps of a pan. Only opposing
    // movements establish a new pinch span unconditionally.
    const opposing=ax*bx+ay*by<0;
    const previous=Math.hypot(this.a[0]-this.b[0],this.a[1]-this.b[1]);
    const span=Math.hypot(a[0]-b[0],a[1]-b[1]);
    const valid=previous>1&&span>1;
    if(valid){
      // With staggered moves the second contact may just be catching up.
      // Only a contact reversing its own travel consumes the overshoot.
      const returning=this.excess*(span-previous)<0&&(
        (this.a[0]-this.fromA[0])*ax+(this.a[1]-this.fromA[1])*ay<0||
        (this.b[0]-this.fromB[0])*bx+(this.b[1]-this.fromB[1])*by<0);
      if(opposing||returning)this.reset();
    }
    const scale=valid?this.baseZoom*(span/this.baseSpan):null;
    this.zoom=this.pinchBy({
      scale,x:(this.a[0]+this.b[0])/2,y:(this.a[1]+this.b[1])/2,
      dx:(ax+bx)/2,dy:(ay+by)/2,range:this.range
    });
    if(valid)this.excess=scale-this.zoom;
    this.a=a;this.b=b;
    if(!valid||CameraPreview.sameScale(span,this.baseSpan))this.reset();
    else if(opposing)this.anchor();
  }
}

// A pick may depend on a dash in the artwork or in one of its masks. Keep the
// last unresolved click in document coordinates while the geometry arrives.
class CanvasPicker {
  constructor({select,ready,canRetry,refreshHover,report}){
    this.select=select;
    this.ready=ready;
    this.canRetry=canRetry;
    this.refreshHover=refreshHover;
    this.report=report;
    this.job=null;
  }
  forgetClick(){
    if(this.job)this.job.click=null;
  }
  cancel(){
    this.job?.controller.abort();
    this.job=null;
  }
  async prepare(scene){
    if(this.job){
      // Layer edits leave already requested geometry valid. Finish the current
      // batch, then discover which strokes are still needed in the new stack.
      this.forgetClick();
      this.job.checkLayers=true;
      return;
    }
    if(!this.ready())return;
    const nodes=CanvasHitTest.pendingDashes(scene);
    if(!nodes.length)return;
    const job=this.job={controller:new AbortController(),click:null,checkLayers:false};
    const batchSize=8;
    try{
      for(let start=0;start<nodes.length;start+=batchSize){
        const batch=nodes.slice(start,start+batchSize);
        const centers=await StudioGpu.dashCenters(scene,batch.map(node=>node.dashIndex),job.controller.signal);
        if(this.job!==job)return;
        CanvasHitTest.applyDashes(scene,batch,centers);
        if(job.checkLayers)break;
        if(start+batchSize<nodes.length)this.recheck(job);
      }
    }catch(error){
      if(this.job!==job)return;
      this.job=null;
      if(error.name!=="AbortError")this.report("无法准备虚线点选："+error.message);
      return;
    }
    this.job=null;
    if(job.checkLayers)this.prepare(scene);
    this.recheck(job);
  }
  recheck(job){
    const click=job.click;
    job.click=null;
    if(click&&this.canRetry())click();
    this.refreshHover();
  }
  at(scene,x,y,tolerance,under,click){
    const read=onUnprepared=>{
      if(!under)return CanvasHitTest.at(scene,x,y,tolerance,onUnprepared);
      const hits=CanvasHitTest.stackAt(scene,x,y,tolerance,onUnprepared);
      if(!hits.length)return null;
      const index=hits.indexOf(LayerStack.forScene(scene).selected);
      return hits[(Math.max(0,index)+1)%hits.length];
    };
    if(!this.job)return read();
    let pending=false;
    const item=read(()=>{pending=true;});
    if(!pending)return item;
    if(click){
      const stack=LayerStack.forScene(scene),selection=stack.selected;
      this.job.click=()=>{
        if(stack.selected!==selection)return;
        const result=this.at(scene,x,y,tolerance,under,true);
        if(result!==undefined)this.select(result);
      };
    }
    return undefined;
  }
}

function syncToolCopy($,button,target,disabled=false){
  if(!target&&document.activeElement===button)$("stage").focus({preventScroll:true});
  button.disabled=!target||disabled;
}

function createSelectionOptions($,copyLayerReference){
  const copy=$("copySelectionId"),caption=copy.querySelector("span");
  const text=$("selectionId"),label=text.querySelector("span"),value=text.querySelector("bdi");
  copy.onclick=()=>copyLayerReference(copy.value);
  function sync(scene){
    const item=LayerStack.forScene(scene).selected;
    const ref=PanelModel.layerReference(item);
    syncToolCopy($,copy,item);
    caption.textContent=copy.ariaLabel=copy.title="复制"+ref.label;
    copy.value=ref.value;
    text.hidden=!item;
    label.textContent=item?ref.label+":":"";
    value.textContent=value.title=ref.value;
  }
  return {element:$("selectOptions"),sync};
}

function createFeedbackOptions($,{copy,status,comparison,setAppend}){
  const button=$("copyFeedback"),replace=$("feedbackReplace"),append=$("feedbackAppend");
  replace.onclick=()=>setAppend(false);
  append.onclick=()=>setAppend(true);
  button.onclick=()=>copy();
  function sync(scene,regions,appending){
    const {disabled,title,option}=status();
    replace.setAttribute("aria-pressed",String(!appending));
    append.setAttribute("aria-pressed",String(appending));
    comparison.sync(option);
    syncToolCopy($,button,regions,disabled);
    button.title=title;
  }
  return {element:$("feedbackOptions"),sync};
}

function createCanvasToolOptions($,copyLayerReference,feedback){
  const views={
    select:createSelectionOptions($,copyLayerReference),
    feedback:createFeedbackOptions($,feedback)
  };
  let active;
  function sync(mode,scene,regions,appending){
    const next=views[mode];
    if(active!==next){
      if(active){
        if(active.element.contains(document.activeElement))$("stage").focus({preventScroll:true});
        active.element.hidden=true;
      }
      if(next)next.element.hidden=false;
      active=next;
    }
    active?.sync(scene,regions,appending);
  }
  return {get height(){return active?.element.offsetHeight??0;},sync};
}

// Gestures use CSS pixels. A confirmed feedback region stays in 1x artwork pixels.
class CanvasTools {
  constructor(stage,toolbar,overlay,{options,select,pan,zoom,zoomRange,pinchBy,interaction,ready,available,report}){
    this.stage=stage;
    this.toolbar=toolbar;
    this.overlay=overlay;
    this.options=options;
    this.select=select;
    this.pan=pan;
    this.zoomRange=zoomRange;
    this.pinchBy=pinchBy;
    this.interaction=interaction;
    this.ready=ready;
    this.available=available;
    this.picker=new CanvasPicker({
      select,ready,report,canRetry:()=>this.selecting&&document.activeElement===stage,
      refreshHover:()=>this.scheduleHover()
    });
    this.mode="pan";
    this.tab=null;
    this.pointers=new Map();
    this.pinch=null;
    this.touchPair=null;
    this.pendingPick=false;
    this.feedbackAppend=false;
    this.feedbackDrag=null;
    this.feedbackSelection=null;
    this.pointer=null;
    this.hover=null;
    this.hoverFrame=0;
    this.revision=0;

    toolbar.addEventListener("click",event=>{
      const button=event.target.closest("button[data-tool]");
      if(button)this.setMode(button.dataset.tool);
    });
    stage.addEventListener("pointerdown",event=>this.down(event));
    stage.addEventListener("pointermove",event=>this.move(event));
    stage.addEventListener("pointerleave",()=>this.forgetPointer());
    for(const type of ["pointerup","pointercancel","lostpointercapture"]){
      stage.addEventListener(type,event=>this.finish(event));
    }
    // Touch events can supply both positions in one sample. Pointer capture
    // still owns contact lifetime and single-finger gestures.
    const startPair=event=>{
      if(event.target===stage&&event.targetTouches.length===2&&this.pointers.size===2){
        this.pinch=null;
        this.touchPair=this.touchPoints(event.targetTouches);
      }
    };
    stage.addEventListener("touchstart",startPair,{passive:true});
    stage.addEventListener("touchend",startPair,{passive:true});
    stage.addEventListener("touchmove",event=>{
      if(!this.touchPair||event.target!==stage||event.targetTouches.length!==2||!this.ready())return;
      const points=this.touchPoints(event.targetTouches);
      this.pinchGesture().move(...points);
      this.touchPair=points;
    },{passive:true});
    stage.addEventListener("wheel",event=>{
      if(!this.ready())return;
      event.preventDefault();
      if(!event.deltaY)return;
      const delta=Math.max(-200,Math.min(200,event.deltaY*(event.deltaMode===1?16:1)));
      zoom(this.tab.camera.zoom*Math.exp(-delta*.003),...this.position(event));
    },{passive:false});
  }

  get selecting(){return this.mode==="select"&&!!this.tab&&this.available();}
  get dragging(){return this.pointers.size>0&&!this.pendingPick&&!this.feedbackDrag;}
  get hasFeedback(){return !!(this.feedbackSelection||this.feedbackDrag);}
  get feedbackRegions(){
    return this.feedbackSelection&&!this.pointers.size&&this.available()?this.feedbackSelection.regions:null;
  }

  open(tab){
    // GPU recovery remounts the same scene. Reload replaces it on the same tab.
    if(this.feedbackSelection?.scene!==tab?.scene)this.feedbackSelection=null;
    this.cancel();
    this.cancelPreparation();
    this.tab=tab;
    this.labelStage();
    this.revision=0;
    this.prepareDashes();
  }
  labelStage(){
    if(!this.tab){this.stage.removeAttribute("aria-description");return;}
    const feedback=this.feedbackAppend?"拖动追加框选，单击保留，Esc 清空":"拖动替换框选，单击清空";
    const action=this.mode==="feedback"?feedback:this.mode==="select"?"单击选择，拖动平移":"拖动平移";
    this.stage.setAttribute("aria-description",action+"，滚轮缩放");
  }
  setFeedbackAppend(append){
    if(this.feedbackAppend===append)return;
    this.feedbackAppend=append;
    this.labelStage();
    if(this.feedbackDrag)this.cancelFeedbackDrag();
    else this.refresh();
  }
  setMode(mode){
    if(mode===this.mode||!this.ready())return;
    this.feedbackSelection=null;
    if(this.pointers.size)this.cancel();
    else this.clearHover();
    this.cancelPreparation();
    this.mode=mode;
    this.stage.dataset.tool=mode;
    this.labelStage();
    for(const button of this.toolbar.querySelectorAll("button")){
      button.setAttribute("aria-pressed",String(button.dataset.tool===mode));
    }
    this.prepareDashes();
    this.refresh();
    this.scheduleHover();
  }
  // Only tool, document and selection changes affect controls. Camera and hover
  // updates go straight to the overlay.
  refresh(){
    this.options.sync(this.tab&&this.ready()?this.mode:null,this.tab?.scene,this.feedbackRegions,this.feedbackAppend);
    this.render();
  }
  render(){
    const scene=this.selecting?this.tab.scene:null;
    const regions=this.feedbackPreview();
    const boxes=regions&&this.available()?regions.map(region=>CanvasFeedback.project(this.tab.scene,this.tab.camera,region)):null;
    this.overlay.render(scene,scene?LayerStack.forScene(scene).selected:null,this.hover,this.tab?.camera,this.revision,
      boxes,boxes?.length>1?this.options.height:0);
  }
  layersChanged(){
    this.revision++;
    this.prepareDashes();
    this.scheduleHover();
    this.refresh();
  }
  cancelPreparation(){
    this.picker.cancel();
  }
  prepareDashes(){
    if(this.mode==="select"&&this.tab)this.picker.prepare(this.tab.scene);
  }
  position(event,origin=StudioCamera.stageOrigin(this.stage.getBoundingClientRect())){
    // A pointer can report a device pixel edge rounded to float32. Recover
    // that edge before crop rounding, preserving genuine subpixel input.
    const css=value=>{
      const edge=Math.round(value*origin.k)/origin.k;
      return Math.fround(edge)===value?edge:value;
    };
    return [css(event.clientX)-origin.left,css(event.clientY)-origin.top];
  }
  touchPoints(touches){
    const [a,b]=touches;
    const origin=StudioCamera.stageOrigin(this.stage.getBoundingClientRect());
    const point=touch=>this.position(touch,origin);
    return a.identifier<b.identifier?[point(a),point(b)]:[point(b),point(a)];
  }
  rememberPointer(event){
    // Keep viewport coordinates across H/V. The stage may resize before the next pick.
    this.pointer={clientX:event.clientX,clientY:event.clientY,altKey:event.altKey};
  }
  forgetPointer(){
    this.pointer=null;
    this.clearHover();
  }
  targetAt(position,under,click=false){
    const {scene,camera}=this.tab;
    const [x,y]=camera.documentPoint(position);
    return this.picker.at(scene,x,y,3/camera.zoom,under,click);
  }
  scheduleHover(){
    if(!this.selecting||!this.pointer||this.hoverFrame)return;
    this.hoverFrame=requestAnimationFrame(()=>{
      this.hoverFrame=0;
      const next=this.targetAt(this.position(this.pointer),this.pointer.altKey)??null;
      if(next!==this.hover){this.hover=next;this.render();}
    });
  }
  altChanged(down){
    if(this.pointer&&this.pointer.altKey!==down){
      this.pointer.altKey=down;
      this.scheduleHover();
    }
  }
  clearHover(){
    cancelAnimationFrame(this.hoverFrame);
    this.hoverFrame=0;
    if(this.hover){this.hover=null;this.render();}
  }
  clearSelection(){
    if(this.mode==="feedback"){
      if(this.feedbackDrag){this.cancelFeedbackDrag();return;}
      this.feedbackSelection=null;
      this.refresh();
    }else if(this.selecting){
      this.picker.forgetClick();
      this.select(null);
      this.scheduleHover();
    }
  }
  cancelFeedbackDrag(){
    if(this.feedbackDrag)this.cancel();
  }
  feedbackPreview(){
    const regions=this.feedbackSelection?.regions,region=this.feedbackDrag?.region;
    if(!region)return regions;
    if(!this.feedbackAppend||!regions)return [region];
    // Compare the clipped 1x rectangles, independent of drag direction and zoom.
    const {x,y,width,height}=region;
    if(regions.some(r=>r.x===x&&r.y===y&&r.width===width&&r.height===height))return regions;
    return [...regions,region];
  }
  isDrag(a,b){
    return Math.hypot(a[0]-b[0],a[1]-b[1])>4;
  }
  updateFeedbackDrag(end){
    const drag=this.feedbackDrag;
    // Returning to the start or leaving the paper can invalidate a drag, never turn it into a tap.
    const beyond=this.isDrag(drag.start,end);
    drag.moved||=beyond;
    drag.region=beyond?CanvasFeedback.region(this.tab.scene,this.tab.camera,drag.start,end):null;
  }
  down(event){
    if(!this.ready()||(event.button!==0&&event.button!==1))return;
    if(this.mode==="feedback"&&!this.available())return;
    event.preventDefault();
    this.picker.forgetClick();
    this.forgetPointer();
    this.stage.focus({preventScroll:true});
    this.stage.setPointerCapture(event.pointerId);
    const position=this.position(event);
    this.pointers.set(event.pointerId,position);
    const single=event.button===0&&this.pointers.size===1;
    this.pendingPick=single&&this.selecting;
    // A second contact takes over the existing pointers for a pinch.
    this.feedbackDrag=single&&this.mode==="feedback"?{start:position,moved:false,region:null}:null;
    this.syncDrag();
  }
  move(event){
    if(!this.ready())return;
    const old=this.pointers.get(event.pointerId);
    if(!old){
      if(!this.pointers.size&&!event.buttons&&event.pointerType!=="touch"){
        this.rememberPointer(event);
        this.scheduleHover();
      }
      return;
    }
    const position=this.position(event);
    if(this.feedbackDrag){
      this.pointers.set(event.pointerId,position);
      this.updateFeedbackDrag(position);
      this.render();
      return;
    }
    if(this.pendingPick){
      if(!this.isDrag(position,old))return;
      this.pendingPick=false;
      this.syncDrag();
    }
    const dx=position[0]-old[0],dy=position[1]-old[1];
    if(!dx&&!dy)return;
    if(this.pointers.size===2){
      const pinch=this.touchPair?null:this.pinchGesture();
      this.pointers.set(event.pointerId,position);
      pinch?.move(...this.pointers.values());
      return;
    }
    this.pointers.set(event.pointerId,position);
    this.pan(dx,dy);
  }
  finish(event){
    const last=this.pointers.get(event.pointerId);
    if(!last)return;
    // A tap can cross the drag threshold on release.
    const released=this.pendingPick&&event.type==="pointerup"?this.position(event):null;
    if(this.feedbackDrag){
      if(event.type==="pointerup"&&event.button===0&&this.available()){
        this.updateFeedbackDrag(this.position(event));
        const {moved,region}=this.feedbackDrag;
        // The primary touch may be holding the reference button while another finger draws.
        if(region){
          // The copy job can keep this snapshot while the next gesture is in progress.
          Object.freeze(region);
          this.feedbackSelection={scene:this.tab.scene,regions:Object.freeze(this.feedbackPreview())};
        }else if(!this.feedbackAppend&&!moved&&event.isPrimary&&document.elementFromPoint(event.clientX,event.clientY)===this.stage){
          this.feedbackSelection=null;
        }
      }
      this.feedbackDrag=null;
    }
    this.pointers.delete(event.pointerId);
    this.pendingPick=false;
    this.syncDrag();
    if(event.type==="pointerup"&&!this.pointers.size&&event.pointerType!=="touch")this.rememberPointer(event);
    if(released&&this.selecting){
      if(this.isDrag(released,last)){this.pan(released[0]-last[0],released[1]-last[1]);return;}
      const item=this.targetAt(released,event.altKey,true);
      if(item!==undefined)this.select(item);
      this.scheduleHover();
    }
  }
  pinchGesture(){
    if(!this.pinch){
      const [a,b]=this.touchPair??this.pointers.values();
      this.pinch=new PinchGesture(a,b,this.tab.camera.zoom,this.zoomRange(),this.pinchBy);
    }
    return this.pinch;
  }
  resetPinch(){this.pinch=null;}
  syncDrag(){
    this.resetPinch();
    this.touchPair=null;
    this.stage.classList.toggle("dragging",this.dragging);
    if(this.mode==="feedback")this.refresh();
    this.interaction();
  }
  cancel(){
    this.feedbackDrag=null;
    this.picker.forgetClick();
    this.forgetPointer();
    for(const id of this.pointers.keys()){
      if(this.stage.hasPointerCapture(id))this.stage.releasePointerCapture(id);
    }
    this.pointers.clear();
    this.pendingPick=false;
    this.syncDrag();
  }
}
