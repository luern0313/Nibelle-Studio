"use strict";
// DOM helpers and pointer interactions for the layer panel.
const UI=(()=>{
  const NS="http://www.w3.org/2000/svg";
  const paths={
    eye:"M2 8s2.6-4.5 6-4.5S14 8 14 8s-2.6 4.5-6 4.5S2 8 2 8Z M10 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    off:"M2 2l12 12 M6 3.9A6 6 0 0 1 8 3.5c3.4 0 6 4.5 6 4.5a13 13 0 0 1-2 2.4 M9.6 12.2a6 6 0 0 1-1.6.3C4.6 12.5 2 8 2 8s.8-1.3 2-2.5",
    chevron:"M6 4l4 4-4 4",
    back:"M10 3.5 5.5 8l4.5 4.5",
    grip:"M5.5 4h.01M10.5 4h.01M5.5 8h.01M10.5 8h.01M5.5 12h.01M10.5 12h.01",
    search:"M7 12.2A5.2 5.2 0 1 0 7 1.8a5.2 5.2 0 0 0 0 10.4Z M10.8 10.8l3.4 3.4",
    collapse:"M5 2.5 8 5.5l3-3 M5 13.5l3-3 3 3",
    restore:"M3.2 7.4A5.2 5.2 0 1 1 4.7 11.6 M3 3.2v4.2h4.2",
    close:"M4 4l8 8M12 4l-8 8",
    texture:"M1.8 10.4c1.5-3.4 3.2-3.4 4.6-.2s3.1 3.2 4.6 0c.8-1.7 1.7-2.4 3.2-2.4",
    material:"M2.8 2.8h10.4v10.4H2.8Z M5.6 5.6h.01M10.4 5.6h.01M8 8h.01M5.6 10.4h.01M10.4 10.4h.01",
    effect:"M6.4 10.6a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8Z M9.6 13.2a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8Z",
    source:"M8 10.5V2.8 M5 5.6 8 2.6l3 3 M2.6 13.4h10.8",
    canvas:"M2.4 5V2.4H5 M11 2.4h2.6V5 M13.6 11v2.6H11 M5 13.6H2.4V11 M5.4 5.4h5.2v5.2H5.4Z",
    jump:"M6.5 3h6.5v6.5 M13 3 4 12",
    clipPath:"M4.5 1.8v8.4c0 .6.4 1 1 1h8.4 M1.8 4.5h8.4c.6 0 1 .4 1 1v8.4",
    mask:"M8 13.6A5.6 5.6 0 1 0 8 2.4a5.6 5.6 0 0 0 0 11.2Z M8 2.4v11.2",
    alpha:"M2.6 2.6h10.8v10.8H2.6Z M8 2.6v10.8 M2.6 8h10.8",
    clipTo:"M5.2 3.3c3-1.4 7.2-.2 7.6 3.5.4 3.5-2.8 6.2-6 5.9C3.9 12.4 2.3 10 2.7 7.5c.2-1.8 1-3.3 2.5-4.2Z M6.2 8h3.6",
    alphaTo:"M5.2 3.3c3-1.4 7.2-.2 7.6 3.5.4 3.5-2.8 6.2-6 5.9C3.9 12.4 2.3 10 2.7 7.5c.2-1.8 1-3.3 2.5-4.2Z M8 3v9.6",
    program:"M8 1.8v3.4 M8 10.8v3.4 M1.8 8h3.4 M10.8 8h3.4 M4 4l1.9 1.9 M10.1 10.1 12 12 M12 4l-1.9 1.9 M5.9 10.1 4 12",
    focus:"M2.5 6V2.5H6 M10 2.5h3.5V6 M13.5 10v3.5H10 M6 13.5H2.5V10 M8 9.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Z",
    target:"M8 13.6A5.6 5.6 0 1 0 8 2.4a5.6 5.6 0 0 0 0 11.2Z M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z",
    locate:"M8 1.6v2.6 M8 11.8v2.6 M1.6 8h2.6 M11.8 8h2.6 M8 11.6a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2Z",
    layers:"M8 2.2 14 5.4 8 8.6 2 5.4Z M2 8.2l6 3.2 6-3.2 M2 11l6 3.2 6-3.2",
    stack:"M3 4.5h10 M3 8h10 M3 11.5h10",
    info:"M8 14.2A6.2 6.2 0 1 0 8 1.8a6.2 6.2 0 0 0 0 12.4Z M8 7.2v4 M8 4.9h.01",
    merge:"M8 2.5v6.5 M4.5 6.5 8 10l3.5-3.5 M3 13.5h10",
    adjustment:"M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4Z M8 1.8v12.4A6.2 6.2 0 0 1 8 1.8Z",
    fill:"M3 9.5 8.5 4l4 4-5.5 5.5H3Z M10.5 13.5h3",
    stroke:"M2.5 12.5C5 6 9 11 13.5 3.5",
    blur:"M8 2.4c2.6 3 4.2 5.2 4.2 7.2a4.2 4.2 0 0 1-8.4 0c0-2 1.6-4.2 4.2-7.2Z",
    opacity:"M8 13.6A5.6 5.6 0 1 0 8 2.4Z M8 13.6A5.6 5.6 0 1 1 8 2.4"
  };
  function icon(name,cls=""){
    const svg=document.createElementNS(NS,"svg"),path=document.createElementNS(NS,"path");
    svg.setAttribute("viewBox","0 0 16 16");svg.setAttribute("aria-hidden","true");
    svg.setAttribute("class","lp-i lp-i-"+name+(cls?" "+cls:""));
    path.setAttribute("d",paths[name]||"");svg.append(path);return svg;
  }
  // el("div.cls#id",{attr:value,on:{click}},...children)
  function el(spec,props,...children){
    const m=/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i.exec(spec)||[];
    const node=document.createElement(m[1]||"div");
    for(const part of (m[2]||"").match(/[.#][\w-]+/g)||[]){
      if(part[0]===".")node.classList.add(part.slice(1));else node.id=part.slice(1);
    }
    if(props){
      for(const [k,v] of Object.entries(props)){
        if(v===undefined||v===null||v===false)continue;
        if(k==="on")for(const [type,fn] of Object.entries(v))node.addEventListener(type,fn);
        else if(k==="className")node.classList.add(...String(v).split(/\s+/).filter(Boolean));
        else if(k==="dataset")Object.assign(node.dataset,v);
        else if(k==="style")node.style.cssText=v;
        else if(k==="text")node.textContent=v;
        else if(k in node&&!k.includes("-")&&k!=="list"&&k!=="role")node[k]=v;
        else node.setAttribute(k,v===true?"":v);
      }
    }
    for(const child of children.flat()){
      if(child===null||child===undefined||child===false)continue;
      node.append(child instanceof Node?child:document.createTextNode(String(child)));
    }
    return node;
  }
  function button(cls,label,action,...children){
    const b=el("button"+cls,{type:"button",title:label,"aria-label":label},...children);
    if(action)b.dataset.act=action;return b;
  }
  // Names are shown exactly as the file writes them.
  const text=s=>String(s??"");
  // Shader numbers pass through f32 in the engine. Show the shortest decimal that maps to
  // the same f32, which is the value written in the file, without rounding it further.
  function fmtNumber(v){
    if(typeof v!=="number"||!Number.isFinite(v))return String(v);
    if(Number.isInteger(v))return String(v);
    const f=Math.fround(v);
    for(let p=1;p<=9;p++){const s=Number(v.toPrecision(p));if(Math.fround(s)===f)return String(s);}
    return String(v);
  }
  const isColor=v=>typeof v==="string"&&/^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|transparent$)/i.test(v.trim());
  // Values use the interface face with tabular figures; monospace is kept for identifiers.
  function paramValue(v,spec){
    const num=x=>el("span.lp-num",null,x);
    if(isColor(v))return el("span.lp-pv.lp-pv-color",null,el("i",{style:"--c:"+v}),num(v));
    if(Array.isArray(v)){
      if(v.length>=3&&v.length<=4&&v.every(x=>typeof x==="number"&&x>=0&&x<=1)&&spec?.type==="color")
        return el("span.lp-pv.lp-pv-color",null,el("i",{style:"--c:rgb("+v.slice(0,3).map(x=>Math.round(x*255)).join(" ")+")"}),num(v.map(fmtNumber).join(" ")));
      return el("span.lp-pv",null,num("("+v.map(fmtNumber).join(", ")+")"));
    }
    if(typeof v==="boolean")return el("span.lp-pv",null,v?"开":"关");
    if(typeof v==="number"&&spec&&spec.min!=null&&spec.max!=null){
      const lo=Number(spec.min),hi=Number(spec.max),t=hi>lo?Math.max(0,Math.min(1,(v-lo)/(hi-lo))):0;
      return el("span.lp-pv.lp-pv-range",null,num(fmtNumber(v)),el("i",{style:"--t:"+t.toFixed(3)}));
    }
    return el("span.lp-pv",null,num(fmtNumber(v)));
  }

  // Press and hold a control to preview, as in the current panel.
  function holdable(target,{start,end}){
    let held=null;
    const stop=()=>{if(held===null)return;const h=held;held=null;target.setAttribute("aria-pressed","false");
      if(typeof h==="number"&&target.hasPointerCapture?.(h))target.releasePointerCapture(h);end();};
    target.setAttribute("aria-pressed","false");
    target.addEventListener("pointerdown",e=>{
      if(e.button!==0||held!==null)return;
      e.preventDefault();e.stopPropagation();target.focus({preventScroll:true});
      target.setPointerCapture(e.pointerId);held=e.pointerId;target.setAttribute("aria-pressed","true");start();
    });
    for(const type of ["pointerup","pointercancel","lostpointercapture"])target.addEventListener(type,e=>{if(held===e.pointerId)stop()});
    target.addEventListener("keydown",e=>{
      if(e.key!==" "&&e.key!=="Enter")return;
      e.preventDefault();e.stopPropagation();
      if(e.repeat||held!==null)return;held=e.key;target.setAttribute("aria-pressed","true");start();
    });
    target.addEventListener("keyup",e=>{if(held===e.key){e.preventDefault();stop()}});
    target.addEventListener("blur",stop);
    target.addEventListener("contextmenu",e=>e.preventDefault());
    target.addEventListener("click",e=>e.stopPropagation());
    return stop;
  }

  // One floating card for hover details. Content builders run lazily.
  const card={el:null,anchor:null,timer:0,focusFrame:null,cancelPress:null};
  function cardHost(){return card.el??=document.getElementById("floatCard");}
  // Fixed overlays sit outside the padded workspace.
  function popupBounds(){
    const padding=getComputedStyle(document.body);
    const left=parseFloat(padding.paddingLeft)+8,right=innerWidth-parseFloat(padding.paddingRight)-8;
    const top=parseFloat(padding.paddingTop)+8,bottom=innerHeight-parseFloat(padding.paddingBottom)-8;
    return {left,right,top,bottom};
  }
  function placeCard(anchor){
    const host=cardHost(),r=anchor.getBoundingClientRect(),w=host.offsetWidth,h=host.offsetHeight;
    const {left,right,top,bottom}=popupBounds();
    // Fly out beside the side panel so the card never covers the rows being read.
    const panel=anchor.closest("aside")?.getBoundingClientRect()??r;
    let x=panel.left-w-10,y=r.top+r.height/2-h/2;
    if(x<left){
      // No room on the left, as on a narrow screen: attach the card below the row, or above it.
      const row=anchor.closest("[data-key]")?.getBoundingClientRect()??r;
      x=Math.max(left,Math.min(right-w,panel.left+8));
      y=row.bottom+6+h<=bottom?row.bottom+6:row.top-6-h;
    }
    y=Math.max(top,Math.min(bottom-h,y));
    host.style.transform="translate("+Math.round(x)+"px,"+Math.round(y)+"px)";
  }
  function showCard(anchor,build,delay=260){
    clearTimeout(card.timer);
    card.timer=setTimeout(()=>{
      card.timer=0;
      if(!anchor.isConnected||!anchor.getClientRects().length)return;
      card.anchor?.removeAttribute("aria-describedby");
      const host=cardHost();host.replaceChildren(build());host.hidden=false;card.anchor=anchor;anchor.setAttribute("aria-describedby",host.id);placeCard(anchor);
    },card.anchor?40:delay);
  }
  function hideCard(event){
    const wasVisible=card.anchor!==null;
    // Tab can scroll the focused row into view before its first frame.
    if(card.focusFrame!==null&&event?.type!=="scroll"){
      cancelAnimationFrame(card.focusFrame);card.focusFrame=null;
    }
    clearTimeout(card.timer);card.timer=0;card.cancelPress?.();
    card.anchor?.removeAttribute("aria-describedby");card.anchor=null;
    if(card.el){card.el.hidden=true;card.el.replaceChildren();}
    return wasVisible;
  }
  // Mouse hover or keyboard focus shows the card; on touch a long press does. The card is
  // information only, so the anchor keeps its own click.
  function hover(anchor,build){
    let press=0,pressed=false;
    const cancel=()=>{clearTimeout(press);press=0;if(card.cancelPress===cancel)card.cancelPress=null;};
    anchor.addEventListener("pointerenter",e=>{if(e.pointerType==="mouse")showCard(anchor,build)});
    anchor.addEventListener("pointerleave",e=>{cancel();if(e.pointerType==="mouse")hideCard();});
    anchor.addEventListener("pointerdown",e=>{
      hideCard();cancel();pressed=false;
      if(e.pointerType!=="mouse"){
        card.cancelPress=cancel;
        press=setTimeout(()=>{cancel();pressed=true;showCard(anchor,build,0);},450);
      }
    });
    for(const type of ["pointerup","pointercancel"])anchor.addEventListener(type,cancel);
    // The release after a long press must not also switch the shader.
    anchor.addEventListener("click",e=>{if(pressed){pressed=false;e.preventDefault();e.stopImmediatePropagation();}},true);
    anchor.addEventListener("contextmenu",e=>{if(pressed||press)e.preventDefault();});
    anchor.addEventListener("focus",()=>{
      if(!anchor.matches(":focus-visible"))return;
      card.focusFrame=requestAnimationFrame(()=>{
        card.focusFrame=null;
        if(anchor.matches(":focus-visible"))showCard(anchor,build,500);
      });
    });
    anchor.addEventListener("blur",hideCard);
  }

  // Pointer reordering among sibling rows. The caller decides which drops are allowed.
  class Reorder{
    constructor(scroll,{rowOf,itemOf,canDrop,commit}){
      Object.assign(this,{scroll,rowOf,itemOf,canDrop,commit});this.drag=null;this.ignoreClick=false;
      this.line=el("div.lp-drop",{hidden:true});
      scroll.append(this.line);
      // Esc can cancel a drag long before pointerup generates a click on its row.
      scroll.addEventListener("pointerdown",()=>{this.ignoreClick=false;},true);
      scroll.addEventListener("pointermove",e=>this.move(e));
      scroll.addEventListener("pointerup",e=>this.end(e));
      scroll.addEventListener("pointercancel",e=>this.cancel(e));
      scroll.addEventListener("lostpointercapture",e=>this.cancel(e));
      scroll.addEventListener("click",e=>{if(this.ignoreClick&&e.detail>0){e.stopPropagation();e.preventDefault();}},true);
    }
    start(e,handle,item){
      if(e.button!==0||this.drag)return;
      this.drag={id:e.pointerId,item,x:e.clientX,y:e.clientY,handle,active:false,frame:0,target:null,above:false};
      handle.setPointerCapture(e.pointerId);
    }
    move(e){
      const d=this.drag;if(!d||d.id!==e.pointerId)return;
      if(!d.active&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<5)return;
      if(!d.active){d.active=true;document.body.classList.add("lp-reordering");this.rowOf(d.item)?.classList.add("lp-dragging");hideCard();}
      d.x=e.clientX;d.y=e.clientY;this.mark();
      if(!d.frame)d.frame=requestAnimationFrame(()=>this.autoscroll());
    }
    mark(){
      const d=this.drag;d.target=null;this.line.hidden=true;this.line.classList.remove("lp-drop-bad");
      const row=document.elementFromPoint(d.x,d.y)?.closest("[data-key]");
      if(!row||!this.scroll.contains(row))return;
      const hit=this.itemOf(row);
      let target=hit;
      while(target&&target.parent!==d.item.parent)target=target.parent;
      if(!target||target===d.item)return;
      const targetRow=this.rowOf(target);if(!targetRow)return;
      // A direct hit uses the layer or shader row's midpoint. The line always borders the full branch.
      const branchBox=(targetRow.closest("li")||targetRow).getBoundingClientRect();
      const hitBox=target===hit?row.getBoundingClientRect():branchBox;
      const above=d.y<hitBox.top+hitBox.height/2;
      const ok=this.canDrop(d.item,target,above);
      const host=this.scroll.getBoundingClientRect();
      this.line.hidden=false;this.line.classList.toggle("lp-drop-bad",!ok);
      this.line.style.top=(above?branchBox.top:branchBox.bottom)-host.top+this.scroll.scrollTop-1+"px";
      this.line.style.setProperty("--d",targetRow.style.getPropertyValue("--d"));
      if(ok){d.target=target;d.above=above;}
    }
    autoscroll(){
      const d=this.drag;if(!d?.active)return;d.frame=0;
      const box=this.scroll.getBoundingClientRect();
      const delta=d.y<box.top+28?-10:d.y>box.bottom-28?10:0;
      if(delta){const old=this.scroll.scrollTop;this.scroll.scrollTop+=delta;this.mark();
        if(this.scroll.scrollTop!==old)d.frame=requestAnimationFrame(()=>this.autoscroll());}
    }
    end(e){
      const d=this.drag;if(!d||d.id!==e.pointerId)return;
      if(d.active){d.x=e.clientX;d.y=e.clientY;this.mark();}
      const {target,above,active,item}=d;this.clear();
      if(active){this.ignoreClick=true;if(target)this.commit(item,target,above);}
    }
    cancel(e){
      if(!this.drag||(e&&e.pointerId!==this.drag.id))return false;
      this.ignoreClick=true;
      this.clear();
      return true;
    }
    clear(){
      const d=this.drag;if(!d)return;this.drag=null;cancelAnimationFrame(d.frame);
      this.line.hidden=true;document.body.classList.remove("lp-reordering");
      this.rowOf(d.item)?.classList.remove("lp-dragging");
      if(d.handle.hasPointerCapture(d.id))d.handle.releasePointerCapture(d.id);
    }
  }

  function highlight(textValue,query){
    if(!query)return document.createTextNode(textValue);
    const i=textValue.toLowerCase().indexOf(query.toLowerCase());
    if(i<0)return document.createTextNode(textValue);
    const span=document.createDocumentFragment();
    span.append(textValue.slice(0,i),el("mark",null,textValue.slice(i,i+query.length)),textValue.slice(i+query.length));
    return span;
  }
  return {icon,el,button,text,paramValue,fmtNumber,holdable,hover,showCard,hideCard,popupBounds,Reorder,highlight};
})();
