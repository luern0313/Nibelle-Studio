"use strict";

// One input sample transforms the two contact points. Painting never changes
// these anchors, so an outward move and its return survive even in one frame.
class PinchGesture {
  constructor(tools,a,b){
    this.tools=tools;
    this.range=tools.zoomRange();
    this.a=a;this.b=b;
    this.reset();
  }
  reset(){
    this.fromA=this.a;this.fromB=this.b;
    this.anchor();
  }
  anchor(){
    this.baseZoom=this.tools.tab.camera.zoom;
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
      const target=this.baseZoom*(span/this.baseSpan);
      this.tools.zoom(target,(this.a[0]+this.b[0])/2,(this.a[1]+this.b[1])/2,this.range);
      this.excess=target-this.tools.tab.camera.zoom;
    }
    this.tools.pan((ax+bx)/2,(ay+by)/2);
    this.a=a;this.b=b;
    if(!valid||CameraPreview.sameScale(span,this.baseSpan))this.reset();
    else if(opposing)this.anchor();
  }
}

// Pointer positions and the click threshold are in CSS pixels. Only picking crosses
// into document coordinates; panning and the SVG overlay share the Studio camera.
class CanvasTools {
  constructor(stage,toolbar,overlay,{select,pan,zoom,zoomRange,interaction,available,report}){
    this.stage=stage;
    this.toolbar=toolbar;
    this.overlay=overlay;
    this.select=select;
    this.pan=pan;
    this.zoom=zoom;
    this.zoomRange=zoomRange;
    this.interaction=interaction;
    this.available=available;
    this.report=report;
    this.preparation=null;
    this.mode="pan";
    this.tab=null;
    this.pointers=new Map();
    this.pinch=null;
    this.touchPair=null;
    this.pendingPick=false;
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
      if(!this.touchPair||event.target!==stage||event.targetTouches.length!==2)return;
      const points=this.touchPoints(event.targetTouches);
      const pinch=this.pinch??=new PinchGesture(this,...this.touchPair);
      pinch.move(...points);
      this.touchPair=points;
    },{passive:true});
    stage.addEventListener("wheel",event=>{
      if(!this.tab)return;
      event.preventDefault();
      if(!event.deltaY)return;
      const delta=Math.max(-200,Math.min(200,event.deltaY*(event.deltaMode===1?16:1)));
      this.zoom(this.tab.camera.zoom*Math.exp(-delta*.003),...this.position(event));
    },{passive:false});
  }

  get selecting(){return this.mode==="select"&&!!this.tab&&this.available();}
  get dragging(){return this.pointers.size>0&&!this.pendingPick;}

  open(tab){
    this.cancel();
    this.cancelPreparation();
    this.tab=tab;
    this.revision=0;
    this.prepareDashes();
    this.render();
  }
  setMode(mode){
    if(mode===this.mode)return;
    if(this.pointers.size)this.cancel();
    else this.clearHover();
    this.cancelPreparation();
    this.mode=mode;
    this.stage.dataset.tool=mode;
    for(const button of this.toolbar.querySelectorAll("button")){
      button.setAttribute("aria-pressed",String(button.dataset.tool===mode));
    }
    this.prepareDashes();
    this.render();
    this.scheduleHover();
  }
  render(){
    const scene=this.selecting?this.tab.scene:null;
    this.overlay.render(scene,scene?LayerStack.forScene(scene).selected:null,this.hover,this.tab?.camera,this.revision);
  }
  layersChanged(){
    this.revision++;
    if(this.preparation){
      this.preparation.click=null;
      this.preparation.checkLayers=true;
    }else this.prepareDashes();
    this.scheduleHover();
    this.render();
  }
  cancelPreparation(){
    this.preparation?.controller.abort();
    this.preparation=null;
  }
  prepareDashes(){
    if(this.mode!=="select"||!this.tab||!StudioGpu.enabled)return;
    const controller=new AbortController();
    const job={controller,click:null};
    const ready=CanvasHitTest.prepareDashes(this.tab.scene,controller.signal,()=>{
      if(this.preparation!==job||job.checkLayers)return false;
      this.recheckDashPick(job);
      return true;
    });
    if(!ready)return;
    this.preparation=job;
    ready.then(()=>{
      if(this.preparation!==job)return;
      this.preparation=null;
      // Geometry stays valid across layer edits. Reuse the completed batch,
      // then request only the newly visible strokes, if any.
      if(job.checkLayers)this.prepareDashes();
      this.recheckDashPick(job);
    },error=>{
      if(this.preparation!==job)return;
      this.preparation=null;
      if(error.name!=="AbortError")this.report("无法准备虚线点选："+error.message);
    });
  }
  recheckDashPick(job){
    const click=job.click;
    job.click=null;
    if(click&&this.selecting&&document.activeElement===this.stage)click();
    this.scheduleHover();
  }
  position(event){
    const box=this.stage.getBoundingClientRect();
    return [event.clientX-box.left,event.clientY-box.top];
  }
  touchPoints(touches){
    const [a,b]=touches;
    const box=this.stage.getBoundingClientRect();
    const point=touch=>[touch.clientX-box.left,touch.clientY-box.top];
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
    const x=(position[0]-camera.panX)/camera.zoom,y=(position[1]-camera.panY)/camera.zoom;
    const tolerance=3/camera.zoom;
    const read=onUnprepared=>{
      if(!under)return CanvasHitTest.at(scene,x,y,tolerance,onUnprepared);
      const hits=CanvasHitTest.stackAt(scene,x,y,tolerance,onUnprepared);
      if(!hits.length)return null;
      const index=hits.indexOf(LayerStack.forScene(scene).selected);
      return hits[(Math.max(0,index)+1)%hits.length];
    };
    if(!this.preparation)return read();
    const stack=LayerStack.forScene(scene),selection=stack.selected;
    const retry=click?()=>{
      if(stack.selected!==selection)return;
      const item=this.readTarget(read,retry);
      if(item!==undefined)this.select(item);
    }:null;
    return this.readTarget(read,retry);
  }
  readTarget(read,retry){
    if(!this.preparation)return read();
    let partial=false;
    const item=read(()=>{partial=true;});
    if(!partial)return item;
    // Reuse the original document point on the next completed batch if needed.
    if(retry)this.preparation.click=retry;
    return undefined;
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
    if(this.selecting){
      if(this.preparation)this.preparation.click=null;
      this.select(null);
      this.scheduleHover();
    }
  }
  down(event){
    if(!this.tab||(event.button!==0&&event.button!==1))return;
    event.preventDefault();
    if(this.preparation)this.preparation.click=null;
    this.forgetPointer();
    this.stage.focus({preventScroll:true});
    this.stage.setPointerCapture(event.pointerId);
    const position=this.position(event);
    this.pointers.set(event.pointerId,position);
    this.pendingPick=this.selecting&&event.button===0&&this.pointers.size===1;
    this.syncDrag();
  }
  move(event){
    const old=this.pointers.get(event.pointerId);
    if(!old){
      if(!this.pointers.size&&!event.buttons&&event.pointerType!=="touch"){
        this.rememberPointer(event);
        this.scheduleHover();
      }
      return;
    }
    const position=this.position(event);
    if(this.pendingPick){
      if(Math.hypot(position[0]-old[0],position[1]-old[1])<=4)return;
      this.pendingPick=false;
      this.syncDrag();
    }
    const dx=position[0]-old[0],dy=position[1]-old[1];
    if(!dx&&!dy)return;
    if(this.pointers.size===2){
      if(!this.touchPair)this.pinch??=new PinchGesture(this,...this.pointers.values());
      this.pointers.set(event.pointerId,position);
      if(!this.touchPair)this.pinch.move(...this.pointers.values());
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
    this.pointers.delete(event.pointerId);
    this.pendingPick=false;
    this.syncDrag();
    if(event.type==="pointerup"&&!this.pointers.size&&event.pointerType!=="touch")this.rememberPointer(event);
    if(released&&this.selecting){
      const dx=released[0]-last[0],dy=released[1]-last[1];
      if(Math.hypot(dx,dy)>4){this.pan(dx,dy);return;}
      const item=this.targetAt(released,event.altKey,true);
      if(item!==undefined)this.select(item);
      this.scheduleHover();
    }
  }
  resetPinch(){this.pinch=null;}
  syncDrag(){
    this.resetPinch();
    this.touchPair=null;
    this.stage.classList.toggle("dragging",this.dragging);
    this.interaction();
  }
  cancel(){
    if(this.preparation)this.preparation.click=null;
    this.forgetPointer();
    for(const id of this.pointers.keys()){
      if(this.stage.hasPointerCapture(id))this.stage.releasePointerCapture(id);
    }
    this.pointers.clear();
    this.pendingPick=false;
    this.syncDrag();
  }
}
