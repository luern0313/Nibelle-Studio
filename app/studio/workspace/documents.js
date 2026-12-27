"use strict";

// Only the current document has a mounted view. Other documents retain their
// camera, sidebar state and last overview until the scene itself is released.
class StudioDocuments {
  constructor({mount,unmount,releasePanels,probeSize}){
    this.mount=mount;
    this.unmount=unmount;
    this.releasePanels=releasePanels;
    this.probeSize=probeSize;
    this.tabs=[];
    this.active=null;
    this.activation=null;
    this.activeHold=null;
    this.lastOpenedAt=0;
  }
  add(scene,record,probe=null){
    const {name,bytes,source,handle,example}=record,id=record.id??crypto.randomUUID();
    const openedAt=record.openedAt??Math.max(Date.now(),this.lastOpenedAt+1);
    this.lastOpenedAt=Math.max(this.lastOpenedAt,openedAt);
    const tab={id,openedAt,scene,name,bytes,source,handle,example,camera:new StudioCamera(),
      panelState:{},reference:null,referenceRevision:0,reloading:false,probe,probeJob:null};
    this.tabs.push(tab);
    return tab;
  }
  find(id){return this.tabs.find(tab=>tab.id===id);}
  has(tab){return this.tabs.includes(tab);}
  neighbor(tab){
    const index=this.tabs.indexOf(tab);
    return this.tabs[index+1]??this.tabs[index-1]??null;
  }
  // Keep the current scene mounted while other drawings load in the background.
  holdActive(){
    let resume;
    this.activeHold=new Promise(resolve=>{resume=resolve;});
    return ()=>{this.activeHold=null;resume();};
  }
  async activate(tab){
    this.activation?.abort();
    if(tab===this.active)return true;
    // A lost device must not block switching or closing tabs. Recovery builds
    // an overview for whichever drawing is active when the new device is ready.
    if(tab&&!tab.probe&&StudioGpu.enabled&&!StudioGpu.lost){
      return this.updateProbe(tab,()=>this.show(tab),true);
    }
    if(this.activeHold)await this.activeHold;
    this.show(tab);
    return true;
  }
  show(tab){
    if(this.active)this.active.panelState=this.unmount(tab?.scene);
    this.active=tab;
    this.mount(tab);
  }
  async replace(tab,{scene,record,probe},canApply){
    if(this.active===tab&&this.activeHold)await this.activeHold;
    // The user may have started working while the new overview was rendering.
    if(!this.has(tab)||!canApply(tab)){
      this.releaseProbe(probe);
      StudioGpu.release(scene);
      return false;
    }
    const mounted=this.active===tab;
    if(mounted)this.unmount(scene);
    this.releaseScene(tab);
    Object.assign(tab,record,{scene,probe,panelState:{}});
    if(mounted)this.mount(tab);
    return true;
  }
  remove(tab){
    const index=this.tabs.indexOf(tab);
    if(index<0||tab===this.active)return false;
    this.tabs.splice(index,1);
    this.releaseScene(tab);
    if(tab.reference?.url)URL.revokeObjectURL(tab.reference.url);
    return true;
  }
  releaseScene(tab){
    tab.probeJob?.abort();
    this.clearProbe(tab);
    this.releasePanels(tab.scene);
    GpuCameraPreview.releaseScene(tab.scene);
    StudioGpu.release(tab.scene);
  }
  async read(file,handle){
    const source=await file.arrayBuffer();
    const scene=await StudioGpu.open(source,file.name);
    try{return {scene,record:{name:file.name,bytes:file.size,source,handle},probe:await this.makeProbe(scene)};}
    catch(error){StudioGpu.release(scene);throw error;}
  }
  async makeProbe(scene,signal){
    const {width,height}=this.probeSize();
    const minimum=Math.min(200/scene.width,140/scene.height);
    const scale=Math.max(minimum,Math.min(width/scene.width,height/scene.height));
    const image=document.createElement("canvas");
    image.width=Math.max(1,Math.ceil(scene.width*scale));
    image.height=Math.max(1,Math.ceil(scene.height*scale));
    const matrix=new DOMMatrix().scale(Math.min(image.width/scene.width,image.height/scene.height));
    const state=LayerStack.forScene(scene).renderState();
    try{
      const painted=await StudioGpu.paint(scene,image,matrix,state,null,{priority:"view",signal});
      if(!painted)throw new DOMException("概览任务已取消","AbortError");
      return {image,state};
    }catch(error){StudioGpu.releaseSurface(image);throw error;}
  }
  releaseProbe({image}){
    StudioGpu.releaseSurface(image);
    image.width=image.height=1;
  }
  clearProbe(tab){
    if(tab.probe)this.releaseProbe(tab.probe);
    tab.probe=null;
  }
  // Keep the old overview alive until the consumer has swapped its image.
  async updateProbe(tab,apply,activating=false){
    tab.probeJob?.abort();
    const job=tab.probeJob=new AbortController();
    if(activating)this.activation=job;
    try{
      const probe=await this.makeProbe(tab.scene,job.signal);
      if(activating&&this.activeHold)await this.activeHold;
      if(job.signal.aborted){this.releaseProbe(probe);return false;}
      const old=tab.probe;
      tab.probe=probe;
      try{apply(probe.image);}
      finally{if(old)this.releaseProbe(old);}
      return true;
    }catch(error){
      if(job.signal.aborted)return false;
      throw error;
    }finally{
      if(tab.probeJob===job)tab.probeJob=null;
      if(this.activation===job)this.activation=null;
    }
  }
  async refreshBackend(){
    const current=this.active;
    for(const tab of this.tabs){
      tab.probeJob?.abort();
      GpuCameraPreview.releaseScene(tab.scene);
      if(tab!==current)this.clearProbe(tab);
    }
    if(!current)return;
    try{
      await this.updateProbe(current,()=>{
        if(this.active===current)this.show(current);
      });
    }catch(error){
      // A background drawing can retry when selected. Its failed overview
      // does not mean the replacement device failed.
      if(this.active===current||StudioGpu.lost)throw error;
      this.clearProbe(current);
    }
  }
}
