"use strict";

// The strip owns its controls and focus. A document is identified only by its stable ID.
function createTabStrip(tabList,stage,welcomeOpen,fileIcon,{activate,close}){
  const rows=new Map();
  let activeId=null,tabId=0;

  function add(id,name,title){
    const element=document.createElement("div"),button=document.createElement("button"),closeButton=document.createElement("button");
    element.className="document-tab";element.setAttribute("role","presentation");
    button.type=closeButton.type="button";
    button.id="document-tab-"+(++tabId);
    button.setAttribute("role","tab");button.setAttribute("aria-controls","stage");
    button.innerHTML=fileIcon+"<span></span>";
    const label=button.lastElementChild;
    label.textContent=name;button.title=title||name;
    closeButton.className="close-tab";closeButton.textContent="×";
    closeButton.title=closeButton.ariaLabel="关闭 "+name;
    const row={id,element,button,close:closeButton,label};
    button.onclick=()=>activate(id);
    closeButton.onclick=e=>{
      if(e.detail===0&&revealIfClipped(row,element))return;
      close(id);
    };
    closeButton.onkeydown=e=>{
      if(e.repeat&&(e.key==="Enter"||e.key===" "))e.preventDefault();
    };
    element.onmousedown=e=>{if(e.button===1)e.preventDefault();};
    element.onauxclick=e=>{
      if(e.button!==1)return;
      e.preventDefault();
      close(id,id!==activeId);
    };
    rows.set(id,row);
    element.append(button,closeButton);tabList.append(element);
  }
  function select(id){
    activeId=id;
    for(const [key,row] of rows){
      const selected=key===id;
      row.element.classList.toggle("active",selected);
      row.button.setAttribute("aria-selected",String(selected));
      row.button.tabIndex=selected?0:-1;
      if(selected)row.label.id="filename";
      else row.label.removeAttribute("id");
    }
    const active=rows.get(id);
    if(active){
      stage.setAttribute("aria-labelledby",active.button.id);
      active.element.scrollIntoView({block:"nearest",inline:"nearest"});
    }else stage.removeAttribute("aria-labelledby");
  }
  function focusActive(fallback=welcomeOpen){
    (rows.get(activeId)?.button??fallback).focus({preventScroll:true});
  }
  function tabControlVisible(button){
    const strip=tabList.getBoundingClientRect();
    const box=button.getBoundingClientRect();
    // Scrolling to an edge can leave a fractional pixel outside the strip.
    return box.left>=strip.left-1&&box.right<=strip.right+1;
  }
  function revealIfClipped(tab,control){
    if(tabControlVisible(control))return false;
    tab.element.scrollIntoView({block:"nearest",inline:"nearest"});
    return true;
  }
  function remove(id,preserve){
    const removed=rows.get(id),focused=document.activeElement;
    const restore=preserve&&tabList.contains(focused)&&focused!==tabList;
    const index=restore?[...rows.keys()].indexOf(id):-1;
    rows.delete(id);
    removed.element.remove();
    if(!preserve){
      rows.get(activeId)?.element.scrollIntoView({block:"nearest",inline:"nearest"});
      focusActive();
    }else if(restore)restoreTabFocus(focused,removed,index);
  }
  function restoreTabFocus(focused,removed,index){
    // A surviving tab can slide offscreen. Never redirect Delete to another drawing.
    if(focused.isConnected&&tabControlVisible(focused))return;
    if(!focused.isConnected){
      const control=focused===removed.close?"close":"button";
      const tabs=[...rows.values()];
      for(const tab of [tabs[index],tabs[index-1]]){
        if(tab&&tabControlVisible(tab[control]))return tab[control].focus({preventScroll:true});
      }
    }
    (activeId?stage:welcomeOpen).focus({preventScroll:true});
  }

  tabList.addEventListener("wheel",e=>{
    const mode=e.deltaMode;
    if(e.deltaX||!e.deltaY||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    const {clientWidth,scrollWidth,scrollLeft}=tabList;
    if(scrollWidth<=clientWidth)return;
    const unit=mode===WheelEvent.DOM_DELTA_LINE?parseFloat(getComputedStyle(tabList).lineHeight):
      mode===WheelEvent.DOM_DELTA_PAGE?clientWidth:1;
    tabList.scrollLeft=scrollLeft+e.deltaY*unit;
    if(tabList.scrollLeft!==scrollLeft)e.preventDefault();
  },{passive:false});
  tabList.onkeydown=async e=>{
    const tabs=[...rows.values()];
    const index=tabs.findIndex(tab=>tab.button===e.target);
    if(index<0)return;
    if(e.key==="Delete"){
      e.preventDefault();
      if(e.repeat)return;
      const tab=tabs[index];
      if(!revealIfClipped(tab,tab.button))close(tab.id);
      return;
    }
    const next={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1}[e.key];
    if(next===undefined)return;
    e.preventDefault();
    const id=tabs[next].id;
    if(await activate(id)&&activeId===id)focusActive();
  };
  function setTitle(id,title){rows.get(id).button.title=title;}
  return {add,select,remove,focusActive,setTitle};
}
