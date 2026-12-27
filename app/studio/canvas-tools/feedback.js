"use strict";

const CanvasFeedback=(()=>{
  // Undo sub-pixel roundoff before floor/ceil can grow a region by a pixel.
  function edge(value){
    const nearest=Math.round(value);
    return Math.abs(value-nearest)<1e-7?nearest:value;
  }
  // CLI regions are half-open rectangles in the rounded 1x output, even
  // when the SVG itself has fractional dimensions or an offset viewBox.
  function region(scene,camera,start,end){
    const [w,h]=Nibelle.outputSize(scene,1);
    const [ax,ay]=camera.documentPoint(start),[bx,by]=camera.documentPoint(end);
    const sx=w/scene.width,sy=h/scene.height;
    const l=Math.max(0,edge(Math.min(ax,bx)*sx)),r=Math.min(w,edge(Math.max(ax,bx)*sx));
    const t=Math.max(0,edge(Math.min(ay,by)*sy)),b=Math.min(h,edge(Math.max(ay,by)*sy));
    if(l>=r||t>=b)return null;
    const x=Math.floor(l),y=Math.floor(t);
    return {x,y,width:Math.ceil(r)-x,height:Math.ceil(b)-y};
  }
  function project(scene,camera,box){
    const [w,h]=Nibelle.outputSize(scene,1);
    const sx=scene.width*camera.zoom/w,sy=scene.height*camera.zoom/h;
    return {x:camera.panX+box.x*sx,y:camera.panY+box.y*sy,width:box.width*sx,height:box.height*sy};
  }
  function reference(tab){
    const image=tab.reference?.image;
    if(tab.referenceLoading||!image)return null;
    const [w,h]=Nibelle.outputSize(tab.scene,1);
    return image.naturalWidth===w&&image.naturalHeight===h?image:null;
  }

  // Only the context is clipped. The marked region and printed coordinates
  // always describe exactly the same part of the draft.
  function framing(scene,box){
    const [width,height]=Nibelle.outputSize(scene,1);
    const x=Math.max(0,box.x-64),y=Math.max(0,box.y-64);
    const cw=Math.min(width,box.x+box.width+64)-x,ch=Math.min(height,box.y+box.height+64)-y;
    const longest=Math.max(cw,ch);
    const scale=longest>1024?1024/longest:Math.max(1,Math.min(3,576/longest));
    const w=Math.max(1,Math.round(cw*scale)),h=Math.max(1,Math.round(ch*scale));
    // Small regions are sampled at 1x, then enlarged together with the reference.
    const pw=Math.min(w,cw),ph=Math.min(h,ch),sx=pw/cw,sy=ph/ch;
    const matrix=new DOMMatrix([sx*width/scene.width,0,0,sy*height/scene.height,-sx*x,-sy*y]);
    return {crop:{x,y,width:cw,height:ch},w,h,pw,ph,matrix};
  }

  const sans='"Microsoft YaHei","PingFang SC",sans-serif';
  const nameFont="26px "+sans;
  function layout(frame,box,paired,name,modified){
    const {crop,w,h}=frame,top=68;
    const gap=Math.max(box.width===crop.width?24:20,72-w);
    const width=Math.max(624,48+(paired?2*w+gap:w));
    const left=Math.floor((width-(paired?2*w+gap:w))/2);
    const right=paired?left+w+gap:left;
    const stacked=width<1160;
    const infoWidth=width-48-184-(stacked?0:570);
    const measure=createRenderCanvas(1,1).getContext("2d");
    measure.font=nameFont;
    const caption=modified?name+"  当前图层预览":name;
    const inline=measure.measureText(caption).width<=infoWidth-218;
    const lines=[];
    if(!inline){
      let line="";
      for(const char of caption){
        if(measure.measureText(line+char).width>infoWidth){lines.push(line);line="";}
        line+=char;
      }
      lines.push(line);
    }
    const footer=118+lines.length*36;
    const height=top+h+footer+(stacked?98:0);
    if(!Nibelle.fitsCanvas(width,height))throw Error("反馈截图尺寸过大。");
    return {width,height,left,right,top,font:26,w,h,crop,stacked,caption,lines,footer};
  }
  function mark(ctx,sheet,box,x){
    const {crop,top,w,h}=sheet,sx=w/crop.width,sy=h/crop.height;
    const l=x+(box.x-crop.x)*sx,t=top+(box.y-crop.y)*sy;
    const bw=box.width*sx,bh=box.height*sy;
    const length=Math.min(36,Math.max(5,Math.min(bw,bh)/3));
    ctx.strokeStyle="#d9dadd";ctx.lineWidth=1;
    ctx.strokeRect(x-.5,top-.5,w+1,h+1);
    ctx.beginPath();
    for(const dx of [-1,1])for(const dy of [-1,1]){
      const px=l+(dx>0?bw:0)+dx*6,py=t+(dy>0?bh:0)+dy*6;
      ctx.moveTo(px-dx*length,py);ctx.lineTo(px,py);ctx.lineTo(px,py-dy*length);
    }
    ctx.lineCap=ctx.lineJoin="round";
    ctx.strokeStyle="#fff";ctx.lineWidth=10;ctx.stroke();
    ctx.strokeStyle="#1064ec";ctx.lineWidth=5;ctx.stroke();
  }
  function annotate(ctx,sheet,box){
    const {top,h,width,left,right,stacked,lines,caption,footer}=sheet;
    if(left!==right)mark(ctx,sheet,box,left);
    mark(ctx,sheet,box,right);
    const y=top+h,tableX=stacked?(width-570)/2:width-594;
    const tableY=stacked?y+footer-20:y;
    const unitsX=stacked?width-116:tableX-92;
    ctx.textAlign="left";ctx.font="bold 29px "+sans;ctx.fillStyle="#202529";
    ctx.fillText("局部反馈截图",24,y+38);
    ctx.fillStyle="#54606c";ctx.font=nameFont;
    if(lines.length)lines.forEach((line,i)=>ctx.fillText(line,24,y+76+i*36));
    else{
      ctx.fillRect(219,y+25,1,26);
      ctx.fillText(caption,242,y+39);
    }
    ctx.font="23px "+sans;
    ctx.fillText("蓝框标出用户关注的区域",24,y+footer-37);
    ctx.textAlign="center";
    ctx.fillText("1× 全图坐标",unitsX,y+35);
    ctx.fillText("单位为像素",unitsX,y+80);
    ctx.fillStyle="#dedfe1";
    if(stacked)ctx.fillRect(24,tableY-2,width-48,1);
    else ctx.fillRect(tableX,y+24,1,66);
    const fields=[["左上角 X",box.x,90],["左上角 Y",box.y,254],["宽",box.width,404],["高",box.height,522]];
    for(const [title,value,offset] of fields){
      ctx.font="23px "+sans;ctx.fillStyle="#54606c";
      ctx.fillText(title,tableX+offset,tableY+35);
      ctx.font='bold 33px "Cascadia Mono",Consolas,monospace';ctx.fillStyle="#135fcc";
      ctx.fillText(String(value),tableX+offset,tableY+80,108);
    }
  }
  async function png(tab,box,signal){
    const {scene,name}=tab,stack=LayerStack.forScene(scene);
    const original=reference(tab),frame=framing(scene,box);
    const sheet=layout(frame,box,!!original,name,stack.modified);
    const drawing=await StudioGpu.renderBitmap(scene,frame.pw,frame.ph,frame.matrix,stack.renderState(),{signal});
    try{
      return await studioSheetPng(drawing,original,sheet,signal,ctx=>annotate(ctx,sheet,box));
    }finally{drawing.close();}
  }
  return {region,project,reference,png};
})();
