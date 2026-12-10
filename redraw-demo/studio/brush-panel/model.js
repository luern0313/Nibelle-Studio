"use strict";
// Brushes the artwork defines or uses. Everything shown for a brush comes from the
// engine's preset report, resources and shader instances, or from the layer tree.
const BrushModel=(()=>{
  // Order and names follow the brush property table.
  const labels={pressure:"压力曲线",ink:"着墨曲线",start:"起笔",end:"收笔",wander:"运笔偏移",stride:"偏移尺度",
    variation:"宽度波动",roughness:"笔缘起伏",grain:"起伏尺度",bias:"左右偏锋",flow:"整体着墨量",dryness:"枯笔",
    tooth:"纸纹强度",paperScale:"纸纹尺度",edgeBlur:"柔边"};
  const strokeDefaults={pressure:"0:1 1:1",ink:"0:1 1:1",start:"cut",end:"cut"};
  const groupTitles={stroke:"中心线笔",shape:"填色笔"};

  function curve(value){
    return String(value).trim().split(/\s+/).map(pair=>pair.split(":").map(Number));
  }
  // The engine's default tip length is 3.
  function cap(value){
    const [shape,length]=String(value).split(":");
    return [shape,length===undefined?3:Number(length)];
  }
  function strokeWidth(node){
    const width=parseFloat(node.style["stroke-width"]??"1");
    return Number.isFinite(width)&&width>0?width:1;
  }
  function quantile(sorted,p){
    const at=p*(sorted.length-1),low=Math.floor(at);
    return sorted[low]+((sorted[Math.ceil(at)]??sorted[low])-sorted[low])*(at-low);
  }

  // A preset's texture is the first `texture` on its inheritance chain. Strokes that
  // name their own `nib:texture` keep it and are counted separately.
  function texture(scene,brush){
    let ref=null;
    for(let id=brush.id;id&&!ref;id=scene.presets.get(id)?.base)ref=scene.resources?.[id]?.attributes?.texture??null;
    if(!ref){
      const use=brush.strokes.find(node=>!node.a["nib:texture"]&&node.bindings?.some(b=>b.slot==="texture"));
      if(use)ref="#"+use.bindings.find(b=>b.slot==="texture").resource;
    }
    if(!ref)return null;
    const id=ref.startsWith("#")?ref.slice(1):ref,instance=scene.instances?.[id];
    const uses=[];let overrides=0;
    for(const node of brush.strokes){
      if(!node.pen)continue;
      if(node.a["nib:texture"]){overrides++;continue;}
      const use=node.bindings?.find(b=>b.slot==="texture"&&b.resource===id);
      if(use)uses.push(use.address);
    }
    return {ref,id,instance:instance?.slot==="texture"?instance:null,uses,overrides};
  }

  // The groups that hold a brush's strokes. Counting starts at the top level and moves
  // one level down while every stroke shares a group that holds a further group, at most
  // three levels. A stroke at the top level counts as its own place.
  function places(items){
    if(!items.length)return [];
    const paths=items.map(item=>{const path=[];for(let p=item;p.parent;p=p.parent)path.unshift(p);return path;});
    let depth=0;
    while(depth<2&&paths.every(path=>path.length>depth+2&&path[depth]===paths[0][depth]))depth++;
    const counts=new Map();
    for(const path of paths)counts.set(path[depth],(counts.get(path[depth])??0)+1);
    return [...counts].map(([item,count])=>({item,count})).sort((a,b)=>b.count-a.count);
  }

  function open(scene,stack){
    const nodes=[];
    (function walk(node){nodes.push(node);for(const child of node.children)walk(child);})(scene.tree);
    const items=new Map([...stack.items.values()].map(item=>[item.node,item]));
    const brushes=new Map();
    const add=id=>{
      if(brushes.has(id))return brushes.get(id);
      const preset=scene.presets.get(id);
      if(!preset)return null;
      const brush={id,preset,name:String(preset.label??id),kind:preset.kind==="shape"?"shape":"stroke",
        system:preset.origin==="system",strokes:[]};
      brushes.set(id,brush);
      return brush;
    };
    // Used brushes, then every preset the file defines, then the system brushes they extend.
    for(const node of nodes)if(node.path&&node.brushName)add(node.brushName)?.strokes.push(node);
    for(const [id,preset] of scene.presets)if(preset.origin==="file")add(id);
    for(const brush of [...brushes.values()])for(let id=brush.preset.base;id;id=scene.presets.get(id)?.base)add(id);

    const all=nodes.filter(node=>node.pen).map(strokeWidth).sort((a,b)=>a-b);
    const fallback=all.length?quantile(all,.5):2.4;
    for(const brush of brushes.values()){
      brush.count=brush.strokes.length;
      brush.chain=[];
      for(let id=brush.id;id;id=scene.presets.get(id)?.base)brush.chain.unshift(brushes.get(id)??{id,name:id});
      brush.widths=null;brush.texture=null;
      if(brush.kind==="stroke"){
        const own=brush.strokes.filter(node=>node.pen).map(strokeWidth).sort((a,b)=>a-b);
        if(own.length)brush.widths={low:quantile(own,.1),median:quantile(own,.5),high:quantile(own,.9)};
        brush.sampleWidth=brush.widths?.median??fallback;
        brush.texture=texture(scene,brush);
      }
      brush.places=places(brush.strokes.map(node=>items.get(node)).filter(Boolean));
    }
    // Most strokes first; system brushes before file presets with the same count.
    const order=(a,b)=>(b.count-a.count)||(Number(b.system)-Number(a.system))||a.name.localeCompare(b.name,"zh-CN");
    const groups=Object.entries(groupTitles).map(([kind,title])=>({kind,title,
      brushes:[...brushes.values()].filter(brush=>brush.kind===kind).sort(order)})).filter(group=>group.brushes.length);
    return {brushes,groups};
  }

  function parameters(brush){
    const {id,preset}=brush;
    const values={...(preset.kind==="shape"?{}:strokeDefaults),...preset.params};
    const sources=preset.paramSources??{};
    const keys=[...Object.keys(labels).filter(key=>Object.hasOwn(values,key)),
      ...Object.keys(values).filter(key=>!Object.hasOwn(labels,key))];
    return keys.map(key=>({key,label:labels[key]??key,value:values[key],own:sources[key]===id}));
  }
  return {open,parameters,curve,cap};
})();
