"use strict";

function createStudioNavigator($,{current,ready,resizing,panBy,interaction,forgetPointer,requestProbe}){
  const nav=$("nav"),mini=$("mini"),stage=$("stage");
  let navScale=1,navLeft=0,navTop=0,navDirty=true,navDrag=null;
  let insetTop=0;
  const dpr=()=>window.devicePixelRatio||1;
  function probeSize(){return {width:nav.clientWidth*dpr(),height:nav.clientHeight*dpr()};}
  function invalidate(){
    navDirty=true;
    if(!current())mini.width=mini.height=1;
    else thumbnail();
  }
  function focusbox(w=stage.clientWidth,h=stage.clientHeight){
    if(!current()||$("aside").hidden)return;
    const {scene,camera:{zoom,panX,panY}}=current();
    const cap=(x,b)=>Math.max(0,Math.min(b,x));
    const left=cap(-panX/zoom,scene.width),right=cap((w-panX)/zoom,scene.width);
    const top=cap((insetTop-panY)/zoom,scene.height),bottom=cap((h-panY)/zoom,scene.height);
    const box=$("focusbox");
    // A zero-sized box still has a border. Only a real intersection can be grabbed.
    if(left>=right||top>=bottom){box.hidden=true;return;}
    if(box.hidden)box.hidden=false;
    const f=box.style;
    f.transform="translate("+ (navLeft+left*navScale)+"px,"+(navTop+top*navScale)+"px)";
    f.width=(right-left)*navScale+"px";f.height=(bottom-top)*navScale+"px";
  }
  function thumbnail(){
    if(!ready()||$("aside").hidden)return;
    const tab=current(),{scene}=tab;
    const nw=nav.clientWidth,nh=nav.clientHeight;
    navScale=Math.min(nw/scene.width,nh/scene.height);
    if(!navScale){finishNavigator();return;}
    const w=scene.width*navScale,h=scene.height*navScale,k=dpr();
    navLeft=(nw-w)/2;navTop=(nh-h)/2;
    mini.style.cssText="width:"+w+"px;height:"+h+"px;left:"+navLeft+"px;top:"+navTop+"px";
    focusbox();
    const pw=Math.max(1,Math.round(w*k)),ph=Math.max(1,Math.round(h*k));
    if(!navDirty&&(resizing()||(mini.width===pw&&mini.height===ph)))return;
    const probe=tab.probe?.image;
    if(!probe)return;
    if(!navDirty&&(pw>probe.width+1||ph>probe.height+1)){
      requestProbe(tab);
      return;
    }
    if(mini.width!==pw)mini.width=pw;
    if(mini.height!==ph)mini.height=ph;
    const ctx=mini.getContext("2d");ctx.clearRect(0,0,pw,ph);ctx.drawImage(probe,0,0,pw,ph);
    navDirty=false;
  }

  // Project into the scaled drawing, including the part outside the current view.
  function navigatorPoint(e){
    const b=mini.getBoundingClientRect(),{scene,camera}=current();
    const u=Math.max(0,Math.min(1,(e.clientX-b.left)/b.width));
    const v=Math.max(0,Math.min(1,(e.clientY-b.top)/b.height));
    return {x:u*scene.width*camera.zoom,y:v*scene.height*camera.zoom};
  }
  function locatePoint({x,y},grab){
    const {scene,camera}=current();
    if(grab){
      // A clipped view can start beyond the edge. Keep that position reachable
      // for the whole drag, even when the drawn border exceeds the viewport.
      const shift=(start,delta,length)=>{
        const min=Math.min(0,start),max=Math.max(length,start);
        return Math.max(min,Math.min(max,start+delta));
      };
      x=shift(grab.centerX,x-grab.x,scene.width*camera.zoom);
      y=shift(grab.centerY,y-grab.y,scene.height*camera.zoom);
    }
    camera.insetTop=insetTop;
    panBy(stage.clientWidth/2-x-camera.panX,camera.centerY(stage.clientHeight)-y-camera.panY);
  }
  mini.onpointerdown=e=>{
    if(!ready()||!e.isPrimary||e.button!==0||resizing()||navDrag)return;
    forgetPointer();
    const point=navigatorPoint(e),{camera}=current(),box=$("focusbox").getBoundingClientRect();
    const inside=e.clientX>=box.left&&e.clientX<box.right&&e.clientY>=box.top&&e.clientY<box.bottom;
    const grab=inside?{...point,centerX:stage.clientWidth/2-camera.panX,centerY:camera.centerY(stage.clientHeight,insetTop)-camera.panY}:null;
    navDrag={id:e.pointerId,x:e.clientX,y:e.clientY,grab,moving:false};
    mini.setPointerCapture(e.pointerId);
    if(!inside)locatePoint(point);
  };
  function moveNavigator(e){
    const drag=navDrag;
    if(drag?.id!==e.pointerId)return;
    if(!drag.moving){
      if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=(drag.grab?4:0)){
        if(e.type==="pointerup"&&drag.grab)locatePoint(navigatorPoint(e));
        return;
      }
      drag.moving=true;
      mini.classList.add("dragging");
      interaction();
    }
    locatePoint(navigatorPoint(e),drag.grab);
  }
  function finishNavigator(e){
    if(!navDrag||(e&&navDrag.id!==e.pointerId))return;
    if(e?.type==="pointerup")moveNavigator(e);
    const {id,moving}=navDrag;
    navDrag=null;
    if(mini.hasPointerCapture(id))mini.releasePointerCapture(id);
    if(moving){
      mini.classList.remove("dragging");
      interaction();
    }
  }
  mini.onpointermove=moveNavigator;
  mini.onpointerup=mini.onpointercancel=mini.onlostpointercapture=finishNavigator;
  new ResizeObserver(thumbnail).observe(nav);
  // The options bar covers part of the stage without resizing it.
  new ResizeObserver(([entry])=>{
    if(insetTop===entry.contentRect.height)return;
    finishNavigator();
    insetTop=entry.contentRect.height;
    focusbox();
  }).observe($("toolOptions"));
  return {focusbox,refresh:thumbnail,invalidate,probeSize,finish:finishNavigator,
    get captured(){return Boolean(navDrag);},get moving(){return Boolean(navDrag?.moving);}};
}
