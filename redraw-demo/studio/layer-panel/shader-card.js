"use strict";
// The floating card describes one shader use and where its parameter values come from.
// A canvas filled with the live preview once the GPU has drawn it.
function shaderPreview(doc,d,w,h){
  const k=Math.min(2,Math.max(1,window.devicePixelRatio||1)),c=document.createElement("canvas");
  c.width=Math.round(w*k);c.height=Math.round(h*k);
  c.style.width=w+"px";c.style.height=h+"px";c.className="lp-preview";
  Promise.resolve(doc.table.preview(d,c.width,c.height)).then(bitmap=>{
    if(!c.isConnected)return;
    if(bitmap)c.getContext("2d").drawImage(bitmap,0,0);
    else c.closest("figure")?.remove();
  }).catch(error=>{
    const caption=c.closest("figure")?.querySelector("figcaption");
    if(caption){caption.textContent="预览失败";caption.title=String(error);c.hidden=true;}
  });
  return c;
}
// Chinese stays outside the monospace face; only file and function names use it.
function shaderCode(d){
  if(d.builtin)return [UI.el("span",null,"内置"),UI.el("code",null,d.builtin)];
  return [UI.el("code",null,d.file+(d.fn?" › "+d.fn+"()":""))];
}
function shaderPlace(d){return d.slotName+(d.order?" "+d.order:"");}

function describeBinding(doc,d){
  const box=UI.el("div.lp-desc.lp-desc-card",null,
    UI.el("div.lp-desc-head",null,
      UI.el("figure.lp-desc-figure",null,shaderPreview(doc,d,96,48),UI.el("figcaption",null,"预览")),
      UI.el("div.lp-desc-title",null,
        UI.el("span.lp-desc-kind",{dataset:{kind:d.kind}},UI.icon(d.kind),shaderPlace(d)),
        UI.el("b.lp-desc-name",null,d.name),
        UI.el("span.lp-desc-code",null,...shaderCode(d)))));
  const rows=[];
  const row=(k,...v)=>{const r=UI.el("div.lp-desc-row",null,UI.el("dt",null,k),UI.el("dd",null,...v));rows.push(r);return r;};
  for(const p of d.params){
    const r=row(UI.el("code",null,p.key),UI.paramValue(p.value,p.spec));
    // A value the instance does not set comes from the layout's default.
    if(p.explicit===false){r.classList.add("is-default");r.lastChild.append(UI.el("span.lp-default",null,"默认"));}
  }
  if(d.seed)row("种子",UI.el("span.lp-num",null,d.seed));
  if(d.radius)row("取样半径",UI.el("span.lp-num",null,UI.fmtNumber(d.radius)));
  if(d.guide)row("引导",guideGlyph(d.guide),UI.el("code",null,d.guide.id));
  if(d.tip)row("笔尖",UI.el("code",null,d.tip));
  for(const input of d.inputs)row(input.purpose,input.target?PanelModel.name(input.target):input.source||"透明");
  if(d.uses>1)row("共享",UI.el("span.lp-desc-uses",null,d.uses+" 处"));
  const state=!d.on?(d.defaultOff&&!d.changed?"默认关闭":"已关闭"):d.defaultOff?"默认关闭，已打开":null;
  if(state)row("状态",UI.el("span.lp-desc-state",null,state));
  // A brush texture has no single address; the brush list describes where it is used.
  if(d.usage)for(const [label,value] of d.usage)row(label,value);
  else row("地址",UI.el("code.lp-desc-address",null,d.address));
  box.append(UI.el("dl.lp-desc-list",null,...rows));
  return box;
}
function guideGlyph(guide){
  if(!guide.d)return null;
  const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg"),path=document.createElementNS(ns,"path");
  path.setAttribute("d",guide.d);svg.append(path);svg.setAttribute("class","lp-guide-glyph");svg.setAttribute("aria-hidden","true");
  document.body.append(svg);
  try{const b=path.getBBox(),pad=Math.max(b.width,b.height)*.08||1;svg.setAttribute("viewBox",[b.x-pad,b.y-pad,b.width+pad*2,b.height+pad*2].join(" "));}
  catch{svg.setAttribute("viewBox","0 0 100 100");}
  svg.remove();
  path.setAttribute("vector-effect","non-scaling-stroke");
  return svg;
}
