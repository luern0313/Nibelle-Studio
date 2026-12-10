"use strict";
// Read-only descriptions of layers, masks and shader uses, derived from the Studio layer stack.
const PanelModel=(()=>{
  // Every use that reads already composited pixels is a filter; where it is mounted only
  // decides which pixels those are.
  const kindNames={texture:"笔刷纹理",material:"材质",effect:"滤镜"};
  function open(scene,table){
    const stack=LayerStack.forScene(scene),named=new Map(),useCounts=new Map();
    for(const item of stack.items.values()){
      if(item.node.a.id)named.set(item.node.a.id,item);
      for(const b of item.node.bindings??[]){
        useCounts.set(b.resource,(useCounts.get(b.resource)??0)+1);
      }
    }
    return {scene,stack,table,named,useCounts};
  }
  function kind(b){return b.slot.startsWith("effect:")?"effect":b.slot;}
  // The resource overview includes every effective use. Layer rows show local bindings.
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
        binding:b,item,kind:k,name:b.label||b.resource,address:b.address,inputs,
        slotName:k==="material"&&item.node.type==="g"?"组材质":kindNames[k],
        order:numberEffects&&k==="effect"?++index:0,on:doc.stack.bindingEnabled(b.address)
      };
    });
  }
  function describe(doc,use){
    const b=use.binding,info=doc.table.instance(b.resource);
    return {
      ...use,resource:b.resource,builtin:b.program?null:b.module,file:(b.module||"").split("/").pop(),
      fn:info?.fn,seed:b.seed,radius:b.radius,tip:b.tip,
      guide:b.guide?{id:b.guide,d:info?.guide?.d}:null,uses:doc.useCounts.get(b.resource),
      params:Object.entries(b.params??{}).map(([key,value])=>({key,value,spec:info?.specs.get(key),explicit:info?.explicit.has(key)})),
      on:doc.stack.bindingEnabled(b.address),defaultOff:doc.stack.defaultsOff.has(b.address),changed:doc.stack.bypass.has(b.address)
    };
  }
  function isGroup(item){return item.children.length>0||item.node.type==="g";}
  function brushLabel(doc,item){
    const id=item.node.brushName;
    if(!id||item.children.length)return null;
    return UI.text(doc.scene.presets.get(id)?.label??id);
  }
  function name(item){return UI.text(item.name);}
  function ancestors(item){const out=[];for(let p=item.parent;p;p=p.parent)out.unshift(p);return out;}
  function depth(item){let d=0;for(let p=item.parent;p&&p.parent;p=p.parent)d++;return d;}
  function matches(item,query){return name(item).toLowerCase().includes(query.toLowerCase())||(item.node.a.id||"").toLowerCase().includes(query.toLowerCase());}
  return {open,describe,bindings,layerBindings,isGroup,brushLabel,name,ancestors,depth,matches};
})();
