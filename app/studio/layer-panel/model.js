"use strict";
// Read-only descriptions of layers, masks and shader uses, derived from the Studio layer stack.
const PanelModel=(()=>{
  // Every use that reads already composited pixels is a filter; where it is mounted only
  // decides which pixels those are.
  const kindNames={material:"材质",effect:"滤镜",texture:"笔刷纹理"};
  function open(scene,table){
    const stack=LayerStack.forScene(scene),useCounts=new Map();
    for(const item of stack.items.values()){
      for(const b of item.node.bindings??[]){
        useCounts.set(b.resource,(useCounts.get(b.resource)??0)+1);
      }
    }
    return {scene,stack,table,named:stack.named,useCounts};
  }
  function kind(b){return b.slot.startsWith("effect:")?"effect":b.slot;}
  function shaderName(b){return b.label?.trim()||b.resource;}
  // The document lists definitions, including instances with no layer binding.
  function shaderList(instances){
    const all=Object.values(instances),groups=[];
    for(const [kind,title] of Object.entries(kindNames)){
      const items=all.filter(b=>b.slot===kind);
      if(!items.length)continue;
      items.sort((a,b)=>shaderName(a).localeCompare(shaderName(b),"zh-CN")||a.resource.localeCompare(b.resource,"zh-CN"));
      groups.push({kind,title,items});
    }
    return {count:all.length,groups};
  }
  // Layer rows show only local bindings.
  function layerBindings(item){
    return (item.node.bindings??[]).filter(b=>b.slot!=="texture"||item.node.a["nib:texture"]);
  }
  // Only data used by rows is built when the tree opens. Parameter layouts and
  // live swatches are resolved when the user opens a card.
  function bindings(doc,item){
    const rank=b=>b.slot==="material"?0:b.slot==="texture"?1:2;
    const ordered=layerBindings(item).sort((a,b)=>rank(a)-rank(b));
    const numberEffects=ordered.filter(b=>kind(b)==="effect").length>1;
    let index=0;
    return ordered.map(b=>{
      const k=kind(b);
      const inputs=(b.inputs??[]).map(input=>({
        ...input,purpose:input.label||input.name,target:doc.named.get(input.source)
      }));
      if(b.source)inputs.push({source:b.source,target:doc.named.get(b.source),purpose:"取样"});
      return {
        binding:b,item,kind:k,name:shaderName(b),address:b.address,inputs,
        slotName:k==="material"&&item.node.type==="g"?"组材质":kindNames[k],
        order:numberEffects&&k==="effect"?++index:0,on:doc.stack.bindingEnabled(b.address)
      };
    });
  }
  function shaderDetails(doc,b){
    const info=doc.table.instance(b.resource);
    return {
      resource:b.resource,builtin:b.program?null:b.module,file:(b.module||"").split("/").pop(),
      fn:info?.fn,seed:b.seed,radius:b.radius,tip:b.tip,
      guide:b.guide?{id:b.guide,d:info?.guide?.d}:null,
      params:Object.entries(b.params??{}).map(([key,value])=>({key,value,spec:info?.specs.get(key),explicit:info?.explicit.has(key)}))
    };
  }
  function describeInstance(doc,b){
    return {...shaderDetails(doc,b),kind:b.slot,slotName:kindNames[b.slot],name:shaderName(b),inputs:[]};
  }
  function describe(doc,use){
    const b=use.binding;
    return {
      ...use,...shaderDetails(doc,b),uses:doc.useCounts.get(b.resource),
      on:doc.stack.bindingEnabled(b.address),defaultOff:doc.stack.defaultsOff.has(b.address),changed:doc.stack.bypass.has(b.address)
    };
  }
  function isGroup(item){return item.children.length>0||item.node.type==="g";}
  function layerReference(item){
    const kind=item&&isGroup(item)?"图层组":"图层";
    // The source address matches inspect even after reordering layers in Studio.
    if(item&&!item.node.a.id)return {label:kind+"地址",value:item.address};
    return {label:kind+" ID",value:item?.node.a.id||""};
  }
  function opacityLabel(item){
    if(!item)return "—";
    const value=Nibelle.opacity(item.node.a.opacity);
    if(!Number.isFinite(value))return "—";
    const percent=Math.round(value*10000)/100;
    if(percent===0&&value>0)return "<0.01%";
    if(percent===100&&value<1)return ">99.99%";
    return percent+"%";
  }
  function brushLabel(doc,item){
    const id=item.node.brushName;
    if(!id||item.children.length)return null;
    return UI.text(doc.scene.presets.get(id)?.label??id);
  }
  function name(item){return UI.text(item.name);}
  function ancestors(item){const out=[];for(let p=item.parent;p;p=p.parent)out.unshift(p);return out;}
  function matches(item,query){return name(item).toLowerCase().includes(query.toLowerCase())||(item.node.a.id||"").toLowerCase().includes(query.toLowerCase());}
  return {open,shaderList,shaderName,describeInstance,describe,bindings,layerBindings,isGroup,layerReference,opacityLabel,brushLabel,name,ancestors,matches};
})();
