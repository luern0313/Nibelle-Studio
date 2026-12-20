"use strict";
// The resource descriptors and effective binding values come from the engine's inspect report.
class StudioShaderResources {
  constructor(scene){
    this.scene=scene;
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
  constructor(onChange,onMaskPreview,selectionChanged){
    const app={doc:null,commit:edit=>this.commit(edit),
      showMask:onMaskPreview,hideMask:()=>onMaskPreview(null),selectionChanged};
    super(document.getElementById("layerPanel"),app);
    this.onChange=onChange;
    this.cache=new WeakMap();
    this.tree.id="layerTree";this.scroll.id="layerScroll";
    for(const [selector,id] of [[".lp-roles","paintRoles"],[".lp-solo","soloLayer"],['[data-act="reset"]',"resetLayers"]])
      this.tools.el.querySelector(selector).id=id;
    this.tree.addEventListener("click",e=>{
      const row=e.target.closest(".lp-treeitem");
      if(row&&!e.target.closest("button"))row.focus({preventScroll:true});
    });
    document.addEventListener("scroll",UI.hideCard,true);
    document.addEventListener("pointerdown",UI.hideCard,true);
    window.addEventListener("resize",UI.hideCard);
  }
  open(scene,saved={}){
    this.close();
    let entry=this.cache.get(scene);
    if(entry?.thumbs.backendVersion!==StudioGpu.previewVersion){
      this.releaseScene(scene);
      const table=new StudioShaderResources(scene);
      entry={doc:PanelModel.open(scene,table),thumbs:new LayerThumbnails(scene)};
      this.cache.set(scene,entry);
    }
    this.app.doc=entry.doc;this.thumbnails=entry.thumbs;
    super.open(entry.doc,entry.thumbs,saved);
  }
  render(){
    this.thumbnails.slots.clear();
    super.render();
    this.syncThumbnails();
  }
  syncThumbnails(){
    if(!this.thumbnails)return;
    if(document.hidden||this.host.closest("[hidden]")){
      this.cancelInteraction();this.thumbnails.disconnect();return;
    }
    this.thumbnails.connect();
  }
  close(){
    this.thumbnails?.disconnect();this.thumbnails?.slots.clear();this.thumbnails=null;
    super.close();
    cancelAnimationFrame(this.ctxFrame);this.ctxFrame=0;
    this.app.doc=null;this.keep=null;this.searchFolds.clear();
    this.findBar.hidden=this.soloBar.hidden=this.context.hidden=true;
    for(const button of this.tools.el.querySelectorAll("[aria-pressed=true]"))button.setAttribute("aria-pressed","false");
    this.tools.el.querySelector(".lp-roles").replaceChildren();
    this.tools.el.querySelector(".lp-solo").disabled=this.tools.el.querySelector('[data-act="reset"]').disabled=true;
  }
  releaseScene(scene){
    const entry=this.cache.get(scene);
    if(!entry)return;
    if(this.doc===entry.doc)this.close();
    entry.doc.table.dispose();entry.thumbs.dispose();this.cache.delete(scene);
  }
  commit(edit){
    if(!edit)return;
    this.thumbnails.invalidate(edit.thumbnails);
    this.refresh(edit);this.onChange(edit);
  }
}
