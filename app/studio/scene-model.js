"use strict";
function createRenderCanvas(width,height){
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  return canvas;
}
const Nibelle=(()=>{
  function opacity(value="1"){
    return Math.min(1,Math.max(0,parseFloat(value)/(value.endsWith("%")?100:1)));
  }
  function model(report){
    const nodes=report.nodes,dashed=[];
    for(const [index,node] of nodes.entries()){
      node.m=new DOMMatrix(node.m);
      for(const list of ["children","painted"])node[list]=node[list].map(i=>nodes[i]);
      for(const key of ["clip","mask","alphaBase","geometryBase"])node[key]=nodes[node[key]]??null;
      node.clipTo=node.a["nib:clipTo"];node.alphaTo=node.a["nib:alphaTo"];
      if(node.dash){
        if(node.dash[1].length){node.dashIndex=index;dashed.push(node);}
        else node.dashCenter="";
      }
    }
    const stats=report.documentStats;
    stats.usage=new Map();
    for(const n of nodes)if(n.path&&n.brushName)stats.usage.set(n.brushName,(stats.usage.get(n.brushName)??0)+1);
    return {width:report.width,height:report.height,viewBox:report.viewBox,solidPaints:new Map(Object.entries(report.solidPaints)),tree:nodes[0],stats,dashed,
      resources:report.resources,instances:report.instances??{},title:nodes[0].label,fit:new DOMMatrix(report.fit),hasShaders:report.bindings.length>0,
      presets:new Map(Object.entries(report.presets))};
  }
  function box(matrix,x,y,w,h){
    const points=[[x,y],[x+w,y],[x,y+h],[x+w,y+h]].map(([x,y])=>matrix.transformPoint({x,y}));
    const xs=points.map(p=>p.x),ys=points.map(p=>p.y);
    return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
  }
  function layerDamage(item){
    let [x,y,r,b]=[0,0,0,0];
    let rect=item.node.paintBounds;
    for(let p=item;p;p=p.parent){
      if(p.node.edgeBlur)rect=p.node.paintBounds;
      [x,y,r,b]=box(p.node.m,rect.x,rect.y,rect.w,rect.h);
      rect={x,y,w:r-x,h:b-y};
    }
    return rect;
  }
  function mergeDamage(a,b){
    if(!a||!b)return a||b;
    const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y);
    return {x,y,w:Math.max(a.x+a.w,b.x+b.w)-x,h:Math.max(a.y+a.h,b.y+b.h)-y};
  }
  function damageRect(scene,viewport,w,h,damage){
    if(!damage)return {x:0,y:0,w:0,h:0};
    const [l,t,r,b]=box(viewport.multiply(scene.fit),damage.x,damage.y,damage.w,damage.h);
    const x=Math.max(0,Math.floor(l)-3),y=Math.max(0,Math.floor(t)-3);
    const rect={x,y,w:Math.max(0,Math.min(w,Math.ceil(r)+3)-x),h:Math.max(0,Math.min(h,Math.ceil(b)+3)-y)};
    return rect.w*rect.h<w*h*.5?rect:null;
  }
  return {model,box,opacity,fitMatrix:scene=>scene.fit,mergeDamage,layerDamage,damageRect,
    outputSize:(scene,scale)=>[Math.round(scene.width*scale),Math.round(scene.height*scale)],
    fitsCanvas:(w,h)=>w>0&&h>0&&w<=16384&&h<=16384&&w*h<=64000000};
})();
