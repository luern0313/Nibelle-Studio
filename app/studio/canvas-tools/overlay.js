"use strict";

// The outer group follows the camera. The marker paths use CSS-pixel geometry;
// only a zoom change updates their positions within that group.
const CanvasOverlay=(()=>{
  const namespace="http://www.w3.org/2000/svg";
  const contourCache=new WeakMap();

  function element(parent,tag,attributes={}){
    const node=document.createElementNS(namespace,tag);
    for(const [key,value] of Object.entries(attributes))node.setAttribute(key,value);
    parent.append(node);
    return node;
  }
  function contours(node){
    if(!contourCache.has(node))contourCache.set(node,PathGeometry.anchors(PathGeometry.shape(node)));
    return contourCache.get(node);
  }
  function matrixValue(m){return `matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f})`;}
  function position(m,[x,y]){return [m.a*x+m.c*y+m.e,m.b*x+m.d*y+m.f];}
  function outlinePair(parent,item,m,line,halo){
    const d=PathGeometry.outlineFor(item.node);
    if(!d)return;
    const transform=matrixValue(m);
    element(parent,"path",{d,transform,class:halo});
    element(parent,"path",{d,transform,class:line});
  }
  function groupOutlines(parent,item,m){
    for(const child of item.children){
      if(!child.shown||Nibelle.opacity(child.node.a.opacity)===0)continue;
      const local=m.multiply(child.node.m);
      if(child.node.path)outlinePair(parent,child,local,"so-line so-faint","so-halo so-halo-thin");
      else groupOutlines(parent,child,local);
    }
  }
  function groupVisible(item){
    for(let p=item;p;p=p.parent)if(Nibelle.opacity(p.node.a.opacity)===0)return false;
    return item.shown;
  }
  function frame(parent,item,m){
    const {x,y,w,h}=item.node.bounds;
    element(parent,"polygon",{points:`${x},${y} ${x+w},${y} ${x+w},${y+h} ${x},${y+h}`,
      transform:matrixValue(m),class:"so-box"});
  }

  function direction(part,m){
    // Repeated endpoints or a cusp can have a zero derivative. Look along the
    // adjoining segment for a direction before discarding a whole contour.
    const samples=part.closed?[.55,.5,.6]:[1,.99,.5];
    for(let n=0;n<part.segments.length;n++){
      const i=part.closed?n:part.segments.length-1-n;
      const segment=part.segments[i];
      for(const t of samples){
        const [dx,dy]=PathGeometry.tangent(segment,t);
        const x=m.a*dx+m.c*dy,y=m.b*dx+m.d*dy,length=Math.hypot(x,y);
        if(!length)continue;
        const at=part.closed?PathGeometry.point(segment,t):segment.to;
        return {at:position(m,at),ux:x/length,uy:y/length,offset:part.closed?0:14};
      }
    }
  }
  function arrowPath({at,ux,uy,offset},zoom){
    const x=at[0]*zoom+offset*ux,y=at[1]*zoom+offset*uy;
    const bx=x-10*ux,by=y-10*uy;
    return `M${x},${y}L${bx-5*uy},${by+5*ux}L${bx+5*uy},${by-5*ux}Z`;
  }
  const square="m-3.5,-3.5h7v7h-7z";
  const circle=r=>`m${-r},0a${r},${r} 0 1 0 ${2*r},0a${r},${r} 0 1 0 ${-2*r},0z`;
  const smoothCircle=circle(3.8),controlCircle=circle(2.3);

  function markers(parent,parts,m){
    const controls=new Map(),links=[],arrows=[];
    const ordinary={corner:[],smooth:[]},starts={corner:[],smooth:[]};
    for(const part of parts){
      for(const [i,anchor] of part.anchors.entries()){
        const anchors=i===0?starts:ordinary;
        anchors[anchor.smooth?"smooth":"corner"].push(position(m,anchor.point));
        for(const control of [anchor.before,anchor.after]){
          if(!control)continue;
          links.push("M"+anchor.point+"L"+control);
          const key=control.join(",");
          if(!controls.has(key))controls.set(key,position(m,control));
        }
      }
      const arrow=direction(part,m);
      if(arrow)arrows.push(arrow);
    }
    if(links.length){
      const d=links.join(""),transform=matrixValue(m);
      element(parent,"path",{d,transform,class:"so-handle-halo"});
      element(parent,"path",{d,transform,class:"so-handle"});
    }
    // Each glyph is a complete, consistently wound subpath. Compound filling
    // preserves coincident symbols and stroking preserves overlapping boundaries.
    const group=element(parent,"g"),batches=[];
    function addPoints(points,cls,glyph){
      if(!points.length)return;
      const path=element(group,"path",{class:cls});
      batches.push(zoom=>path.setAttribute("d",points.map(([x,y])=>"M"+x*zoom+","+y*zoom+glyph).join("")));
    }
    addPoints([...controls.values()],"so-ctrl",controlCircle);
    addPoints(ordinary.corner,"so-anchor",square);
    addPoints(ordinary.smooth,"so-anchor",smoothCircle);
    addPoints(starts.corner,"so-anchor so-first",square);
    addPoints(starts.smooth,"so-anchor so-first",smoothCircle);
    if(arrows.length){
      const path=element(group,"path",{class:"so-arrow"});
      batches.push(zoom=>path.setAttribute("d",arrows.map(arrow=>arrowPath(arrow,zoom)).join("")));
    }
    return zoom=>{
      group.setAttribute("transform",`scale(${1/zoom})`);
      for(const resize of batches)resize(zoom);
    };
  }
  function drawSelection(parent,item,m){
    if(!item.node.path){
      if(groupVisible(item))groupOutlines(parent,item,m);
      frame(parent,item,m);
      return;
    }
    outlinePair(parent,item,m,"so-line","so-halo");
    return markers(parent,contours(item.node),m);
  }

  return class CanvasOverlay{
    constructor(svg){
      this.svg=svg;
      this.view=element(svg,"g");
      this.hoverLayer=element(this.view,"g");
      this.selectionLayer=element(this.view,"g");
      this.feedback=element(svg,"g",{class:"so-feedback",hidden:""});
      this.frames=element(this.feedback,"g");
      this.numbers=element(this.feedback,"g");
      this.scene=null;
      this.selected=null;
      this.hover=null;
    }
    drawFeedback(boxes,top){
      const numbered=boxes.length>1;
      const viewport=numbered?{w:this.svg.clientWidth,h:this.svg.clientHeight,top,radius:10,preview:true}:null;
      while(this.frames.childElementCount>boxes.length)this.frames.lastChild.remove();
      while(this.numbers.childElementCount>(numbered?boxes.length:0))this.numbers.lastChild.remove();
      // The boxes are in CSS pixels. Scale only the outlines, keeping numbers legible.
      boxes.forEach((box,i)=>{
        let frame=this.frames.children[i];
        if(!frame){
          frame=element(this.frames,"g");
          frame.style.setProperty("--so-blue",CanvasFeedback.color(i));
          element(frame,"rect",{width:1,height:1,class:"so-halo"});
          element(frame,"rect",{width:1,height:1,class:"so-line"});
        }
        const transform=`translate(${box.x} ${box.y}) scale(${box.width} ${box.height})`;
        if(frame.getAttribute("transform")!==transform)frame.setAttribute("transform",transform);
        if(!numbered)return;
        let number=this.numbers.children[i];
        if(!number){
          number=element(this.numbers,"g");
          element(number,"circle",{r:viewport.radius,fill:CanvasFeedback.color(i),stroke:"white","stroke-width":1.5});
          element(number,"text",{y:4,"text-anchor":"middle",fill:"white"}).textContent=i+1;
        }
        box.badge=CanvasFeedback.badgePosition(box,boxes,viewport);
        number.toggleAttribute("hidden",!box.badge);
        if(!box.badge)return;
        const position=`translate(${box.badge.x} ${box.badge.y})`;
        if(number.getAttribute("transform")!==position)number.setAttribute("transform",position);
      });
    }
    render(scene,selected,hover,camera,revision,boxes,top){
      const changed=scene!==this.scene;
      this.svg.toggleAttribute("hidden",!scene&&!boxes);
      this.feedback.toggleAttribute("hidden",!boxes);
      if(boxes)this.drawFeedback(boxes,top);
      else if(this.frames.childElementCount){
        this.frames.replaceChildren();this.numbers.replaceChildren();
      }
      if(!scene){selected=null;hover=null;}
      if(hover===selected)hover=null;
      const zoomChanged=scene&&this.zoom!==camera.zoom;
      if(scene&&(zoomChanged||this.panX!==camera.panX||this.panY!==camera.panY)){
        this.view.setAttribute("transform",`translate(${camera.panX} ${camera.panY}) scale(${camera.zoom})`);
        this.zoom=camera.zoom;this.panX=camera.panX;this.panY=camera.panY;
      }
      if(changed||this.hover!==hover){
        this.hoverLayer.replaceChildren();
        if(hover){
          this.hoverLayer.dataset.hover=hover.key;
          outlinePair(this.hoverLayer,hover,scene.fit.multiply(LayerModel.worldMatrix(hover)),"so-hover","so-halo so-hover-halo");
        }else delete this.hoverLayer.dataset.hover;
        this.hover=hover;
      }
      const groupChanged=selected&&!selected.node.path&&this.revision!==revision;
      if(changed||this.selected!==selected||groupChanged){
        const content=document.createDocumentFragment();
        this.resizeMarkers=null;
        if(selected){
          this.selectionLayer.dataset.selection=selected.key;
          this.resizeMarkers=drawSelection(content,selected,scene.fit.multiply(LayerModel.worldMatrix(selected)));
          this.resizeMarkers?.(this.zoom);
        }else delete this.selectionLayer.dataset.selection;
        this.selectionLayer.replaceChildren(content);
        this.selected=selected;
      }else if(zoomChanged)this.resizeMarkers?.(this.zoom);
      this.selectionLayer.classList.toggle("so-hidden",!!selected&&!selected.shown);
      this.scene=scene;
      this.revision=revision;
    }
  };
})();
