"use strict";
// The painted tree excludes definitions. Their resources remain available in the parsed scene.
const LayerModel=(()=>{
  const roleNames={ink:"线稿",color:"上色",light:"高光"};
  function maskReferences(node){
    const refs=[];
    if(node.clip)refs.push({kind:"clipPath",id:node.clip.a.id,name:"几何裁切",icon:"clipPath"});
    if(node.mask){
      const alpha=node.mask.a["mask-type"]==="alpha";
      refs.push({kind:"mask",id:node.mask.a.id,name:alpha?"Alpha 蒙版":"亮度蒙版",icon:alpha?"alpha":"mask"});
    }
    if(node.geometryBase)refs.push({kind:"clipTo",id:node.geometryBase.a.id,name:"底色轮廓",icon:"clipTo"});
    if(node.alphaBase)refs.push({kind:"alphaTo",id:node.alphaBase.a.id,name:"底色透明度",icon:"alphaTo"});
    return refs;
  }
  function worldMatrix(item){
    let world=item.node.m;
    for(let p=item.parent;p;p=p.parent)world=p.node.m.multiply(world);
    return world;
  }
  function open(scene){
    const items=new Map(),named=new Map(),available=new Set();
    const types={adjustmentLayer:"调整图层",paintLayer:"图层",g:"图层组",path:"路径",rect:"矩形",ellipse:"椭圆",circle:"圆形",line:"直线",polyline:"折线",polygon:"多边形"};
    const visit=(node,parent,index)=>{
      const role=node.a["data-paint-role"]||parent?.role||(node.path?"color":null);
      // The eye stores a local choice. An ancestor can also make the authored paint invisible.
      const visible=node.a.display!=="none"&&!["hidden","collapse"].includes(node.a.visibility);
      const authoredPaintVisible=node.a.display!=="none"&&!["hidden","collapse"].includes(node.style.visibility);
      const item={node,parent,role,visible,effective:authoredPaintVisible,originalVisible:visible,authoredPaintVisible,display:node.a.display,
        address:parent?parent.address+"/"+index:"@",
        shown:visible&&(!parent||parent.shown),key:String(items.size),name:node.label||node.a.id||(types[node.type]||node.type)+" "+(index+1),
        open:node.a["data-layer-open"]==="true",masks:maskReferences(node),children:[]};
      items.set(item.key,item);
      if(node.a.id)named.set(node.a.id,item);
      if(node.path&&Object.hasOwn(roleNames,role))available.add(role);
      item.children=node.painted.map((child,i)=>visit(child,item,i));
      item.original=item.children.slice();
      return item;
    };
    return {root:visit(scene.tree,null,0),items,named,available};
  }
  function selection(targets){
    const selected=new Set(targets),ancestors=new Set();
    for(const target of selected)for(let p=target;p;p=p.parent)ancestors.add(p);
    return {selected,allows:(item,inside)=>ancestors.has(item)||(item.visible&&(!selected.size||inside))};
  }
  function display(item,on){
    const n=item.node;
    if(on){
      if(item.display&&item.display!=="none")n.a.display=item.display;else delete n.a.display;
    }else n.a.display="none";
    if(["hidden","collapse"].includes(n.style.visibility))n.style.visibility="visible";
  }
  return {open,roleNames,selection,display,worldMatrix};
})();
