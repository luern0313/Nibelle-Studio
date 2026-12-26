"use strict";

class LayerThumbnails {
  constructor(scene,scroll){
    this.scene=scene;
    this.fit=Nibelle.fitMatrix(scene,scene.width,scene.height);
    this.backendVersion=StudioGpu.previewVersion;
    this.images=new Map();
    this.slots=new Map();

    this.pending=new Set();
    this.connected=false;
    this.drawing=null;
    this.scheduled=false;
    this.paused=false;
    this.nearby=new Set();
    this.itemForSlot=new WeakMap();
    this.observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const item=this.itemForSlot.get(entry.target);
        if(!this.connected||!item)continue;
        if(entry.isIntersecting){
          this.nearby.add(item);
          for(const kind of this.slots.get(item).keys()){
            if(!this.images.get(item)?.has(kind)){this.pending.add(item);break;}
          }
        }else{this.nearby.delete(item);this.pending.delete(item);}
      }
      this.schedule();
    },{root:scroll,rootMargin:"96px 0px"});
  }

  slot(item,{kind="content",css}){
    const slot=document.createElement("span");
    slot.className="layer-image";
    slot.style.width=slot.style.height=css+"px";
    let kinds=this.slots.get(item);
    if(!kinds)this.slots.set(item,kinds=new Map());
    kinds.set(kind,slot);this.showSlot(item,this.get(item,kind),kind);
    return slot;
  }
  showSlot(item,image,kind){
    const slot=this.slots.get(item)?.get(kind);
    if(slot)slot.replaceChildren(...(image?[image]:[]));
  }
  connect(){
    if(this.connected)return;
    // A filtered or folded row may have disappeared during the rebuild.
    if(this.drawing&&!this.slots.has(this.drawing))this.cancelDrawing();
    this.connected=true;
    for(const [item,slots] of this.slots){
      // An adjustment layer has a fixed icon. Its first preview can be its mask.
      const slot=slots.values().next().value;
      this.itemForSlot.set(slot,item);this.observer.observe(slot);
    }
    this.schedule();
  }

  unobserve(){
    if(!this.connected)return;
    this.connected=false;
    this.observer.disconnect();this.itemForSlot=new WeakMap();
    this.nearby.clear();this.pending.clear();
  }

  cancelDrawing(){
    this.drawing=null;this.request?.abort();
  }

  disconnect(){
    this.unobserve();
    this.cancelDrawing();
  }

  // A synchronous rebuild can keep painting. showSlot looks up the replacement row.
  resetSlots(){
    this.unobserve();
    this.slots.clear();
  }

  close(){
    this.resetSlots();
    this.cancelDrawing();
  }

  dispose(){
    this.close();
    this.images.clear();
  }

  get(item,kind="content"){return this.images.get(item)?.get(kind)}

  invalidate(items){
    for(const item of items){
      const cache=this.images.get(item);
      cache?.delete("content");
      if(this.scene.hasShaders){cache?.delete("mask");cache?.delete("alphaTo");}
      if(this.drawing===item)this.cancelDrawing();
      if(this.connected&&this.nearby.has(item))this.pending.add(item);
    }
    this.schedule();
  }

  setPaused(paused){
    if(this.paused===paused)return;
    this.paused=paused;
    if(paused&&this.drawing){
      if(this.nearby.has(this.drawing))this.pending.add(this.drawing);
      this.cancelDrawing();
    }
    if(!paused)this.schedule();
  }

  schedule(){
    if(this.paused||this.scheduled||!this.connected||!this.pending.size)return;
    this.scheduled=true;
    const run=()=>this.batch();
    if(globalThis.scheduler?.postTask)scheduler.postTask(run,{priority:"background"});
    else setTimeout(run,0);
  }

  async batch(){
    const until=performance.now()+6;
    try{
      while(!this.paused&&this.connected&&this.pending.size){
        const item=this.pending.values().next().value;
        this.pending.delete(item);this.drawing=item;this.request=new AbortController();
        let cache=this.images.get(item);
        if(!cache){cache=new Map();this.images.set(item,cache);}
        for(const kind of this.slots.get(item)?.keys()??[]){
          if(this.drawing!==item)break;
          if(cache.has(kind)||!this.slots.get(item)?.has(kind))continue;
          let image;
          try{image=await this.make(item,kind)}
          catch(error){if(error.name!=="AbortError")console.warn("无法生成图层预览",item.name,kind,error);continue}
          if(this.drawing!==item)break;
          cache.set(kind,image);
          this.showSlot(item,image,kind);
        }
        if(performance.now()>=until)break;
      }
    }finally{
      this.drawing=null;this.request=null;this.scheduled=false;this.schedule();
    }
  }

  async make(item,kind="content"){
    const matrix=this.fit.multiply(LayerModel.worldMatrix(item));
    const b=item.node.paintBounds;
    let [left,top,right,bottom]=Nibelle.box(matrix,b.x,b.y,b.w,b.h);
    if(!(right>left&&bottom>top)){
      if(kind==="content")return "";
      // An empty group can still reference a mask in document coordinates.
      [left,top,right,bottom]=[0,0,this.scene.width,this.scene.height];
    }
    const width=right-left,height=bottom-top;
    const size=48,scale=(size-8)/Math.max(width,height);
    const view=new DOMMatrix().translate((size-width*scale)/2,(size-height*scale)/2).scale(scale).translate(-left,-top);
    const stack=LayerStack.forScene(this.scene);
    const state=kind==="content"?stack.renderState(item):stack.coverageState(item,kind);
    const bitmap=await StudioGpu.renderBitmap(this.scene,size,size,view,state,{priority:"thumbnail",signal:this.request?.signal});
    if(this.drawing!==item||!this.connected){bitmap.close();return "";}
    const result=createRenderCanvas(size,size);
    result.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    return result;
  }
}
