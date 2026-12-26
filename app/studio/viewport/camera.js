"use strict";

// Stored per drawing in CSS pixels. Only the renderer uses physical pixels.
class StudioCamera {
  constructor(){
    this.zoom=1;
    this.panX=this.panY=0;
    this.fitMode=true;
  }
  fitScale(scene,w,h){
    const pad=Math.min(47,w*.05,h*.08);
    return Math.max(.001,Math.min((w-pad*2)/scene.width,(h-pad*2)/scene.height));
  }
  fit(scene,w,h){
    this.zoom=this.fitScale(scene,w,h);
    this.panX=(w-scene.width*this.zoom)/2;
    this.panY=(h-scene.height*this.zoom)/2;
    this.fitMode=true;
  }
  range(scene,w,h,k){
    // Preserve fit and the scale at the start of this input after a resize.
    const fit=this.fitScale(scene,w,h);
    return {min:Math.min(.01/k,fit,this.zoom),max:Math.max(32/k,fit,this.zoom)};
  }
  transform({scale=null,x,y,range,dx=0,dy=0}){
    const next=scale===null?this.zoom:Math.max(range.min,Math.min(range.max,scale));
    const scaled=!CameraPreview.sameScale(next,this.zoom);
    if(!scaled&&!dx&&!dy)return false;
    // Zoom around the previous midpoint, then translate it to the new one.
    if(scaled){
      const ratio=next/this.zoom;
      this.panX=x-(x-this.panX)*ratio;
      this.panY=y-(y-this.panY)*ratio;
      this.zoom=next;
    }
    this.panX+=dx;this.panY+=dy;
    this.fitMode=false;
    return true;
  }
  physical(w,h,k){
    return {w:Math.max(1,Math.round(w*k)),h:Math.max(1,Math.round(h*k)),s:this.zoom*k,x:this.panX*k,y:this.panY*k};
  }
}
