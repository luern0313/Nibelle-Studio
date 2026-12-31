"use strict";

// Store each drawing's view in CSS pixels, including the device-aligned fit origin.
class StudioCamera {
  constructor(){
    this.zoom=1;
    this.panX=this.panY=0;
    this.insetTop=0;
    this.fitSize=null;
    this.fitMode=true;
  }
  // Button zoom follows the last fit or navigator target across tool switches.
  centerY(h,insetTop=this.insetTop){return (h+insetTop)/2;}
  needsFit(scene,w,h,k){
    const size=this.fitSize;
    return this.fitMode&&(!size||size.w!==w||size.h!==h||size.k!==k||
      size.sceneWidth!==scene.width||size.sceneHeight!==scene.height);
  }
  fitScale(scene,w,h){
    h=Math.max(1,h-this.insetTop);
    const pad=Math.min(16,w*.05,h*.05);
    return Math.max(.001,Math.min((w-pad*2)/scene.width,(h-pad*2)/scene.height));
  }
  fit(scene,w,h,insetTop=0,k=1){
    this.insetTop=insetTop;
    this.fitSize={w,h,k,sceneWidth:scene.width,sceneHeight:scene.height};
    this.zoom=this.fitScale(scene,w,h);
    // Align the fitted paper to device pixels. Interactive pans and zooms stay subpixel.
    const align=px=>Math.round(px*k)/k;
    this.panX=align((w-scene.width*this.zoom)/2);
    this.panY=align(this.centerY(h)-scene.height*this.zoom/2);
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
  documentPoint([x,y]){
    return [(x-this.panX)/this.zoom,(y-this.panY)/this.zoom];
  }
  static stageOrigin({left,top},k=window.devicePixelRatio||1){
    // Pointer events use CSS pixels, while the preview uses the same origin in device pixels.
    const pixelX=Math.round(left*k),pixelY=Math.round(top*k);
    return {left:pixelX/k,top:pixelY/k,pixelX,pixelY,k};
  }
  physical(rect,k,pixels){
    const origin=StudioCamera.stageOrigin(rect,k);
    const w=Math.round(rect.right*k)-origin.pixelX,h=Math.round(rect.bottom*k)-origin.pixelY;
    // Trust the measured box for rounding differences, but not a stale size or a different pixel grid.
    const deviceLayout=!!pixels&&Math.abs(pixels.inlineSize-w)<=1&&Math.abs(pixels.blockSize-h)<=1;
    return {
      w:Math.max(1,deviceLayout?pixels.inlineSize:w),
      h:Math.max(1,deviceLayout?pixels.blockSize:h),
      deviceLayout,
      offsetX:origin.left-rect.left,offsetY:origin.top-rect.top,
      s:this.zoom*k,x:this.panX*k,y:this.panY*k
    };
  }
}
