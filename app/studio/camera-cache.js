"use strict";
// Camera coordinates and cache extents are in physical pixels. The document remains the Nibelle scene.
const CameraPreview=(()=>{
  // Wheel factors and their reciprocals can leave a few ULPs after a round trip.
  function sameScale(a,b){return Math.abs(a-b)<=8*Number.EPSILON*Math.max(a,b);}
  function bounds(camera,surface){
    const r=camera.s/surface.s;
    return {x:camera.x-r*surface.x,y:camera.y-r*surface.y,w:r*surface.w,h:r*surface.h};
  }
  function showLayer(host,surface,v,kx,ky){
    host.hidden=!surface;
    if(!surface)return;
    const canvas=surface.image;
    const box=bounds(v,surface),scale=v.s/surface.s;
    canvas.style.transform="matrix("+[scale*kx,0,0,scale*ky,box.x*kx,box.y*ky].join(",")+")";
  }
  function showMotion(container,base,detail,v,kx,ky){
    const back=container.firstElementChild,front=container.lastElementChild;
    showLayer(back,base,v,kx,ky);
    showLayer(front,detail,v,kx,ky);
    if(base&&detail){
      // Cut the same whole-device-pixel rectangle out of the overview that the patch occupies.
      const b=bounds(v,detail);
      const clamp=(n,max)=>Math.min(max,Math.max(0,n));
      const l=clamp(Math.ceil(b.x),v.w)*kx,t=clamp(Math.ceil(b.y),v.h)*ky;
      const r=clamp(Math.floor(b.x+b.w),v.w)*kx,d=clamp(Math.floor(b.y+b.h),v.h)*ky;
      if(l>=r||t>=d){front.hidden=true;back.style.clipPath="";return}
      const pt=(x,y)=>x+"px "+y+"px";
      const hole=[pt(l,t),pt(r,t),pt(r,d),pt(l,d),pt(l,t)].join(",");
      back.style.clipPath="polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,"+hole+")";
      front.style.clipPath="inset("+t+"px "+(v.w*kx-r)+"px "+(v.h*ky-d)+"px "+l+"px)";
    }else{back.style.clipPath="";front.style.clipPath=""}
  }
  function clipRects(rects,kx,ky){
    // The rectangles have disjoint interiors. Cut on the same physical pixel on both sides.
    const path=rects.map(r=>"M"+r.x*kx+" "+r.y*ky+"H"+(r.x+r.w)*kx+"V"+(r.y+r.h)*ky+"H"+r.x*kx+"Z").join("");
    return 'path("'+path+'")';
  }
  function showTiles(container,host,base,detail,level,v,kx,ky,other=null){
    if(!level||!level.tiles.size&&!other?.tiles.size||CameraPreview.sameCamera(v,detail)){
      host.hidden=true;
      showMotion(container,base,detail,v,kx,ky);return;
    }
    const screen={x:0,y:0,w:v.w,h:v.h};
    const back=container.firstElementChild,front=container.lastElementChild;
    showLayer(back,base,v,kx,ky);
    showLayer(front,detail,v,kx,ky);
    const round=r=>{
      const x=Math.round(r.x),y=Math.round(r.y);
      return RasterRect.intersect(screen,{x,y,w:Math.round(r.x+r.w)-x,h:Math.round(r.y+r.h)-y});
    };
    const detailBox=detail&&round(bounds(v,detail));
    const preferDetail=detail&&sameScale(detail.s,v.s), mounted=new Set(),tileRects=[];
    // Use the other lattice as a motion preview only where the preferred one has no pixels.
    for(const grid of other?[level,other]:[level]){
      const dx=v.x-grid.px,dy=v.y-grid.py,above=RasterRect.merge(tileRects.slice());
      if(preferDetail&&detailBox)above.push(detailBox);
      for(const {tile} of grid.cells(grid.viewport(v))){
        if(!tile)continue;
        const parts=[];
        for(const r of tile.valid){
          const piece=round({x:r.x+dx,y:r.y+dy,w:r.w,h:r.h});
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
        tile.image.style.transform="matrix("+[kx,0,0,ky,(x+dx)*kx,(y+dy)*ky].join(",")+")";
        tile.host.style.clipPath=clipRects(parts,kx,ky);
        CameraTileCache.touch(tile);
      }
    }
    for(const child of Array.from(host.children))if(!mounted.has(child))child.remove();
    host.hidden=!mounted.size;
    const occupied=RasterRect.merge(tileRects);
    let visibleDetail=detailBox?[detailBox]:[];
    if(!preferDetail)for(const r of occupied)visibleDetail=visibleDetail.flatMap(p=>RasterRect.subtract(p,r));
    front.hidden=!visibleDetail.length;
    if(!front.hidden)front.style.clipPath=clipRects(visibleDetail,kx,ky);
    let overview=[screen];
    for(const r of [...occupied,...visibleDetail])overview=overview.flatMap(p=>RasterRect.subtract(p,r));
    back.hidden=!overview.length;
    back.style.clipPath=back.hidden?"":clipRects(RasterRect.merge(overview),kx,ky);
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
