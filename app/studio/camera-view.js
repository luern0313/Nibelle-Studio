"use strict";

class GpuCameraPreview {
  constructor(scene,redraw,probe,onError){
    this.scene=scene;this.redraw=redraw;this.onError=onError;
    this.motion=document.getElementById("motion");
    this.back=this.motion.firstElementChild;this.front=this.motion.lastElementChild;
    this.tileHost=document.createElement("div");this.tileHost.hidden=true;
    this.motion.insertBefore(this.tileHost,this.front);
    this.state=LayerStack.forScene(scene).renderState();
    this.cache=CameraTileCache.document(scene,this.state,StudioGpu.previewVersion);
    this.setProbe(probe);
    this.camera=null;this.detail=null;this.direction=null;this.job=null;
    this.settled=false;this.dragging=false;this.covered=false;this.disposed=false;this.publishOnRelease=false;
    this.invalidated=false;this.lastDamage=null;
    this.staleDetail=null;this.damage=null;this.patch=null;
    this.settleTimer=0;this.prefetchTimer=0;
    this.failed=null;
    // Older Window-only WebGPU implementations can still blit resident pixels with HTML canvas.
    this.offscreen=typeof OffscreenCanvas==="function"&&typeof OffscreenCanvas.prototype.transferToImageBitmap==="function"&&
      Boolean(new OffscreenCanvas(1,1).getContext("2d"));
  }
  static releaseScene(scene){CameraTileCache.release(scene);}
  setProbe(image){
    this.probe=CameraPreview.overview(this.scene,image);this.back.replaceChildren(image);
  }
  cancelJob(){
    this.job?.controller.abort();this.job=null;
  }
  cancelRefinement(){
    clearTimeout(this.settleTimer);clearTimeout(this.prefetchTimer);
    this.settleTimer=this.prefetchTimer=0;this.settled=false;this.cancelJob();
  }
  interrupt(){
    this.cancelRefinement();
    this.publishOnRelease=false;
    // A wheel event at the zoom limit can leave the camera mathematically unchanged.
    this.scheduleSettle();
  }
  scheduleSettle(){
    clearTimeout(this.settleTimer);this.settled=false;
    if(this.dragging||this.covered||this.disposed||this.invalidated)return;
    this.settleTimer=setTimeout(()=>{this.settleTimer=0;this.settled=true;this.redraw();},90);
  }
  setDragging(value){
    if(this.dragging===value)return;
    this.dragging=value;this.publishOnRelease=!value;
    if(value)this.cancelRefinement();
    else this.scheduleSettle();
    this.redraw();
  }
  setCovered(value){
    if(this.covered===value)return;
    this.covered=value;this.cancelRefinement();
    if(!value)this.scheduleSettle();
    this.redraw();
  }
  invalidate(damage){
    this.cancelRefinement();
    this.failed=null;
    if(!this.invalidated)this.staleDetail=this.detail;
    this.invalidated=true;this.damage=Nibelle.mergeDamage(this.damage,damage);
    this.detail=null;this.patch=null;
    this.state=LayerStack.forScene(this.scene).renderState();this.cache.state=this.state;
    for(const level of this.cache.levels.flatMap(primary=>primary.alternate?[primary,primary.alternate]:[primary])){
      let affected=null;
      if(damage&&!this.scene.hasShaders){
        const m=level.matrix({x:0,y:0}).multiply(this.scene.fit);
        const [l,t,r,b]=Nibelle.box(m,damage.x,damage.y,damage.w,damage.h);
        const x=Math.floor(l)-3,y=Math.floor(t)-3;
        affected={x,y,w:Math.ceil(r)+3-x,h:Math.ceil(b)+3-y};
      }
      level.invalidate(affected);
    }
  }
  compose(image,camera,damage,kx,ky){
    if(!this.invalidated)this.invalidate(damage);
    this.setProbe(image);
    const old=this.staleDetail;
    if(old&&!this.scene.hasShaders&&CameraPreview.sameCamera(old,camera)){
      const m=this.viewMatrix(camera);
      const r=Nibelle.damageRect(this.scene,m,camera.w,camera.h,this.damage);
      if(r){
        if(r.w&&r.h)this.patch={rect:r,base:old};
        else this.detail=old;
      }
    }
    this.staleDetail=null;this.damage=null;this.invalidated=false;
    if(!this.covered)this.showCommitted(this.detail,camera,kx,ky);
    this.scheduleSettle();this.redraw();return image;
  }
  showCommitted(detail,camera,kx,ky){
    this.tileHost.hidden=true;
    CameraPreview.showMotion(this.motion,this.probe,detail,camera,kx,ky);
    this.motion.hidden=false;
  }
  viewMatrix(v){return new DOMMatrix([v.s,0,0,v.s,v.x,v.y]);}
  updateCamera(v,level){
    const old=this.camera;
    if(CameraPreview.sameCamera(old,v))return;
    this.failed=null;
    clearTimeout(this.prefetchTimer);this.prefetchTimer=0;
    if(old&&CameraPreview.sameScale(old.s,v.s)){
      const dx=old.x-v.x,dy=old.y-v.y;
      if(dx||dy)this.direction=Math.abs(dx)>=Math.abs(dy)?{x:Math.sign(dx),y:0}:{x:0,y:Math.sign(dy)};
    }else this.direction=null;
    if(this.job){
      const j=this.job;
      // During a pan, let a useful foreground strip finish for the newer viewport.
      if(!level||j.level!==level||j.priority==="prefetch"||!j.rect||
        !RasterRect.intersect(j.rect,level.viewport(v)))this.cancelJob();
    }
    this.camera={...v};this.scheduleSettle();
  }
  display(view,v,bitmap,ms,damage=null){
    if(view.width!==v.w)view.width=v.w;
    if(view.height!==v.h)view.height=v.h;
    if(this.offscreen)view.getContext("bitmaprenderer").transferFromImageBitmap(bitmap);
    else{
      const ctx=view.getContext("2d");
      ctx.clearRect(0,0,v.w,v.h);ctx.drawImage(bitmap,0,0);bitmap.close?.();
    }
    this.detail={...v,image:view,ms};
    this.lastDamage=damage;
  }
  staging(v){return this.offscreen?new OffscreenCanvas(v.w,v.h):createRenderCanvas(v.w,v.h);}
  // Only finished GPU bitmaps enter this blit. Transparent cache pixels replace older pixels.
  fromCache(view,v,level){
    const staging=this.staging(v);
    level.compose(staging.getContext("2d"),level.viewport(v));
    this.display(view,v,this.offscreen?staging.transferToImageBitmap():staging,0);
  }
  request(level,view,v,rect,kind){
    const patch=kind==="patch"?this.patch:null;
    const region=patch?patch.rect:rect;
    const w=region?.w??v.w,h=region?.h??v.h;
    let matrix=this.viewMatrix(v);
    if(patch)matrix=new DOMMatrix().translate(-region.x,-region.y).multiply(matrix);
    else if(region)matrix=level.matrix(region);
    const priority=kind==="prefetch"?"prefetch":"view";
    const controller=new AbortController(),job={controller,level,rect,priority};
    this.job=job;
    const started=performance.now();
    StudioGpu.renderBitmap(this.scene,w,h,matrix,this.state,{signal:controller.signal,priority})
      .then(image=>{
        try{
          if(controller.signal.aborted||this.disposed||this.job!==job)return;
          const current=CameraPreview.sameCamera(v,this.camera);
          const pinned=level.viewport(this.camera);
          if(patch){
            if(!current||this.patch!==patch)return;
            const staging=this.staging(v),ctx=staging.getContext("2d");
            ctx.drawImage(patch.base.image,0,0);ctx.clearRect(region.x,region.y,w,h);ctx.drawImage(image,region.x,region.y);
            if(level.aligned(v)&&level.fits(pinned)){
              const origin=level.viewport(v);
              level.store(image,{x:origin.x+region.x,y:origin.y+region.y,w,h},pinned);
            }
            this.display(view,v,this.offscreen?staging.transferToImageBitmap():staging,performance.now()-started,region);
            this.patch=null;
          }else if(region){
            level.store(image,region,pinned);
          }else{
            // Register a new subpixel phase only after a foreground refinement really finishes.
            const destination=current&&!this.dragging&&this.settled?level.primary.rememberPhase(this.scene,v):level;
            const full=destination.viewport(v);
            if(destination.aligned(v)&&destination.fits(full))destination.store(image,full,destination.viewport(this.camera));
            if(current&&!this.dragging){
              this.display(view,v,image,performance.now()-started);
              image=null;
            }
          }
        }finally{image?.close();}
      }).catch(error=>{
        if(controller.signal.aborted||this.disposed||error?.name==="AbortError")return;
        this.failed={...v};
        if(priority==="prefetch"&&!StudioGpu.lost){console.warn("无法预绘视口邻区",error);return;}
        if(this.onError)this.onError(error);else this.error=error;
      }).finally(()=>{
        if(this.job===job){
          this.job=null;
          if(!this.disposed&&(!this.failed||this.error))this.redraw();
        }
      });
  }
  schedulePrefetch(view,v,level){
    if(this.prefetchTimer||this.job||!this.settled||this.covered||this.dragging||document.hidden||
      StudioGpu.prefetchEnabled===false||CameraPreview.sameCamera(this.failed,v))return;
    this.prefetchTimer=setTimeout(()=>{
      this.prefetchTimer=0;
      if(this.disposed||this.covered||this.invalidated||this.dragging||this.job||
        !CameraPreview.sameCamera(this.camera,v)||document.hidden)return;
      const viewport=level.viewport(v),bounds=level.bounds,area=RasterRect.area(bounds);
      const canComplete=area*4-level.bytes<=CameraTileCache.limit-CameraTileCache.bytes&&
        area-level.filled<=v.w*v.h;
      let region;
      if(canComplete)region=bounds;
      else if(this.direction){
        const {x,y}=this.direction,side=CameraTileCache.side;
        region=x?{x:x>0?viewport.x+viewport.w:viewport.x-side,y:viewport.y,w:side,h:viewport.h}
          :{x:viewport.x,y:y>0?viewport.y+viewport.h:viewport.y-side,w:viewport.w,h:side};
      }
      if(!region||!level.fits(viewport,region))return;
      const gap=this.largestGap(level.missing(region));
      if(!gap)return;
      // Bound one background submission. Neighboring pieces still share a render plan.
      const side=CameraTileCache.side;
      const r={...gap,w:Math.min(gap.w,side*2),h:Math.min(gap.h,side*2)};
      this.request(level,view,v,r,"prefetch");
    },260);
  }
  largestGap(gaps){
    return gaps.reduce((best,r)=>!best||RasterRect.area(r)>RasterRect.area(best)?r:best,null);
  }
  draw(view,v,kx,ky){
    if(this.error){const e=this.error;this.error=null;throw e;}
    let primary=this.cache.levels.find(l=>CameraPreview.sameScale(l.s,v.s));
    let level=primary?.forCamera(v);
    this.updateCamera(v,level);
    if(this.invalidated){
      // While the replacement is in flight, move the previous version as one image.
      if(!this.covered)this.showCommitted(this.staleDetail,v,kx,ky);
      return {exact:false,ms:0};
    }
    let exact=CameraPreview.sameCamera(this.detail,v);
    if(!this.covered&&!exact&&!this.job&&!CameraPreview.sameCamera(this.failed,v)){
      if(this.settled){
        primary=CameraTileCache.activate(this.cache,this.scene,v);
        level=primary.forCamera(v);
      }
      if(this.patch&&!CameraPreview.sameCamera(this.patch.base,v))this.patch=null;
      if(level){
        const viewport=level.viewport(v),visible=RasterRect.intersect(viewport,level.bounds);
        const oversized=!level.fits(viewport);
        if(this.patch&&this.settled)this.request(level,view,v,null,"patch");
        else if(this.settled&&visible&&(!level.aligned(v)||!level.tiles.size||oversized)){
          this.request(level,view,v,null,"full");
        }else if(!oversized&&(level.tiles.size||this.settled)){
          const gap=this.largestGap(level.missing(viewport));
          if(gap&&this.settled&&RasterRect.area(gap)===visible.w*visible.h)this.request(level,view,v,null,"full");
          else if(gap)this.request(level,view,v,gap,"region");
          else if(this.settled||this.publishOnRelease&&level.aligned(v)){this.fromCache(view,v,level);exact=true;}
        }
      }
    }
    if(exact){this.publishOnRelease=false;if(level)this.schedulePrefetch(view,v,level);}
    if(!this.covered){
      const other=level===primary?primary?.alternate:primary;
      CameraPreview.showTiles(this.motion,this.tileHost,this.probe,this.detail,level,v,kx,ky,other);
      this.motion.hidden=false;
    }
    return {exact,ms:this.detail?.ms??0};
  }
  dispose(){
    this.disposed=true;this.cancelRefinement();
    this.tileHost.remove();this.back.replaceChildren();
    const view=this.front.querySelector("#view");
    if(view){StudioGpu.releaseSurface(view);view.width=view.height=1;}
    this.motion.hidden=true;
  }
}
