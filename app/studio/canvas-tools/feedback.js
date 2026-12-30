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

  const colors=["#125fd1","#b7480f","#7745c6","#087968","#b52d64"];
  function color(index){return colors[index%colors.length];}

  // A shared crop never changes the individual 1x targets or their order.
  function framing(scene,boxes){
    const [width,height]=Nibelle.outputSize(scene,1);
    let x=width,y=height,right=0,bottom=0;
    for(const box of boxes){
      x=Math.min(x,box.x);y=Math.min(y,box.y);
      right=Math.max(right,box.x+box.width);bottom=Math.max(bottom,box.y+box.height);
    }
    x=Math.max(0,x-64);y=Math.max(0,y-64);
    const cw=Math.min(width,right+64)-x,ch=Math.min(height,bottom+64)-y;
    const longest=Math.max(cw,ch);
    const scale=longest>1024?1024/longest:Math.max(1,Math.min(3,576/longest));
    const w=Math.max(1,Math.round(cw*scale)),h=Math.max(1,Math.round(ch*scale));
    return {crop:{scene,x,y,width:cw,height:ch},w,h};
  }

  function intersects(box,left,top,right,bottom){
    return right>box.x&&left<box.x+box.width&&bottom>box.y&&top<box.y+box.height;
  }

  const badgeRadius=14;
  function badgePosition(box,marks,{w,h,top=0,radius=badgeRadius,preview=false}){
    const r=radius+2,offset=radius-2;
    if(!intersects(box,0,top,w,h))return null;
    let fallback=null;
    function available(x,y){
      if(x<r||x>w-r||y<top+r||y>h-r)return false;
      if(marks.some(m=>m.badge&&Math.hypot(x-m.badge.x,y-m.badge.y)<2*r))return false;
      if(!marks.some(m=>m!==box&&intersects(m,x-r,y-r,x+r,y+r)))return true;
      // Only the live preview may fall back to overlapping another target.
      if(preview)fallback??={x,y};
      return false;
    }
    const side=box.y+box.height/2>(h+top)/2?1:-1;
    for(const [dx,dy] of [[-1,side],[1,-side],[-1,-side],[1,side]]){
      if(box.corners&&!box.corners.some(c=>c.dx===dx&&c.dy===dy))continue;
      const x=box.x+(dx>0?box.width:0)+dx*offset,y=box.y+(dy>0?box.height:0)+dy*offset;
      if(available(x,y))return {x,y};
    }
    if(!preview)return null;

    // After zooming, all four corners may be outside the stage. Use the
    // visible edges, reserving room for the toolbar and earlier numbers.
    const clampX=x=>Math.max(r,Math.min(w-r,x)),clampY=y=>Math.max(top+r,Math.min(h-r,y));
    const left=clampX(box.x-offset),right=clampX(box.x+box.width+offset);
    const upper=clampY(box.y-offset),lower=clampY(box.y+box.height+offset);
    // Only search beyond the visible edges if there is no nearby slot at all.
    for(let d=0;d<=Math.max(w,h);d+=2*r){
      if(fallback&&d>Math.max(right-left,lower-upper))break;
      for(const [x,y] of [[left+d,upper],[right-d,lower],[left,lower-d],[right,upper+d]]){
        if(fallback&&(x<left||x>right||y<upper||y>lower))continue;
        if(available(x,y))return {x,y};
      }
    }
    return fallback;
  }

  // The white backing is the widest stroke. Check both arms of each L
  // against the other targets in the final image's pixel coordinates.
  const cornerOffset=3;
  function visibleCorners(box,marks){
    const length=Math.min(24,Math.max(4,Math.min(box.width,box.height)/3));
    const corners=[],r=cornerOffset;
    for(const dx of [-1,1])for(const dy of [-1,1]){
      const x=box.x+(dx>0?box.width:0)+dx*r,y=box.y+(dy>0?box.height:0)+dy*r;
      const endX=x-dx*length,endY=y-dy*length;
      if(marks.some(m=>m!==box&&(
        intersects(m,Math.min(x,endX)-r,y-r,Math.max(x,endX)+r,y+r)||
        intersects(m,x-r,Math.min(y,endY)-r,x+r,Math.max(y,endY)+r))))continue;
      corners.push({x,y,endX,endY,dx,dy});
    }
    return corners;
  }

  function rowsFor(scene,regions){
    const numbered=regions.length>1;
    const targets=regions.map((box,index)=>{
      const {w,h,crop}=framing(scene,[box]);
      const short=Math.min(box.width*w/crop.width,box.height*h/crop.height);
      return {...box,index,minSide:Math.min(32,short/2)};
    });
    function row(boxes){
      const {crop,w,h}=framing(scene,boxes),sx=w/crop.width,sy=h/crop.height;
      const marks=boxes.map(b=>({index:b.index,x:(b.x-crop.x)*sx,y:(b.y-crop.y)*sy,
        width:b.width*sx,height:b.height*sy}));
      if(marks.some((m,i)=>Math.min(m.width,m.height)<boxes[i].minSide))return null;
      for(const mark of marks){
        mark.corners=visibleCorners(mark,marks);
        // Keep ordinary overlaps together when three corners still show the full extent.
        if(mark.corners.length<3)return null;
        if(!numbered)continue;
        mark.badge=badgePosition(mark,marks,{w,h});
        // A lone edge-to-edge target can put its number beside the column title.
        if(!mark.badge&&boxes.length>1)return null;
      }
      return {boxes,crop,w,h,marks};
    }
    const shared=row(targets);
    if(shared)return [shared];
    // Only split if the common view would hide a detail or its number.
    const rows=[];
    for(const target of targets){
      let i=0;
      for(;i<rows.length;i++){
        const combined=row([...rows[i].boxes,target]);
        if(combined){rows[i]=combined;break;}
      }
      if(i===rows.length)rows.push(row([target]));
    }
    return rows;
  }

  const sans='"Microsoft YaHei","PingFang SC",sans-serif';
  const nameFont="19px "+sans,numberFont='bold 23px "Cascadia Mono",Consolas,monospace';
  const fields=[["X","x"],["Y","y"],["宽","width"],["高","height"]];
  const padding=12,header=38,footer=68,lineHeight=34;
  function layout(rows,regions,paired,name,modified){
    const measure=createRenderCanvas(1,1).getContext("2d");
    measure.font=numberFont;
    const numbered=regions.length>1,lead=numbered?60:12;
    let cell=46;
    for(const box of regions)for(const [,key] of fields){
      cell=Math.max(cell,Math.ceil(measure.measureText(box[key]).width)+6);
    }
    const minGroup=lead+4*cell,minInfo=212;
    let inner=minInfo+minGroup,top=0;
    for(const row of rows){
      const gap=paired?Math.max(12,132-row.w):0;
      row.span=paired?row.w*2+gap:row.w;
      inner=Math.max(inner,row.span);
      row.titleY=top+header/2;
      row.top=top+header;row.font=20;
      top=row.top+row.h;
    }
    const width=inner+2*padding;
    for(const row of rows){
      row.left=Math.floor((width-row.span)/2);
      row.right=row.left+row.span-row.w;
    }
    const columns=Math.min(regions.length,Math.floor((inner-minInfo)/minGroup));
    const group=Math.min(Math.max(320,minGroup),(inner-minInfo)/columns);
    const info=inner-columns*group;
    measure.font=nameFont;
    const preview="当前图层预览";
    const lines=[];
    let inline=modified?name+"  "+preview:name;
    if(measure.measureText(inline).width>info-110){
      inline=name;
      if(measure.measureText(name).width>info-110){
        inline="";
        let line="";
        for(const ch of name){
          if(measure.measureText(line+ch).width>info-12){lines.push(line);line="";}
          line+=ch;
        }
        lines.push(line);
      }
      if(modified)lines.push(preview);
    }
    const extraRows=Math.ceil(regions.length/columns)-1;
    const height=top+footer+Math.max(lines.length*25,extraRows*lineHeight);
    if(!Nibelle.fitsCanvas(width,height))throw Error("反馈截图尺寸过大，请减少选框后重试。");
    return {width,height,top,inline,lines,info,columns,group,lead,numbered,extraRows};
  }

  function badge(ctx,index,x,y){
    ctx.beginPath();
    ctx.arc(x,y,badgeRadius,0,Math.PI*2);
    ctx.strokeStyle="#fff";ctx.lineWidth=4;ctx.stroke();
    ctx.fillStyle=color(index);ctx.fill();
    ctx.font="bold 18px "+sans;ctx.textAlign="center";ctx.fillStyle="#fff";
    ctx.fillText(index+1,x,y,23);
  }
  function corners(ctx,box,x,y){
    ctx.beginPath();
    for(const c of box.corners){
      ctx.moveTo(x+c.endX,y+c.y);ctx.lineTo(x+c.x,y+c.y);ctx.lineTo(x+c.x,y+c.endY);
    }
    ctx.lineCap=ctx.lineJoin="round";
    ctx.strokeStyle="#fff";ctx.lineWidth=2*cornerOffset;ctx.stroke();
    ctx.strokeStyle=color(box.index);ctx.lineWidth=3;ctx.stroke();
  }
  function annotateRow(ctx,{left,right,top,w,h,marks,titleY},numbered){
    function mark(x){
      ctx.strokeStyle="#d9dadd";ctx.lineWidth=1;
      ctx.strokeRect(x-.5,top-.5,w+1,h+1);
      for(const box of marks)corners(ctx,box,x,top);
      if(numbered)for(const box of marks){
        const point=box.badge;
        if(point)badge(ctx,box.index,x+point.x,top+point.y);
        else badge(ctx,box.index,x+w/2-44,titleY);
      }
    }
    if(left!==right)mark(left);
    mark(right);
  }
  function annotateFooter(ctx,sheet,regions){
    const {top,info,group,columns,lead,inline,lines,numbered,extraRows}=sheet;
    const ink="#202a36",muted="#516172";
    ctx.textAlign="left";ctx.font="bold 20px "+sans;ctx.fillStyle=ink;
    ctx.fillText("局部反馈",padding,top+20);
    ctx.fillStyle=muted;ctx.font=nameFont;
    if(inline)ctx.fillText(inline,padding+98,top+20);
    lines.forEach((line,i)=>ctx.fillText(line,padding,top+46+i*25));
    ctx.font="17px "+sans;
    ctx.fillText("1× 全图坐标 (px)",padding,top+47+lines.length*25);
    ctx.textAlign="center";
    regions.forEach((box,i)=>{
      const x=padding+info+i%columns*group,y=top+Math.floor(i/columns)*lineHeight;
      if(i<columns){
        ctx.fillStyle="#d5dbe3";ctx.fillRect(Math.round(x),top+14,1,40+extraRows*lineHeight);
      }
      if(numbered)badge(ctx,i,x+33,y+(extraRows?45:34));
      fields.forEach(([title,key],j)=>{
        const cx=x+lead+(j+.5)*(group-lead)/4;
        if(i<columns){
          ctx.font="16px "+sans;ctx.fillStyle=muted;ctx.fillText(title,cx,top+18);
        }
        ctx.font=numberFont;ctx.fillStyle=ink;ctx.fillText(box[key],cx,y+45);
      });
    });
  }
  async function png(tab,regions,original,signal){
    const {scene,name}=tab,stack=LayerStack.forScene(scene),state=stack.renderState();
    const rows=rowsFor(scene,regions),sheet=layout(rows,regions,!!original,name,stack.modified);
    const [width,height]=Nibelle.outputSize(scene,1);
    return studioSheetPng(sheet,signal,async ctx=>{
      for(const row of rows){
        signal.throwIfAborted();
        // Sample small crops at 1x and enlarge both columns together.
        const {crop,w,h}=row,pw=Math.min(w,crop.width),ph=Math.min(h,crop.height);
        const sx=pw/crop.width,sy=ph/crop.height;
        const matrix=new DOMMatrix([sx*width/scene.width,0,0,sy*height/scene.height,-sx*crop.x,-sy*crop.y]);
        const drawing=await StudioGpu.renderBitmap(scene,pw,ph,matrix,state,{signal});
        try{
          signal.throwIfAborted();
          drawSheetRow(ctx,drawing,original,row);
          annotateRow(ctx,row,sheet.numbered);
        }finally{drawing.close();}
      }
      annotateFooter(ctx,sheet,regions);
    },"无法生成反馈截图。");
  }
  return {region,project,color,badgePosition,png};
})();
