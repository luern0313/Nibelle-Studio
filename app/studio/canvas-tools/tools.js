"use strict";

// Pointer positions and the click threshold are in CSS pixels. Only picking crosses
// into document coordinates; panning and the SVG overlay share the Studio camera.
class CanvasTools {
  constructor(stage,toolbar,overlay,{select,pan,zoom,interaction,available,report}){
    this.stage=stage;
    this.toolbar=toolbar;
    this.overlay=overlay;
    this.select=select;
    this.pan=pan;
    this.zoom=zoom;
    this.interaction=interaction;
    this.available=available;
    this.report=report;
    this.preparation=null;
    this.mode="pan";
    this.tab=null;
    this.pointers=new Map();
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
    stage.addEventListener("wheel",event=>{
      if(!this.tab)return;
      event.preventDefault();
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
    this.pointers.set(event.pointerId,position);
    let dx=position[0]-old[0],dy=position[1]-old[1];
    if(this.pointers.size===2){
      const other=[...this.pointers.entries()].find(([id])=>id!==event.pointerId)[1];
      const distance=p=>Math.hypot(p[0]-other[0],p[1]-other[1]);
      const before=distance(old);
      if(before>1)this.zoom(this.tab.camera.zoom*distance(position)/before,(old[0]+other[0])/2,(old[1]+other[1])/2);
      dx/=2;dy/=2;
    }
    this.pan(dx,dy);
  }
  finish(event){
    const last=this.pointers.get(event.pointerId);
    if(!last)return;
    // A tap can cross the drag threshold on release. Established pans and pinches
    // have already applied their movement in pointermove.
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
  syncDrag(){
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
