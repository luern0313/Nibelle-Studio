"use strict";
// Camera coordinates and cache extents are in physical pixels. The document remains the Nibelle scene.
const CameraPreview=(()=>{
  // Wheel factors and their reciprocals can leave a few ULPs after a round trip.
  function sameScale(a,b){return Math.abs(a-b)<=8*Number.EPSILON*Math.max(a,b);}
  function showLayer(host,surface,v){
    host.hidden=!surface;
    if(!surface)return;
    const scale=sameScale(v.s,surface.s)?1:v.s/surface.s;
    const x=scale===1?Math.round(v.x-surface.x):v.x-scale*surface.x;
    const y=scale===1?Math.round(v.y-surface.y):v.y-scale*surface.y;
    surface.image.style.transform="matrix("+[scale,0,0,scale,x,y].join(",")+")";
    return {x,y,w:scale*surface.w,h:scale*surface.h};
  }
  function showLayers(container,base,detail,v,kx,ky){
    const {w,h,offsetX=0,offsetY=0}=v;
    const style=container.style;
    style.width=w+"px";style.height=h+"px";
    if(v.deviceLayout){
      // Lay out clips at device resolution and keep their common origin on one compositing layer.
      style.zoom=kx;style.left=offsetX/kx+"px";style.top=offsetY/ky+"px";
      style.transform="";style.willChange="transform";
    }else{
      style.zoom=style.left=style.top=style.willChange="";
      style.transform="matrix("+[kx,0,0,ky,offsetX,offsetY].join(",")+")";
    }
    showLayer(container.firstElementChild,base,v);
    const box=showLayer(container.lastElementChild,detail,v);
    if(!box)return null;
    // While zooming, keep only whole pixels inside the rescaled detail.
    const x=Math.max(0,Math.ceil(box.x)),y=Math.max(0,Math.ceil(box.y));
    const r=Math.min(w,Math.floor(box.x+box.w)),b=Math.min(h,Math.floor(box.y+box.h));
    return x<r&&y<b?{x,y,w:r-x,h:b-y}:null;
  }
  function showMotion(container,base,detail,v,kx,ky){
    const back=container.firstElementChild,front=container.lastElementChild;
    const box=showLayers(container,base,detail,v,kx,ky);
    if(base&&detail){
      // Cut the same whole-device-pixel rectangle out of the overview that the patch occupies.
      if(!box){front.hidden=true;back.style.clipPath="";return}
      const {x:l,y:t}=box,r=l+box.w,d=t+box.h;
      const pt=(x,y)=>x+"px "+y+"px";
      const hole=[pt(l,t),pt(r,t),pt(r,d),pt(l,d),pt(l,t)].join(",");
      back.style.clipPath="polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,"+hole+")";
      front.style.clipPath="inset("+t+"px "+(v.w-r)+"px "+(v.h-d)+"px "+l+"px)";
    }else{back.style.clipPath="";front.style.clipPath=""}
  }
  function clipRects(rects){
    // The rectangles have disjoint interiors. Cut on the same physical pixel on both sides.
    const path=rects.map(r=>"M"+r.x+" "+r.y+"H"+(r.x+r.w)+"V"+(r.y+r.h)+"H"+r.x+"Z").join("");
    return 'path("'+path+'")';
  }
  function showTiles(container,host,base,detail,level,v,kx,ky,other=null){
    if(!level||!level.tiles.size&&!other?.tiles.size||CameraPreview.sameCamera(v,detail)){
      host.hidden=true;
      showMotion(container,base,detail,v,kx,ky);return;
    }
    const screen={x:0,y:0,w:v.w,h:v.h};
    const back=container.firstElementChild,front=container.lastElementChild;
    const detailBox=showLayers(container,base,detail,v,kx,ky);
    const preferDetail=detail&&sameScale(detail.s,v.s), mounted=new Set(),tileRects=[];
    // Use the other lattice as a motion preview only where the preferred one has no pixels.
    for(const grid of other?[level,other]:[level]){
      // Snap each phase's placement once so filtering cannot reach transparent pixels beyond its clip.
      const dx=Math.round(v.x-grid.px),dy=Math.round(v.y-grid.py),above=RasterRect.merge(tileRects.slice());
      if(preferDetail&&detailBox)above.push(detailBox);
      for(const {tile} of grid.cells(grid.viewport(v))){
        if(!tile)continue;
        const parts=[];
        for(const r of tile.valid){
          const piece=RasterRect.intersect(screen,{x:r.x+dx,y:r.y+dy,w:r.w,h:r.h});
          if(!piece)continue;
          let uncovered=[piece];
          for(const top of above){
            uncovered=uncovered.flatMap(p=>RasterRect.subtract(p,top));
            if(!uncovered.length)break;
          }
          parts.push(...uncovered);
        }
        if(!parts.length)continue;
        tileRects.push(...parts);
        if(!tile.host){
          tile.host=document.createElement("div");tile.host.className="cached-pixels";
          tile.host.append(tile.image);
        }
        if(tile.host.parentElement!==host)host.append(tile.host);
        mounted.add(tile.host);
        const {x,y}=tile.bounds;
        tile.image.style.transform="translate("+(x+dx)+"px,"+(y+dy)+"px)";
        tile.host.style.clipPath=clipRects(parts);
        CameraTileCache.touch(tile);
      }
    }
    for(const child of Array.from(host.children))if(!mounted.has(child))child.remove();
    host.hidden=!mounted.size;
    const occupied=RasterRect.merge(tileRects);
    let visibleDetail=detailBox?[detailBox]:[];
    if(!preferDetail)for(const r of occupied)visibleDetail=visibleDetail.flatMap(p=>RasterRect.subtract(p,r));
    front.hidden=!visibleDetail.length;
    if(!front.hidden)front.style.clipPath=clipRects(visibleDetail);
    let overview=[screen];
    for(const r of [...occupied,...visibleDetail])overview=overview.flatMap(p=>RasterRect.subtract(p,r));
    back.hidden=!overview.length;
    back.style.clipPath=back.hidden?"":clipRects(RasterRect.merge(overview));
  }
  return class CameraPreview{
    static sameScale(a,b){return sameScale(a,b);}
    static sameCamera(a,b){return !!a&&!!b&&a.w===b.w&&a.h===b.h&&a.x===b.x&&a.y===b.y&&sameScale(a.s,b.s);}
    static overview(scene,image){
      return {image,s:Math.min(image.width/scene.width,image.height/scene.height),w:image.width,h:image.height,x:0,y:0};
    }
    static showMotion(...args){showMotion(...args)}
    static showTiles(...args){showTiles(...args)}
  };
})();
