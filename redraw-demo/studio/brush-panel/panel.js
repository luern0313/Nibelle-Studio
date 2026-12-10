"use strict";
// The brush tab: one row per brush, grouped by kind, with the brush's sample,
// effective parameters, texture and the groups that use it. The tab bar decides
// whether the page shows; the panel only switches between its list and empty state.
class BrushPanel{
  constructor(host,{commit,reveal}){
    this.host=host;this.list=host.querySelector("#brushList");this.empty=host.querySelector("#brushEmpty");
    this.commit=commit;this.reveal=reveal;
    this.entries=new WeakMap();this.scene=null;this.doc=null;this.entry=null;this.frame=0;this.shown=false;this.paused=false;
    this.drawing=false;this.again=false;
    this.list.addEventListener("click",e=>this.onClick(e));
    this.list.addEventListener("keydown",e=>{if(e.key==="Escape")UI.hideCard();});
    // `toggle` does not bubble, so it is caught on the way down.
    this.list.addEventListener("toggle",e=>this.onToggle(e),true);
    // Each drawing keeps its scroll position. A hidden page cannot scroll, so the
    // position is restored when the page shows again.
    host.addEventListener("scroll",()=>{
      if(this.entry&&this.shown){this.entry.scroll=host.scrollTop;UI.hideCard();}
    },{passive:true});
    new ResizeObserver(()=>this.refresh()).observe(this.list);
  }
  open(scene,doc){
    this.request?.abort();
    this.scene=scene;this.doc=doc;
    let entry=this.entries.get(scene);
    if(!entry){
      entry={model:BrushModel.open(scene,doc.stack),samples:null,open:new Set(),all:new Set(),scroll:0};
      this.entries.set(scene,entry);
    }else if(entry.samples&&entry.samples.backendVersion!==StudioGpu.previewVersion){
      entry.samples.dispose();entry.samples=null;
    }
    this.entry=entry;
    this.render();
  }
  close(){
    this.request?.abort();
    if(this.shown)UI.hideCard();
    cancelAnimationFrame(this.frame);this.frame=0;
    this.scene=this.doc=this.entry=null;this.shown=false;
    this.list.replaceChildren();this.empty.hidden=true;
  }
  releaseScene(scene){
    const entry=this.entries.get(scene);
    if(!entry)return;
    if(this.entry===entry)this.close();
    entry.samples?.dispose();this.entries.delete(scene);
  }
  brush(id){return this.entry?.model.brushes.get(id);}
  render(){
    const {model}=this.entry,empty=!model.groups.length;
    if(this.shown)UI.hideCard();
    this.empty.hidden=!empty;this.list.hidden=empty;
    this.list.replaceChildren(...model.groups.map(group=>UI.el("section.bp-group",{dataset:{kind:group.kind}},
      UI.el("h4",null,group.title,UI.el("span",null,group.brushes.length)),
      UI.el("ul.bp-list",null,...group.brushes.map(brush=>this.row(brush))))));
    // Another drawing: its own position, set before any scroll event can record this one.
    if(this.visible())this.host.scrollTop=this.entry.scroll;
    this.refresh();
  }
  row(brush){
    const sample=UI.el("span.bp-sample",{"aria-hidden":"true"});
    const image=this.entry.samples?.images.get(brush.id);
    if(image)sample.append(image);
    const label=brush.preset.hasLabel&&brush.name.trim()?brush.name:null;
    const name=label??"未命名笔刷";
    const id=label===brush.id?null:UI.el("code.bp-sub",null,brush.id);
    const main=UI.el("span.bp-main",null,UI.el("span.bp-name",{title:name},name),id);
    const count=UI.el("span.bp-count",null,brush.count?brush.count.toLocaleString("en-US")+" 笔":"未使用");
    const details=UI.el("details",null,UI.el("summary",null,sample,main,count));
    if(this.entry.open.has(brush.id)){details.open=true;details.append(this.body(brush));}
    return UI.el("li.bp-item",{dataset:{presetId:brush.id},className:brush.count?"":"is-unused"},details);
  }
  textureOn(brush){
    return brush.texture.uses.every(address=>this.doc.stack.bindingEnabled(address));
  }
  body(brush){
    const body=UI.el("div.bp-body");
    body.append(UI.el("canvas.bp-large",{"aria-hidden":"true"}));
    if(brush.texture)body.append(this.texture(brush));
    const facts=UI.el("dl.bp-facts");
    const fact=(label,...value)=>facts.append(UI.el("div",null,UI.el("dt",null,label),UI.el("dd",null,...value)));
    if(brush.chain.length>1){
      const links=[];
      brush.chain.forEach((link,i)=>{
        if(i)links.push(UI.el("span.bp-sep",{"aria-hidden":"true"},"›"));
        links.push(link.id===brush.id?UI.el("b",null,link.name):
          link.preset?UI.el("button.bp-link",{type:"button",dataset:{act:"brush",id:link.id},title:link.id},link.name):UI.el("span",null,link.name));
      });
      fact("继承",...links);
    }
    if(brush.kind==="stroke"){
      const n=x=>String(Number(x>=10?x.toFixed(1):x.toPrecision(3)));
      const w=brush.widths;
      fact("笔宽",w?(w.low===w.high?n(w.median):n(w.median)+"（"+n(w.low)+"–"+n(w.high)+"）"):"未使用，样张按 "+n(brush.sampleWidth));
    }
    if(facts.childElementCount)body.append(facts);
    body.append(this.parameters(brush));
    if(brush.places.length){
      const shown=brush.places.slice(0,3).map(({item,count})=>UI.el("button.bp-place",{type:"button",dataset:{act:"place",key:item.key},
        title:"在图层中定位 "+PanelModel.name(item)},UI.el("span",null,PanelModel.name(item)),UI.el("span.bp-num",null,count)));
      const rest=brush.places.length>3?UI.el("span.bp-rest",null,"共 "+brush.places.length+" 组"):null;
      const used=UI.el("dl.bp-facts.bp-places",null,UI.el("div",null,UI.el("dt",null,"用在"),UI.el("dd",null,...shown,rest)));
      body.append(used);
    }
    return body;
  }
  parameters(brush){
    const rows=BrushModel.parameters(brush),all=this.entry.all.has(brush.id);
    const list=UI.el("dl.bp-params");
    for(const p of rows){
      const row=UI.el("div",{dataset:{param:p.key},className:p.own?"is-explicit":""},
        UI.el("dt",null,p.label,UI.el("code",null,p.key)),UI.el("dd",null,this.value(p.key,p.value)));
      row.hidden=!p.own&&!all;
      list.append(row);
    }
    const box=UI.el("div.bp-param-box",null,list);
    if(rows.some(p=>!p.own))box.append(UI.el("button.bp-more",{type:"button",dataset:{act:"params"},"aria-expanded":String(all)},
      all?"收起":"显示全部 "+rows.length+" 项"));
    return box;
  }
  value(key,value){
    const text=String(value).replace(/(^|[\s:])([+-]?)\.(?=\d)/g,(_,before,sign)=>before+sign+"0.");
    if(key==="pressure"||key==="ink")return this.curve(key,value,text);
    if(key==="start"||key==="end"){
      const [shape,length]=BrushModel.cap(value);
      const names={cut:"截断",join:"搭接",blunt:"圆钝",lift:"提尖",light:key==="start"?"轻落":"轻抬"};
      const tip=shape==="light"||shape==="lift";
      return UI.el("span.bp-value",{title:text},(names[shape]??shape)+(tip?" "+length:""));
    }
    return UI.el("span.bp-value.bp-num",null,text);
  }
  // Sampled the way the engine interpolates: smooth steps between the written points.
  curve(key,value,text){
    const points=BrushModel.curve(value),ns="http://www.w3.org/2000/svg";
    const top=key==="ink"?1:Math.max(1,...points.map(p=>p[1])),w=56,h=14;
    const at=t=>{
      const k=points.findIndex(p=>p[0]>=t);
      if(k<=0)return points[Math.max(k,0)][1];
      const [a,b]=[points[k-1],points[k]],x=Math.min(1,Math.max(0,(t-a[0])/(b[0]-a[0])));
      return a[1]+(b[1]-a[1])*x*x*(3-2*x);
    };
    const line=Array.from({length:49},(_,i)=>{const t=i/48;return (t*w).toFixed(1)+","+(h-1-at(t)/top*(h-2)).toFixed(1);});
    const svg=document.createElementNS(ns,"svg"),area=document.createElementNS(ns,"path"),stroke=document.createElementNS(ns,"polyline");
    svg.setAttribute("viewBox","0 0 "+w+" "+h);svg.setAttribute("class","bp-curve");
    area.setAttribute("d","M0,"+(h-1)+"L"+line.join("L")+"L"+w+","+(h-1)+"Z");area.setAttribute("class","bp-curve-area");
    stroke.setAttribute("points",line.join(" "));
    svg.append(area,stroke);
    return UI.el("span.bp-value",{title:text,role:"img","aria-label":text},svg);
  }
  describeTexture(brush,on){
    const t=brush.texture,b=t.instance,info=this.doc.table.instance(b.resource);
    const usage=t.overrides?[["单笔覆盖",t.overrides.toLocaleString("en-US")+" 笔"]]:[];
    return {kind:"texture",slotName:"笔刷纹理",order:0,name:b.label||b.resource,resource:b.resource,address:null,
      builtin:b.program?null:b.module,file:(b.module||"").split("/").pop(),fn:info?.fn,seed:b.seed,radius:b.radius,tip:b.tip,
      guide:b.guide?{id:b.guide,d:info?.guide?.d}:null,inputs:[],uses:0,
      params:Object.entries(b.params??{}).map(([key,value])=>({key,value,spec:info?.specs.get(key),explicit:info?.explicit.has(key)})),
      on,defaultOff:false,changed:!on,usage};
  }
  texture(brush){
    const t=brush.texture;
    if(!t.instance)return UI.el("div.bp-texture.bp-missing",{title:t.ref},
      UI.el("span.bp-texture-name",null,"找不到 ",UI.el("code",null,t.ref)));
    const name=t.instance.label||t.id;
    const row=t.uses.length?UI.el("button.bp-texture.bp-toggle",{type:"button",dataset:{act:"texture"},"aria-label":"笔刷纹理 "+name}):
      UI.el("div.bp-texture",{tabIndex:0});
    row.append(UI.el("span.bp-texture-eye",{"aria-hidden":"true"}),
      UI.el("span.lp-kind",{dataset:{kind:"texture"}},UI.icon("texture")),UI.el("span.bp-texture-name",null,name));
    if(t.uses.length)this.updateTextureRow(row,brush);
    UI.hover(row,()=>describeBinding(this.doc,this.describeTexture(brush,this.textureOn(brush))));
    return row;
  }
  updateTextureRow(row,brush){
    const on=this.textureOn(brush);
    if(row.getAttribute("aria-pressed")===String(on))return;
    if(row.hasAttribute("aria-describedby"))UI.hideCard();
    row.setAttribute("aria-pressed",String(on));
    row.querySelector(".bp-texture-eye").replaceChildren(UI.icon(on?"eye":"off"));
  }
  // The body is built before a row opens, so it never opens empty.
  ensureBody(details){
    if(details.querySelector(".bp-body"))return;
    details.append(this.body(this.brush(details.closest("[data-preset-id]").dataset.presetId)));
  }
  onClick(e){
    if(!this.entry)return;
    const summary=e.target.closest("summary");
    if(summary&&!summary.parentElement.open)this.ensureBody(summary.parentElement);
    const control=e.target.closest("[data-act]");
    if(!control)return;
    const li=control.closest("[data-preset-id]"),brush=li&&this.brush(li.dataset.presetId);
    switch(control.dataset.act){
      case "brush":this.jump(control.dataset.id);break;
      case "place":{const item=this.doc.stack.items.get(control.dataset.key);if(item)this.reveal(item);break;}
      case "params":{
        if(this.entry.all.has(brush.id))this.entry.all.delete(brush.id);else this.entry.all.add(brush.id);
        li.querySelector(".bp-param-box").replaceWith(this.parameters(brush));
        li.querySelector(".bp-more").focus({preventScroll:true});break;
      }
      case "texture":{
        const edit=this.doc.stack.setBindings(brush.texture.uses,!this.textureOn(brush));
        if(edit)this.commit(edit);
        control.focus({preventScroll:true});break;
      }
    }
  }
  onToggle(e){
    const details=e.target;
    if(!(details instanceof HTMLDetailsElement)||!this.entry)return;
    const id=details.closest("[data-preset-id]").dataset.presetId;
    if(details.open){
      this.entry.open.add(id);
      this.ensureBody(details);
      this.refresh();
    }else{
      this.entry.open.delete(id);
      if(details.querySelector(".bp-texture"))UI.hideCard();
    }
  }
  jump(id){
    const li=this.list.querySelector('[data-preset-id="'+CSS.escape(id)+'"]');
    if(!li)return;
    const details=li.querySelector("details"),summary=details.querySelector("summary");
    this.ensureBody(details);
    details.open=true;
    li.scrollIntoView({block:"nearest"});summary.focus({preventScroll:true});
    summary.classList.remove("is-flash");void summary.offsetWidth;summary.classList.add("is-flash");
  }
  // After any edit of the view state, such as a texture switch here or the restore button.
  sync(){
    if(!this.entry)return;
    this.request?.abort();
    for(const row of this.list.querySelectorAll(".bp-toggle"))
      this.updateTextureRow(row,this.brush(row.closest("[data-preset-id]").dataset.presetId));
    this.refresh();
  }
  visible(){return Boolean(this.entry)&&!document.hidden&&!this.host.closest("[hidden]");}
  // While the sidebar edge is dragged, samples keep their pixels and scale with the
  // layout, as the navigator does. Releasing redraws them once at the final size.
  setPaused(paused){
    if(this.paused===paused)return;
    this.paused=paused;
    if(paused)this.request?.abort();else this.refresh();
  }
  // Called whenever the page may have shown or hidden, and after edits.
  refresh(){
    const visible=this.visible();
    if(visible&&!this.shown)this.host.scrollTop=this.entry.scroll;
    if(!visible&&this.shown)UI.hideCard();
    this.shown=visible;
    if(!visible||this.paused){this.request?.abort();return;}
    if(this.frame)return;
    if(this.drawing){this.again=true;return;}
    this.frame=requestAnimationFrame(async()=>{
      this.frame=0;this.drawing=true;
      this.request=new AbortController();
      try{await this.draw(this.request.signal);}
      finally{this.request=null;this.drawing=false;if(this.again){this.again=false;this.refresh();}}
    });
  }
  offTextures(){
    const off=new Set();
    for(const brush of this.entry.model.brushes.values())if(brush.texture?.uses.length&&!this.textureOn(brush))off.add(brush.id);
    return off;
  }
  async draw(signal){
    if(this.paused||!this.visible()||!StudioGpu.enabled||!this.entry.model.groups.length)return;
    const entry=this.entry,k=window.devicePixelRatio>1?2:1,off=this.offTextures();
    // Row samples are drawn at the device size of their slot, which narrows with the sidebar.
    const slot=this.list.querySelector(".bp-sample");
    if(!slot?.clientWidth)return;
    entry.samples??=new BrushSamples(this.scene,entry.model.groups.flatMap(group=>group.brushes));
    try{await entry.samples.rows(Math.round(slot.clientWidth*k),Math.round(slot.clientHeight*k),off,signal);}
    catch(error){if(this.entry===entry&&error.name!=="AbortError")console.warn("无法绘制笔刷样张",error);return;}
    if(signal?.aborted||this.entry!==entry||this.paused||!this.visible())return;
    const offKey=[...off].sort().join("\n");
    for(const li of this.list.querySelectorAll(".bp-item")){
      const id=li.dataset.presetId,slot=li.querySelector(".bp-sample"),image=entry.samples.images.get(id);
      if(image&&image.parentElement!==slot)slot.replaceChildren(image);
      const failed=entry.samples.failed.get(id);
      slot.classList.toggle("is-failed",Boolean(failed));
      if(failed)slot.title="样张无法绘制："+failed;
      const large=li.querySelector("details[open] .bp-large");
      if(!large||failed||!large.clientWidth)continue;
      const width=Math.round(large.clientWidth*k),key=width+"|"+offKey;
      if(large.dataset.key===key)continue;
      try{if(await entry.samples.large(this.brush(id),large,width,off,signal))large.dataset.key=key;}
      catch(error){if(this.entry===entry&&error.name!=="AbortError")console.warn("无法绘制笔刷样张",error);}
      if(signal?.aborted||this.entry!==entry||this.paused||!this.visible())return;
    }
  }
}
