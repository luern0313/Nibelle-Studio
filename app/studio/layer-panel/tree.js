"use strict";

function buildTools(panel,find,fold){
  const roles=UI.el("div.lp-roles",{role:"group","aria-label":"按用途显示"});
  const solo=UI.el("button.lp-tool.lp-solo",{type:"button",title:"只显示选中层（Alt + 单击眼睛）","aria-pressed":"false",dataset:{act:"solo"}},"独显");
  const reset=UI.button(".lp-tool.lp-tool-icon","恢复初始顺序、显隐与效果开关","reset",UI.icon("restore"));
  const actions=UI.el("div.lp-actions",null,find,fold,solo,reset);
  const bar=UI.el("div.lp-tools",null,roles,actions);
  bar.addEventListener("click",e=>{
    const {doc,app}=panel;if(!doc)return;
    const role=e.target.closest("[data-role]")?.dataset.role;
    if(role){app.commit(doc.stack.toggleRole(role));return}
    const act=e.target.closest("[data-act]")?.dataset.act;
    if(act==="solo"){
      if(doc.stack.solo)app.commit(doc.stack.exitSolo());
      else if(doc.stack.selected)app.commit(doc.stack.isolate(doc.stack.selected));
    }
    if(act==="reset")app.commit(doc.stack.reset());
  });
  return {el:bar,open(doc){
    roles.replaceChildren();
    for(const [role,label] of Object.entries(LayerModel.roleNames)){
      if(!doc.stack.available.has(role))continue;
      roles.append(UI.el("button.lp-role",{type:"button",dataset:{role},title:"显示或隐藏"+label,"aria-pressed":"true"},UI.el("i"),label));
    }
  },update(doc){
    for(const b of roles.children)b.setAttribute("aria-pressed",String(!doc.stack.off.has(b.dataset.role)));
    solo.disabled=!doc.stack.selected&&!doc.stack.solo;
    solo.setAttribute("aria-pressed",String(!!doc.stack.solo));
    reset.disabled=!doc.stack.modified;
  }};
}

class LayerTree{
  constructor(host,menu,app){
    this.host=host;this.app=app;this.rows=new Map();this.doc=null;this.thumbnails=null;this.query="";
    this.menu=menu;this.menuRow=null;
    this.shown=false;this.scrollTop=0;this.ctxFrame=0;
    this.allMasks=new WeakSet();
    this.searchFolds=new Map();
    const find=UI.button(".lp-tool.lp-tool-icon","查找图层","find",UI.icon("search"));
    const fold=UI.button(".lp-tool.lp-tool-icon","全部折叠","collapse",UI.icon("collapse"));
    this.tools=buildTools(this,find,fold);
    this.tools.el.addEventListener("click",e=>{
      const act=e.target.closest("[data-act]")?.dataset.act;
      if(!this.doc)return;
      if(act==="find")this.toggleFind();
      if(act==="collapse"){for(const item of this.doc.stack.items.values())this.setOpen(item,false);this.render();this.scroll.scrollTop=0;}
    });
    this.input=UI.el("input",{type:"search",placeholder:"图层名称或 ID","aria-label":"查找图层",spellcheck:false});
    this.found=UI.el("output.lpA-found");
    this.findBar=UI.el("div.lpA-find",{hidden:true},UI.icon("search"),this.input,this.found,
      UI.button(".lpA-find-close","关闭查找","closefind",UI.icon("close")));
    this.input.addEventListener("input",()=>{this.searchFolds.clear();this.query=this.input.value.trim();this.render();this.scroll.scrollTop=0;});
    this.input.addEventListener("keydown",e=>{
      if(e.isComposing||e.keyCode===229)return;
      if(e.key==="Escape"){e.preventDefault();this.toggleFind(false);}
      if(e.key==="ArrowDown"||e.key==="Enter"){
        e.preventDefault();
        const row=this.visibleRows().find(r=>!this.query||PanelModel.matches(this.itemOf(r),this.query));
        this.focusRow(row);
      }
    });
    this.findBar.addEventListener("click",e=>{if(e.target.closest('[data-act="closefind"]'))this.toggleFind(false);});
    this.soloBar=UI.el("div.lp-solobar",{hidden:true});
    this.soloBar.addEventListener("click",e=>{if(e.target.closest('[data-act="unsolo"]')&&this.doc.stack.solo)this.app.commit(this.doc.stack.exitSolo());});
    this.context=UI.el("nav.lpA-context",{hidden:true,"aria-label":"所在的组"});
    this.context.addEventListener("click",e=>{
      const key=e.target.closest("[data-crumb]")?.dataset.crumb,item=key&&this.doc.stack.items.get(key);
      if(item)this.focusRow(this.rows.get(item),"start");
    });
    const tree=UI.el("ul.lpA-tree",{role:"tree","aria-label":"绘制顺序，上方的层画在前面"});
    const scroll=UI.el("div.lpA-scroll.lp-scroll",null,this.context,tree);
    scroll.addEventListener("scroll",()=>{
      if(!this.shown)return;
      if(!this.ctxFrame)this.ctxFrame=requestAnimationFrame(()=>{this.ctxFrame=0;this.updateContext();});
    },{passive:true});
    // A native tooltip only when the name is cut off.
    tree.addEventListener("pointerover",e=>{
      const label=e.target.closest?.(".lpA-label");
      if(!label)return;
      if(label.scrollWidth>label.clientWidth)label.title=label.textContent;else label.removeAttribute("title");
    });
    host.append(this.tools.el,this.findBar,this.soloBar,scroll);
    this.bindTree(scroll,tree);
  }
  bindTree(scroll,tree){
    this.scroll=scroll;this.tree=tree;
    tree.addEventListener("click",e=>this.onClick(e));
    tree.addEventListener("dblclick",e=>this.onDoubleClick(e));
    tree.addEventListener("keydown",e=>this.onKey(e));
    tree.addEventListener("pointerdown",e=>this.onPointerDown(e));
    tree.addEventListener("contextmenu",e=>this.openMenu(e));
    this.menu.addEventListener("focusout",e=>{if(!this.menu.contains(e.relatedTarget))this.closeMenu();});
    this.menuReference=this.menu.querySelector("#layerMenuId");
    this.copyReference=this.menu.querySelector("button");
    this.copyReference.onclick=()=>{
      const value=this.copyReference.value;
      this.closeMenu(true);
      this.app.copyLayerReference(value);
    };
    this.reorder=new UI.Reorder(scroll,{
      rowOf:item=>this.rows.get(item),itemOf:row=>this.itemOf(row),
      canDrop:(a,b,above)=>!this.doc.stack.solo&&this.doc.stack.proposedOrder(a,b,above)!==null,
      commit:(a,b,above)=>this.app.commit(this.doc.stack.move(a,b,above))
    });
  }
  itemOf(row){return row&&this.doc?.stack.items.get(row.dataset.key)}
  openMenu(e){
    if(e.defaultPrevented||e.pointerType==="touch"||this.stopMask||this.reorder.drag)return;
    // Shader rows share the owner's key. Only layer rows have their own reference.
    const row=e.target.closest(".layer-row");
    if(!row||e.target.closest(".lpA-moremask"))return;
    e.preventDefault();
    this.closeMenu();
    UI.hideCard();
    const ref=PanelModel.layerReference(this.itemOf(row)),menu=this.menu;
    this.menuRow=row;
    row.classList.add("is-menu-target");
    this.menuReference.textContent=ref.value;
    this.copyReference.querySelector("span").textContent="复制"+ref.label;
    this.copyReference.value=ref.value;
    menu.hidden=false;
    menu.title=this.menuReference.scrollWidth>this.menuReference.clientWidth?ref.value:"";
    const {left,right,top,bottom}=UI.popupBounds(),w=menu.offsetWidth,h=menu.offsetHeight;
    const {clientX:x,clientY:y}=e;
    menu.style.left=Math.max(left,x+w>right?x-w:x)+"px";
    menu.style.top=Math.max(top,y+h>bottom?y-h:y)+"px";
    this.copyReference.focus({preventScroll:true});
  }
  closeMenu(restoreFocus=false){
    const row=this.menuRow;
    if(!row)return false;
    this.menuRow=null;
    row.classList.remove("is-menu-target");
    this.menu.hidden=true;
    if(restoreFocus)row.focus({preventScroll:true});
    return true;
  }
  isOpen(item){
    if(!this.keep)return item.open;
    return this.searchFolds.get(item)??(item.open||item.children.some(c=>this.keep.has(c)));
  }
  setOpen(item,on){
    if(this.keep)this.searchFolds.set(item,on);
    else item.open=on;
  }
  onDoubleClick(e){
    if(e.button!==0||this.reorder.ignoreClick||e.target.closest("button"))return;
    const row=e.target.closest(".lp-treeitem[aria-expanded]");
    if(row)this.act("fold",this.itemOf(row),e,row);
  }
  toggleFind(on=this.findBar.hidden){
    this.findBar.hidden=!on;
    this.tools.el.querySelector('[data-act="find"]').setAttribute("aria-pressed",String(on));
    if(on){this.input.value=this.query;this.input.focus();this.input.select();}
    else{
      if(this.query){this.query="";this.input.value="";this.render();}
      this.tools.el.querySelector('[data-act="find"]').focus({preventScroll:true});
    }
  }
  open(doc,thumbnails,saved={}){
    this.searchFolds.clear();this.keep=null;delete this.context.dataset.chain;
    this.doc=doc;this.thumbnails=thumbnails;this.query=saved.query??"";
    this.scrollTop=saved.scroll??0;
    this.findBar.hidden=!(saved.find||this.query);this.input.value=this.query;
    this.tools.el.querySelector('[data-act="find"]').setAttribute("aria-pressed",String(!this.findBar.hidden));
    this.tools.open(doc);this.render();
  }
  // A hidden list has no scroll range. Restore only after the rows and find bar are laid out.
  setVisible(shown){
    if(this.shown===shown)return;
    this.shown=shown;
    if(shown){
      this.scroll.scrollTop=this.scrollTop;
      this.updateContext();
    }else{
      cancelAnimationFrame(this.ctxFrame);this.ctxFrame=0;
    }
  }
  rememberScroll(){if(this.shown)this.scrollTop=this.scroll.scrollTop;}
  save(){return {scroll:this.scrollTop,query:this.query,find:!this.findBar.hidden};}
  select(item){
    const previous=this.doc.stack.selected;
    if(previous===item)return;
    this.doc.stack.selected=item;
    for(const changed of [previous,item]){
      const row=this.rows.get(changed);
      if(row)this.rowState(row,changed);
    }
    this.updateSelection();
    this.app.selectionChanged();
  }
  scrollToSelected(){
    const row=this.rows.get(this.doc?.stack.selected);
    row?.scrollIntoView({block:"center"});
    return row;
  }
  reveal(item,{focus=true}={}){
    if(this.query||!this.rows.has(item)){
      this.searchFolds.clear();this.query="";this.input.value="";
      // The root's fold controls its shaders; top-level layers are always in the tree.
      for(const p of PanelModel.ancestors(item))if(p.parent)p.open=true;
      this.doc.stack.selected=item;
      this.render();
      this.app.selectionChanged();
    }else this.select(item);
    const row=this.scrollToSelected();
    if(row){
      row.classList.remove("is-flash");void row.offsetWidth;row.classList.add("is-flash");
      if(focus)row.focus({preventScroll:true});
    }
  }
  render(){
    if(!this.doc)return;
    const active=document.activeElement,focus=this.focusedKey(),act=active?.dataset?.act,binding=active?.dataset?.binding;
    this.cancelInteraction();this.rows.clear();
    const keep=this.query?this.matchSet():null;
    this.keep=keep;
    const items=[];
    const root=this.doc.stack.root;
    if(root.node.bindings?.length&&!keep)items.push(this.rootRow(root));
    items.push(...this.list(root,0));
    this.tree.replaceChildren(...items);
    this.found.textContent=keep?(keep.hits?keep.hits+" 项":"无结果"):"";
    this.update();if(this.shown)this.updateContext();
    const shader=binding&&this.tree.querySelector('[data-binding="'+CSS.escape(binding)+'"]');
    if(shader)shader.focus({preventScroll:true});else this.restoreFocus(focus,act);
  }
  matchSet(){
    const set=new Set();let hits=0;
    for(const item of this.doc.stack.items.values()){
      if(!item.parent||!PanelModel.matches(item,this.query))continue;
      hits++;set.add(item);for(const p of PanelModel.ancestors(item))set.add(p);
    }
    set.hits=hits;return set;
  }
  list(parent,depth){
    const out=[];
    for(let i=parent.children.length-1;i>=0;i--){
      const item=parent.children[i];
      if(this.keep&&!this.keep.has(item))continue;
      out.push(this.node(item,depth));
    }
    return out;
  }
  node(item,depth){
    const uses=PanelModel.bindings(this.doc,item),open=this.isOpen(item);
    return UI.el("li.lpA-li",{role:"none",style:"--d:"+depth},this.row(item,depth,uses,open),
      open?this.children(item,depth+1,uses):null);
  }
  children(item,depth,uses){
    const rows=uses.map(d=>this.shaderRow(d,depth));
    // The canvas row owns its filters; top-level layers stay in the main tree.
    if(item.parent)rows.push(...this.list(item,depth));
    return rows.length?UI.el("ul.lpA-ul",{role:"group"},...rows):null;
  }
  // Filters on the root run after every layer is composited.
  rootRow(root){
    const uses=PanelModel.bindings(this.doc,root),open=this.isOpen(root);
    const row=UI.el("div.lpA-row.lpA-root.lp-treeitem",{role:"treeitem",tabIndex:-1,dataset:{key:root.key},"aria-level":1,"aria-expanded":String(open),style:"--d:0"},
      UI.el("span.lpA-eye.lpA-eye-none"),this.foldButton("整幅画面",open),
      UI.el("span.lpA-pics",null,UI.el("span.lp-pic.lp-pic-canvas",null,UI.icon("canvas"))),
      UI.el("span.lpA-body",null,UI.el("span.lpA-name",null,UI.el("span.lpA-label",null,"整幅画面")),this.meta(root,uses)));
    if(root.node.a.id)row.dataset.layerId=root.node.a.id;
    this.rows.set(root,row);
    return UI.el("li.lpA-li.lpA-rootli",{role:"none",style:"--d:0"},row,open?this.children(root,1,uses):null);
  }
  foldButton(name,open){
    return UI.el("button.lpA-fold",{type:"button",dataset:{act:"fold",action:"fold"},"aria-expanded":String(open),"aria-label":(open?"折叠 ":"展开 ")+name},UI.icon("chevron"));
  }
  row(item,depth,uses,open){
    const name=PanelModel.name(item),group=PanelModel.isGroup(item),fold=this.canFold(item);
    const row=UI.el("div.lpA-row.lp-treeitem.layer-row",{role:"treeitem",tabIndex:-1,dataset:{key:item.key},"aria-level":depth+1,style:"--d:"+depth});
    if(item.node.a.id)row.dataset.layerId=item.node.a.id;
    row.dataset.layerType=item.node.type;
    if(fold)row.setAttribute("aria-expanded",String(open));
    row.classList.toggle("is-group",group);
    const eye=UI.button(".lpA-eye","","eye");this.updateEye(eye,item);
    eye.dataset.action="eye";
    const foldButton=fold?this.foldButton(name,open):UI.el("span.lpA-fold");
    const pics=UI.el("span.lpA-pics",null,this.picture(item,34,".layer-thumbnail"));
    const masks=item.masks;
    const shown=masks.length>2&&!this.allMasks.has(item)?masks.slice(0,1):masks;
    for(const ref of shown)pics.append(this.maskButton(item,ref,masks.length>1?22:26));
    if(shown.length<masks.length)pics.append(UI.el("button.lpA-moremask",{type:"button",dataset:{act:"moremasks"},title:"显示全部 "+masks.length+" 个遮罩"},"+"+(masks.length-shown.length)));
    const label=UI.el("span.lpA-label.layer-name",{dataset:{action:"select"}},UI.highlight(name,this.query));
    const line=UI.el("span.lpA-name",null,label,group?UI.el("span.lpA-count",null,item.children.length):null);
    if(item.node.type==="adjustmentLayer")line.append(UI.el("span.lpA-layer-type",null,"调整图层"));
    const body=UI.el("span.lpA-body",null,line);
    const meta=this.meta(item,uses);if(meta)body.append(meta);
    row.append(eye,UI.el("span.lpA-guides",{"aria-hidden":"true"}),foldButton,pics,body,
      UI.button(".lpA-grip","拖动调整 "+name+" 的顺序（Alt + ↑ / ↓）","grip",UI.icon("grip")));
    row.lastElementChild.dataset.action="grip";
    row.lastElementChild.setAttribute("aria-keyshortcuts","Alt+ArrowUp Alt+ArrowDown");
    this.rows.set(item,row);
    return row;
  }
  meta(item,uses){
    const parts=[];
    const brush=PanelModel.brushLabel(this.doc,item);
    if(brush)parts.push(UI.el("span.lpA-sub.lpA-brush.layer-brush",null,UI.icon("stroke"),brush));
    if(uses.length){
      const first=uses[0],chip=UI.el("span.lpA-preview",{dataset:{kind:first.kind}},UI.icon(first.kind),UI.el("span",null,first.name));
      chip.classList.toggle("is-off",!first.on);
      parts.push(chip);
      if(uses.length>1)parts.push(UI.el("span.lpA-overflow",{"aria-label":"另有 "+(uses.length-1)+" 个 Shader"},"+"+(uses.length-1)));
    }
    return parts.length?UI.el("span.lpA-meta",null,...parts):null;
  }
  shaderRow(d,depth){
    const toggle=UI.el("button.lpA-shader",{type:"button",dataset:{act:"fx",address:d.address,binding:d.address,kind:d.kind},
      "aria-pressed":String(d.on),"aria-label":shaderPlace(d)+" "+d.name},UI.icon(d.on?"eye":"off","lpA-shader-eye"),
      UI.el("span.lp-kind",null,UI.icon(d.kind)),UI.el("span.lpA-shader-name",null,d.name));
    UI.hover(toggle,()=>describeBinding(this.doc,PanelModel.describe(this.doc,d)));
    const sources=d.inputs.map(input=>this.sourceChip(input));
    return UI.el("li.lpA-use",{dataset:{key:d.item.key},style:"--d:"+depth},toggle,
      sources.length?UI.el("div.lpA-sources",null,...sources):null);
  }
  sourceChip(input){
    const src=input.target,name=src?PanelModel.name(src):input.source||"透明";
    const label=input.purpose+" / "+name;
    const chip=UI.el("button.lp-chip.lp-chip-source.shader-source",{type:"button",
      dataset:{act:"source",...(input.source?{source:input.source}:{}),...(input.name?{input:input.name}:{})},
      disabled:!src,title:input.source||label,"aria-label":src?"定位取样来源 "+label:label},
      UI.icon("source"),UI.el("span",null,input.purpose),UI.el("span",null,name));
    if(src){
      chip.addEventListener("pointerenter",()=>this.rows.get(src)?.classList.add("is-target"));
      chip.addEventListener("pointerleave",()=>this.rows.get(src)?.classList.remove("is-target"));
    }
    return chip;
  }
  act(act,item,e,control){
    if(act==="moremasks"){this.allMasks.add(item);this.render();return true;}
    const s=this.doc.stack;
    // The canvas row only selects the whole drawing; it cannot be hidden, isolated or moved.
    if(!item.parent){
      if(act==="select"){this.select(null);return true;}
      if(act==="eye"||act==="grip")return true;
    }
    switch(act){
      case "eye":this.app.commit(e.altKey?s.isolate(item):s.toggleEye(item));return true;
      case "fold":this.setOpen(item,!this.isOpen(item));this.render();this.restoreFocus(item.key,control.dataset.act);return true;
      case "select":
        if(s.solo&&s.solo!==item){this.app.commit(s.isolate(item));return true}
        this.select(item);return true;
      case "fx":this.app.commit(s.toggleBinding(control.dataset.address));return true;
      case "source":{const target=this.doc.named.get(control.dataset.source);if(target)this.reveal(target);return true}
    }
    return false;
  }
  update(){
    for(const [item,row] of this.rows){this.rowState(row,item);this.updateEye(row.querySelector('[data-act="eye"]'),item);}
    this.updateSelection();
  }
  updateSelection(){
    // One row stays in the tab order so the tree can be reached from the keyboard.
    const entry=this.rows.get(this.doc.stack.selected)??this.tree.querySelector(".lp-treeitem");
    const previous=this.tree.querySelector('.lp-treeitem[tabindex="0"]');
    if(previous!==entry){
      if(previous)previous.tabIndex=-1;
      if(entry)entry.tabIndex=0;
    }
    this.tools.update(this.doc);
    const s=this.doc.stack,sel=s.selected;
    // Darken the guide of the group that holds the selected layer.
    for(const li of this.tree.querySelectorAll(".has-guide"))li.classList.remove("has-guide");
    if(sel?.parent?.parent)this.rows.get(sel.parent)?.parentElement?.classList.add("has-guide");
    this.soloBar.hidden=!s.solo;
    if(s.solo)this.soloBar.replaceChildren(UI.icon("target"),UI.el("span",null,"独显"),UI.el("b",null,PanelModel.name(s.solo)),
      UI.el("button.lp-linkbtn",{type:"button",dataset:{act:"unsolo"}},"退出"));
  }
  updateContext(){
    if(!this.doc||this.keep){this.context.hidden=true;return;}
    const rows=this.visibleRows();if(!rows.length){this.context.hidden=true;return;}
    const top=this.context.hidden?this.scroll.getBoundingClientRect().top:this.context.getBoundingClientRect().bottom;
    let lo=0,hi=rows.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].getBoundingClientRect().bottom<=top+2)lo=mid+1;else hi=mid;}
    const item=this.itemOf(rows[lo]);
    const chain=item?PanelModel.ancestors(item).filter(a=>a.parent&&this.rows.get(a)?.getBoundingClientRect().top<top-2):[];
    if(!chain.length){this.context.hidden=true;return;}
    const key=chain.map(a=>a.key).join(",");
    if(this.context.dataset.chain!==key){
      this.context.dataset.chain=key;
      const parts=[];
      chain.forEach((a,i)=>{if(i)parts.push(UI.icon("chevron","lpA-sep"));parts.push(UI.el("button",{type:"button",dataset:{crumb:a.key}},PanelModel.name(a)));});
      this.context.replaceChildren(UI.icon("layers","lpA-ctxicon"),...parts);
    }
    this.context.hidden=false;
  }
  cancelGesture(){
    if(this.closeMenu(true))return true;
    if(!this.stopMask)return this.reorder.cancel();
    this.stopMask();
    return true;
  }
  cancelInteraction(){
    this.closeMenu();
    this.stopMask?.();
    this.reorder.clear();
    UI.hideCard();
  }
  close(){
    this.setVisible(false);this.cancelInteraction();
    this.rows.clear();this.tree.replaceChildren();this.doc=null;this.thumbnails=null;
  }
  refresh(edit){if(edit?.rebuild)this.render();else this.update();}
  focusedKey(){return document.activeElement?.closest?.("[data-key]")?.dataset.key}
  restoreFocus(key,act){
    if(!key)return;
    const row=this.tree.querySelector('[data-key="'+key+'"]');
    const target=act?row?.querySelector('[data-act="'+act+'"]'):row;
    (target||row)?.focus({preventScroll:true});
  }
  eyeIcon(item){
    const changed=item.visible!==item.originalVisible;
    const eye=UI.icon(item.visible?"eye":"off");
    eye.classList.toggle("lp-changed",changed);
    return eye;
  }
  eyeLabel(item){return (item.visible?"隐藏 ":"显示 ")+PanelModel.name(item)}
  rowState(row,item){
    const s=this.doc.stack;
    row.classList.toggle("is-sel",item===s.selected);
    row.classList.toggle("is-dim",!item.shown);
    row.classList.toggle("is-hidden",!item.visible);
    row.classList.toggle("is-solo",item===s.solo);
    row.classList.toggle("is-in-solo",!!s.solo&&(item===s.solo||PanelModel.ancestors(item).includes(s.solo)));
    row.setAttribute("aria-selected",String(item===s.selected));
  }
  updateEye(button,item){
    if(!button)return;
    const want=String(item.visible)+(item.visible!==item.originalVisible);
    if(button.dataset.state===want)return;
    button.dataset.state=want;button.replaceChildren(this.eyeIcon(item));
    button.title=this.eyeLabel(item)+"（Alt + 单击独显）";button.setAttribute("aria-label",this.eyeLabel(item));
    button.setAttribute("aria-pressed",String(item.visible));
  }
  onClick(e){
    const control=e.target.closest("[data-act]"),row=e.target.closest("[data-key]");
    if(!row||!this.tree.contains(row))return;
    const item=this.itemOf(row);if(!item)return;
    const act=control?.dataset.act;
    if(act==="grip"||act==="mask")return;
    if(act&&this.act(act,item,e,control))return;
    if(!act||act==="row")this.act("select",item,e,row);
  }
  onPointerDown(e){
    if(e.target.closest('[data-act="mask"]'))return;
    const grip=e.target.closest('[data-act="grip"]');
    const row=e.target.closest("[data-key]");
    if(!row||this.doc.stack.solo||!this.itemOf(row)?.parent)return;
    const body=!grip&&e.pointerType==="mouse"&&!e.target.closest("button,input")&&row.matches(".lp-treeitem");
    if(grip||body)this.reorder.start(e,grip||row,this.itemOf(row));
  }
  visibleRows(){return [...this.tree.querySelectorAll(".lp-treeitem")];}
  focusRow(row,block="nearest"){
    if(!row)return;
    row.focus({preventScroll:true});
    row.scrollIntoView({block});
  }
  onKey(e){
    const row=e.target.closest(".lp-treeitem");if(!row)return;
    const item=this.itemOf(row);if(!item)return;
    if(e.target!==row&&!(e.altKey&&e.key.startsWith("Arrow")))return;
    const rows=this.visibleRows(),i=rows.indexOf(row),s=this.doc.stack;
    if(e.altKey&&(e.key==="ArrowUp"||e.key==="ArrowDown")){
      e.preventDefault();if(!item.parent)return;
      const sib=item.parent.children,up=e.key==="ArrowUp";
      const edit=s.move(item,sib[sib.indexOf(item)+(up?1:-1)],up);
      if(edit){this.app.commit(edit);this.focusRow(this.rows.get(item));}
      return;
    }
    switch(e.key){
      case "ArrowDown":e.preventDefault();this.focusRow(rows[i+1]);break;
      case "ArrowUp":e.preventDefault();this.focusRow(rows[i-1]);break;
      case "Home":e.preventDefault();this.focusRow(rows[0]);break;
      case "End":e.preventDefault();this.focusRow(rows.at(-1));break;
      case "ArrowRight":
        e.preventDefault();
        if(this.canFold(item)&&!this.isOpen(item)){this.setOpen(item,true);this.render();this.restoreFocus(item.key);}
        else if(rows[i+1]&&this.itemOf(rows[i+1])?.parent===item)this.focusRow(rows[i+1]);
        break;
      case "ArrowLeft":
        e.preventDefault();
        if(this.canFold(item)&&this.isOpen(item)){this.setOpen(item,false);this.render();this.restoreFocus(item.key);}
        else if(item.parent?.parent)this.focusRow(this.rows.get(item.parent));
        break;
      case " ":e.preventDefault();this.act("eye",item,e,row);this.restoreFocus(item.key);break;
      case "Enter":e.preventDefault();this.act("select",item,e,row);break;
    }
  }
  canFold(item){return item.children.length>0||PanelModel.layerBindings(item).length>0;}
  maskButton(item,ref,css,extra=""){
    const b=UI.el("button.lp-mask"+extra,{type:"button",dataset:{act:"mask",action:"mask-preview",kind:ref.kind},title:ref.name+" #"+ref.id+"（按住在画布查看）","aria-label":PanelModel.name(item)+" "+ref.name+" "+ref.id+"，按住查看"},
      this.thumbnails.slot(item,{kind:ref.kind,css}),UI.el("span.lp-mask-glyph",null,UI.icon(ref.icon)));
    const stop=UI.holdable(b,{
      start:()=>{this.stopMask?.();this.stopMask=stop;this.app.showMask(item,ref.kind);},
      end:()=>{this.stopMask=null;this.app.hideMask();}
    });
    return b;
  }
  picture(item,css,cls=""){
    if(item.node.type==="adjustmentLayer")return UI.el("span.lp-pic.lp-adjust-pic"+cls,{title:"调整图层"},UI.icon("adjustment"));
    const group=PanelModel.isGroup(item);
    return UI.el("span.lp-pic"+(group?".lp-pic-group":"")+cls,null,this.thumbnails.slot(item,{css}));
  }
}
