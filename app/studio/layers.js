"use strict";
// The resource descriptors and effective binding values come from the engine's inspect report.
class StudioShaderResources {
  constructor(scene){
    this.scene=scene;
    this.version=StudioGpu.previewVersion;
    this.previews=new Map();
  }
  instance(id){
    const resources=this.scene.resources,instance=resources[id]?.attributes;
    if(!instance)return null;
    const lookup=ref=>ref&&resources[ref.slice(1)];
    const program=lookup(instance.program)?.attributes;
    const layout=lookup(program?.params),guide=lookup(instance.guide)?.attributes;
    return {fn:program?.fn,specs:new Map((layout?.params??[]).map(p=>[p.name,p])),
      explicit:new Set(Object.keys(resources[id].sets??{})),guide:guide&&{d:guide.d,label:guide["aria-label"]}};
  }
  // A use previews its own inputs; a resource without one address, such as a brush's
  // texture, previews the resource itself.
  preview(d,width,height){
    if(!this.scene)return null;
    const key=JSON.stringify([d.address?"use":"resource",d.address||d.resource,width,height]);
    let job=this.previews.get(key);
    if(!job){
      const draw=d.address?StudioGpu.bindingPreview(this.scene,d.address,width,height):StudioGpu.resourcePreview(this.scene,d.resource,width,height);
      job=draw.catch(error=>{
        this.previews.delete(key);
        throw error;
      });
      this.previews.set(key,job);
    }
    return job;
  }
  dispose(){
    this.scene=null;
    for(const job of this.previews.values())job.then(bitmap=>bitmap.close(),()=>{});
    this.previews.clear();
  }
}

class LayerPanel extends LayerTree {
  constructor({commit,showMask,selectionChanged,copyLayerReference}){
    super(document.getElementById("layerPanel"),document.getElementById("layerMenu"),{
      commit,showMask,hideMask:()=>showMask(null),selectionChanged,copyLayerReference
    });
    this.cache=new WeakMap();
    this.tree.id="layerTree";this.scroll.id="layerScroll";
    for(const [selector,id] of [[".lp-roles","paintRoles"],[".lp-solo","soloLayer"],['[data-act="reset"]',"resetLayers"]])
      this.tools.el.querySelector(selector).id=id;
    this.tree.addEventListener("click",e=>{
      const row=e.target.closest(".lp-treeitem");
      if(row&&!e.target.closest("button"))row.focus({preventScroll:true});
    });
    const dismiss=e=>{
      UI.hideCard(e);
      if(e.type!=="pointerdown"||!this.menu.contains(e.target))this.closeMenu();
    };
    document.addEventListener("scroll",dismiss,true);
    document.addEventListener("pointerdown",dismiss,true);
    window.addEventListener("resize",dismiss);
  }
  open(scene,doc,saved){
    this.close();
    let thumbnails=this.cache.get(scene);
    if(thumbnails?.backendVersion!==StudioGpu.previewVersion){
      thumbnails?.dispose();
      thumbnails=new LayerThumbnails(scene,this.scroll);
      this.cache.set(scene,thumbnails);
    }
    super.open(doc,thumbnails,saved);
  }
  render(){
    this.thumbnails.resetSlots();
    super.render();
    this.syncThumbnails();
  }
  syncThumbnails(){
    if(!this.thumbnails)return;
    this.setVisible(!document.hidden&&!this.host.closest("[hidden]"));
    if(this.shown)this.thumbnails.connect();
    else{this.cancelInteraction();this.suspend();}
  }
  setPaused(paused){this.thumbnails?.setPaused(paused);}
  suspend(){this.thumbnails?.disconnect();}
  close(){
    this.thumbnails?.close();
    super.close();
    this.keep=null;this.searchFolds.clear();
    this.findBar.hidden=this.soloBar.hidden=this.context.hidden=true;
    for(const button of this.tools.el.querySelectorAll("[aria-pressed=true]"))button.setAttribute("aria-pressed","false");
    this.tools.el.querySelector(".lp-roles").replaceChildren();
    this.tools.el.querySelector(".lp-solo").disabled=this.tools.el.querySelector('[data-act="reset"]').disabled=true;
  }
  releaseScene(scene){
    if(this.doc?.scene===scene)this.close();
    this.cache.get(scene)?.dispose();
    this.cache.delete(scene);
  }
  applyEdit(edit){
    this.thumbnails.invalidate(edit.thumbnails);
    this.refresh(edit);
  }
}
