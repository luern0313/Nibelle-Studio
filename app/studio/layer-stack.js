"use strict";

// Each document retains its layer edits across tab switches.
class LayerStack {
  static #scenes=new WeakMap();
  static forScene(scene){
    let stack=LayerStack.#scenes.get(scene);
    if(!stack){stack=new LayerStack(scene);LayerStack.#scenes.set(scene,stack);}
    return stack;
  }
  constructor(scene){
    Object.assign(this,LayerModel.open(scene));
    this.bypass=new Set();
    this.defaultsOff=new Set([...this.items.values()].flatMap(item=>(item.node.bindings??[]).filter(b=>!b.enabled).map(b=>b.address)));
    this.scene=scene;
    this.selected=null;
    this.solo=null;
    this.off=new Set();
    this.reordered=new Set();
    this.modified=false;
    this.fullRenderState=null;
  }

  renderState(thumbnail=null){
    if(!thumbnail&&this.fullRenderState!==null)return this.fullRenderState;
    const items=[...this.items.values()];
    const state={
      hidden:[],visible:[],order:{},
      bypass:[...this.bypass].filter(k=>!this.defaultsOff.has(k)),
      enable:[...this.bypass].filter(k=>this.defaultsOff.has(k)),
      dependencyVisible:items.filter(item=>item.visible&&!item.originalVisible).map(item=>item.address),
      dependencyHidden:items.filter(item=>!item.visible).map(item=>item.address)
    };
    // A thumbnail may read a reordered source group anywhere in the document.
    for(const item of this.reordered)state.order[item.address]=item.children.map(c=>c.address);
    const visit=item=>{
      const visible=thumbnail?item.visible:item.effective;
      if(visible!==item.authoredPaintVisible)state[visible?"visible":"hidden"].push(item.address);
      item.children.forEach(visit);
    };
    if(thumbnail){
      state.thumbnail=thumbnail.address;
      for(let p=thumbnail.parent;p;p=p.parent){
        for(const binding of p.node.bindings??[]){
          if(!state.bypass.includes(binding.address))state.bypass.push(binding.address);
          state.enable=state.enable.filter(key=>key!==binding.address);
        }
      }
    }
    visit(thumbnail?.node.type==="adjustmentLayer"?thumbnail.parent:thumbnail??this.root);
    const serialized=JSON.stringify(state);
    if(!thumbnail)this.fullRenderState=serialized;
    return serialized;
  }

  coverageState(item,kind){
    const state=JSON.parse(this.renderState());
    state.coverage={owner:item.address,kind};
    return JSON.stringify(state);
  }

  bindingEnabled(address){return this.bypass.has(address)===this.defaultsOff.has(address);}
  toggleBinding(address){
    if(this.bypass.has(address))this.bypass.delete(address);else this.bypass.add(address);
    const edit=this.apply();edit.rebuild=true;return edit;
  }
  // Switches several uses together, such as every stroke that takes one brush's texture.
  setBindings(addresses,on){
    let changed=false;
    for(const address of addresses){
      const bypassed=on===this.defaultsOff.has(address);
      if(this.bypass.has(address)===bypassed)continue;
      if(bypassed)this.bypass.add(address);else this.bypass.delete(address);
      changed=true;
    }
    return changed?this.apply():null;
  }
  toggleRole(role){
    this.solo=null;
    if(this.off.has(role))this.off.delete(role);else this.off.add(role);
    return this.apply();
  }

  isolate(item){
    this.selected=item;
    this.solo=this.solo===item?null:item;
    return this.apply();
  }

  exitSolo(){
    this.solo=null;
    return this.apply();
  }

  toggleEye(item){
    this.selected=item;
    item.visible=!item.visible;
    this.solo=null;
    return this.apply([item]);
  }

  proposedOrder(item,target,above){
    if(!target||!item.parent||item===target||item.parent!==target.parent)return null;
    const order=item.parent.children;
    const proposed=order.filter(v=>v!==item);
    proposed.splice(proposed.indexOf(target)+(above?1:0),0,item);
    for(let n=0;n<proposed.length;n++){
      const glass=proposed[n].node.bindings?.find(b=>b.source);
      if(glass&&proposed[n-1]?.node.a.id!==glass.source)return null;
    }
    return proposed.some((v,i)=>v!==order[i])?proposed:null;
  }

  move(item,target,above){
    const order=this.proposedOrder(item,target,above);
    if(!order)return null;
    const parent=item.parent;
    parent.children=order;
    this.selected=this.solo??item;
    return this.apply([],[{parent,moved:item}]);
  }

  reset(){
    const eyes=[],orders=[];
    for(const item of this.items.values()){
      if(item.visible!==item.originalVisible){
        item.visible=item.originalVisible;
        eyes.push(item);
      }
    }
    for(const parent of this.reordered){
      parent.children=parent.original.slice();
      orders.push({parent,moved:parent});
    }
    const hadBindings=this.bypass.size>0;this.bypass.clear();
    this.off.clear();
    this.solo=null;
    const edit=this.apply(eyes,orders);edit.rebuild ||= hadBindings;return edit;
  }

  apply(eyes=[],orders=[]){
    let damage=null;
    const thumbnails=new Set();
    const dirtyThumbnails=item=>{
      for(let p=item;p?.parent;p=p.parent)thumbnails.add(p);
    };
    for(const item of eyes)dirtyThumbnails(item.parent);
    for(const {parent,moved} of orders){
      if(parent.shown)damage=Nibelle.mergeDamage(damage,Nibelle.layerDamage(moved));
      dirtyThumbnails(parent);
      if(parent.children.some((c,i)=>c!==parent.original[i]))this.reordered.add(parent);
      else this.reordered.delete(parent);
      const nodes=parent.children.map(c=>c.node);
      parent.node.painted=nodes;
      const painted=new Set(nodes);
      let i=0;
      parent.node.children=parent.node.children.map(n=>painted.has(n)?nodes[i++]:n);
    }

    this.modified=!!(this.solo||this.bypass.size||this.off.size||this.reordered.size);
    const targets=new Set(this.solo?[this.solo]:[]);
    if(this.solo?.node.type==="adjustmentLayer"){
      for(const sibling of this.solo.parent.children){
        if(sibling===this.solo)break;
        if(sibling.visible)targets.add(sibling);
      }
    }else if(this.solo){
      for(let p=this.solo;p.parent;p=p.parent){
        for(const sibling of p.parent.children.slice(p.parent.children.indexOf(p)+1)){
          if(sibling.visible&&sibling.node.type==="adjustmentLayer")targets.add(sibling);
        }
      }
    }
    const selection=LayerModel.selection(targets);
    const visit=(item,inSolo,covered)=>{
      const inside=inSolo||targets.has(item);
      const on=selection.allows(item,inside)&&(!item.node.path||!!this.solo||!this.off.has(item.role));
      if(item.visible!==item.originalVisible)this.modified=true;
      const shown=item.parent.shown&&on,changed=shown!==item.shown;
      if(changed&&!covered)damage=Nibelle.mergeDamage(damage,Nibelle.layerDamage(item));
      item.effective=on;item.shown=shown;
      LayerModel.display(item,on);
      for(const child of item.children)visit(child,inside,covered||changed);
    };
    for(const child of this.root.children)visit(child,false,false);
    this.fullRenderState=null;
    if(this.scene.hasShaders)for(const item of this.items.values())thumbnails.add(item);
    return {damage,thumbnails,rebuild:orders.length>0};
  }
}
