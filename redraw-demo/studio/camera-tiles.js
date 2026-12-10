"use strict";

// Rectangles in a level use a single physical-pixel lattice fixed to the drawing.
const RasterRect = {
  intersect(a,b){
    const x=Math.max(a.x,b.x),y=Math.max(a.y,b.y);
    const w=Math.min(a.x+a.w,b.x+b.w)-x,h=Math.min(a.y+a.h,b.y+b.h)-y;
    return w>0&&h>0?{x,y,w,h}:null;
  },
  subtract(a,b){
    const i=this.intersect(a,b);
    if(!i)return [a];
    return [
      {x:a.x,y:a.y,w:a.w,h:i.y-a.y},
      {x:a.x,y:i.y+i.h,w:a.w,h:a.y+a.h-i.y-i.h},
      {x:a.x,y:i.y,w:i.x-a.x,h:i.h},
      {x:i.x+i.w,y:i.y,w:a.x+a.w-i.x-i.w,h:i.h}
    ].filter(r=>r.w>0&&r.h>0);
  },
  merge(rects){
    // Merge horizontal runs, then vertical runs. This also joins strips across tile boundaries.
    function join(list,axis,other,size,breadth){
      list.sort((a,b)=>a[other]-b[other]||a[breadth]-b[breadth]||a[axis]-b[axis]);
      const result=[];
      for(const rect of list){
        const last=result.at(-1);
        if(last&&last[other]===rect[other]&&last[breadth]===rect[breadth]&&last[axis]+last[size]===rect[axis])last[size]+=rect[size];
        else result.push({...rect});
      }
      return result;
    }
    return join(join(rects,"x","y","w","h"),"y","x","h","w");
  },
  area(r){return r.w*r.h;}
};

class CameraTileCache {
  static side=512;
  static limit=64*1024*1024;
  static bytes=0;
  static lru=new Set();
  static documents=new WeakMap();
  static touch(tile){
    this.lru.delete(tile);this.lru.add(tile);
  }
  static drop(tile){
    tile.level.tiles.delete(tile.key);
    if(this.lru.delete(tile))this.bytes-=tile.bytes;
    tile.image.width=tile.image.height=1;
    tile.host?.remove();
  }
  static release(scene){
    const doc=this.documents.get(scene);
    if(!doc)return;
    for(const level of doc.levels)level.clear();
    this.documents.delete(scene);
  }
  static document(scene,state,version){
    let doc=this.documents.get(scene);
    if(doc&&(doc.state!==state||doc.version!==version)){this.release(scene);doc=null;}
    if(!doc){doc={state,version,levels:[]};this.documents.set(scene,doc);}
    return doc;
  }
  static activate(doc,scene,camera){
    let level=doc.levels.find(l=>CameraPreview.sameScale(l.s,camera.s));
    // Preserve the previous zoom's main lattice; only the active zoom needs an alternate phase.
    if(doc.levels[0]&&doc.levels[0]!==level)doc.levels[0].forgetAlternate();
    doc.levels=doc.levels.filter(l=>l!==level);
    level??=new CameraTileCache(scene,camera);
    doc.levels.unshift(level);
    while(doc.levels.length>2)doc.levels.pop().clear();
    return level;
  }
  constructor(scene,camera,primary=null){
    this.s=camera.s;
    this.primary=primary??this;this.alternate=null;
    this.px=camera.x-Math.floor(camera.x);this.py=camera.y-Math.floor(camera.y);
    this.bounds={x:0,y:0,w:Math.ceil(scene.width*this.s+this.px),h:Math.ceil(scene.height*this.s+this.py)};
    this.tiles=new Map();
  }
  get bytes(){let size=0;for(const tile of this.tiles.values())size+=tile.bytes;return size;}
  get filled(){let area=0;for(const tile of this.tiles.values())for(const r of tile.valid)area+=r.w*r.h;return area;}
  clear(){for(const tile of this.tiles.values())CameraTileCache.drop(tile);this.forgetAlternate();}
  forgetAlternate(){this.alternate?.clear();this.alternate=null;}
  forCamera(v){return this.aligned(v)||!this.alternate?this:this.alternate;}
  rememberPhase(scene,v){
    if(this.aligned(v))return this;
    if(!this.alternate?.aligned(v)){
      this.forgetAlternate();
      this.alternate=new CameraTileCache(scene,v,this);
    }
    return this.alternate;
  }
  aligned(v){
    const integral=x=>Math.abs(x-Math.round(x))<1e-7;
    return CameraPreview.sameScale(this.s,v.s)&&integral(v.x-this.px)&&integral(v.y-this.py);
  }
  viewport(v){
    const x=this.px-v.x,y=this.py-v.y;
    const left=Math.floor(x+1e-7),top=Math.floor(y+1e-7);
    return {x:left,y:top,w:Math.ceil(x+v.w-1e-7)-left,h:Math.ceil(y+v.h-1e-7)-top};
  }
  matrix(r){return new DOMMatrix([this.s,0,0,this.s,this.px-r.x,this.py-r.y]);}
  allocation(region){
    const r=RasterRect.intersect(region,this.bounds);
    if(!r)return null;
    const side=CameraTileCache.side;
    const x=Math.floor(r.x/side)*side,y=Math.floor(r.y/side)*side;
    return {x,y,w:Math.min(this.bounds.w,Math.ceil((r.x+r.w)/side)*side)-x,
      h:Math.min(this.bounds.h,Math.ceil((r.y+r.h)/side)*side)-y};
  }
  fits(first,second=null){
    const a=this.allocation(first),b=second&&this.allocation(second);
    const overlap=a&&b&&RasterRect.intersect(a,b);
    const pixels=r=>r?r.w*r.h:0;
    return 4*(pixels(a)+pixels(b)-pixels(overlap))<=CameraTileCache.limit;
  }
  *cells(region){
    const r=RasterRect.intersect(region,this.bounds);
    if(!r)return;
    const side=CameraTileCache.side;
    for(let y=Math.floor(r.y/side)*side;y<r.y+r.h;y+=side){
      for(let x=Math.floor(r.x/side)*side;x<r.x+r.w;x+=side){
        const bounds={x,y,w:Math.min(side,this.bounds.w-x),h:Math.min(side,this.bounds.h-y)};
        const key=x+","+y;
        yield {key,bounds,part:RasterRect.intersect(bounds,r),tile:this.tiles.get(key)};
      }
    }
  }
  missing(region){
    const gaps=[];
    for(const {part,tile} of this.cells(region)){
      let pieces=[part];
      if(tile)for(const r of tile.valid){
        pieces=pieces.flatMap(p=>RasterRect.subtract(p,r));
        if(!pieces.length)break;
      }
      gaps.push(...pieces);
    }
    return RasterRect.merge(gaps);
  }
  invalidate(region){
    if(!region){this.clear();return;}
    for(const tile of Array.from(this.tiles.values())){
      if(!RasterRect.intersect(tile.bounds,region))continue;
      tile.valid=RasterRect.merge(tile.valid.flatMap(r=>RasterRect.subtract(r,region)));
      if(!tile.valid.length)CameraTileCache.drop(tile);
    }
  }
  allocate(key,bounds,pinned){
    const store=CameraTileCache,bytes=bounds.w*bounds.h*4;
    for(const victim of store.lru){
      if(store.bytes+bytes<=store.limit)break;
      if(pinned&&victim.level===this&&RasterRect.intersect(victim.bounds,pinned))continue;
      store.drop(victim);
    }
    if(store.bytes+bytes>store.limit)return null;
    const image=createRenderCanvas(bounds.w,bounds.h);
    const tile={level:this,key,bounds,bytes,image,valid:[],ctx:image.getContext("2d"),host:null};
    this.tiles.set(key,tile);store.bytes+=bytes;store.touch(tile);
    return tile;
  }
  store(image,region,pinned){
    for(const cell of this.cells(region)){
      const tile=cell.tile??this.allocate(cell.key,cell.bounds,pinned);
      if(!tile)continue;
      const r=cell.part,dx=r.x-cell.bounds.x,dy=r.y-cell.bounds.y;
      // Only composite finished GPU pixels; all artwork rasterization happens in the renderer.
      tile.ctx.clearRect(dx,dy,r.w,r.h);
      tile.ctx.drawImage(image,r.x-region.x,r.y-region.y,r.w,r.h,dx,dy,r.w,r.h);
      tile.valid=RasterRect.merge([...tile.valid.flatMap(v=>RasterRect.subtract(v,r)),r]);
      CameraTileCache.touch(tile);
    }
  }
  compose(ctx,viewport){
    for(const {part,tile} of this.cells(viewport)){
      if(!tile)continue;
      for(const r of tile.valid){
        const cut=RasterRect.intersect(part,r);
        if(cut)ctx.drawImage(tile.image,cut.x-tile.bounds.x,cut.y-tile.bounds.y,cut.w,cut.h,
          cut.x-viewport.x,cut.y-viewport.y,cut.w,cut.h);
      }
      CameraTileCache.touch(tile);
    }
  }
}
