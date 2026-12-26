"use strict";

class PlaybackView {
  constructor(dialog,restore,report){
    this.dialog=dialog;
    this.restore=restore;
    this.report=report;
    const find=selector=>dialog.querySelector(selector);
    const button=name=>find('[data-pb="'+name+'"]');
    this.stage=find(".pb-stage");
    this.paper=find(".pb-paper");
    this.loading=find(".pb-loading");
    this.canvas=find("canvas");
    this.context=this.canvas.getContext("bitmaprenderer");
    this.tip=find(".pb-tip");
    this.bar=find(".pb-bar");
    this.menu=find("#playbackSettings");
    this.speed=button("speed");
    this.toggle=button("toggle");
    this.full=button("full");
    this.camera=button("camera");
    this.tracking=true;
    this.camera.onclick=()=>{
      this.tracking=!this.tracking;
      this.camera.setAttribute("aria-pressed",String(this.tracking));
      this.reframe(this.player.position*this.player.duration);
    };
    this.clock=find(".pb-time");
    this.range=find("input[type=range]");
    this.scrub=null;
    this.length=find("#playbackLength");
    this.emphasis=find("input[type=checkbox]");
    this.rates=Array.from(this.menu.querySelectorAll("[data-rate]"));
    this.observer=new ResizeObserver(()=>this.resize());

    button("exit").onclick=()=>this.close();
    this.full.hidden=!document.fullscreenEnabled;
    this.full.onclick=()=>this.fullscreen();
    this.toggle.onclick=()=>this.player.play(!this.player.running);
    button("restart").onclick=()=>this.player.seek(0,true);
    this.speed.onclick=()=>this.showMenu(this.menu.hidden);
    for(const b of this.rates)b.onclick=()=>this.setDuration(this.player.timeline.natural/Number(b.dataset.rate));
    this.length.onfocus=()=>this.length.select();
    this.length.onchange=()=>this.commitLength();
    this.length.onkeydown=e=>{
      if(e.key==="Enter"){e.preventDefault();this.length.blur();this.speed.focus();}
      if(e.key==="Escape")this.length.value=this.length.defaultValue;
    };
    this.emphasis.onchange=()=>this.setDuration(this.player.duration);

    this.range.onpointerdown=e=>{
      if(e.button!==0||this.scrub||this.range.disabled||!this.player)return;
      this.range.setPointerCapture(e.pointerId);
      this.scrub={id:e.pointerId,resume:this.player.running};
      this.player.play(false);
    };
    this.range.oninput=()=>{
      if(!this.player||this.range.disabled)return;
      this.readout(this.range.valueAsNumber,this.player.duration);
      this.player.seek(this.range.valueAsNumber);
    };
    this.range.onpointerup=this.range.onpointercancel=this.range.onlostpointercapture=e=>this.finishScrub(e);
    dialog.onkeydown=e=>this.key(e);
    dialog.oncancel=e=>{
      e.preventDefault();
      if(!this.menu.hidden){this.showMenu(false);this.speed.focus();}
      else if(document.fullscreenElement)this.fullscreen();
      else this.close();
    };
    dialog.onpointerdown=e=>{
      if(!this.menu.contains(e.target)&&!this.speed.contains(e.target))this.showMenu(false);
      this.wake();
    };
    dialog.onfocusin=dialog.onpointermove=()=>this.wake();
    this.bar.onfocusout=e=>{
      if(!this.bar.contains(e.relatedTarget))this.showMenu(false);
    };
    this.syncFullscreen=()=>{
      const on=Boolean(document.fullscreenElement);
      if(!on)this.ownFullscreen=false;
      this.full.dataset.on=on;
      this.full.ariaLabel=on?"退出全屏":"全屏";
      this.full.title=this.full.ariaLabel+" (F)";
      this.resize();
    };
  }

  get active(){return this.dialog.open;}
  finishScrub(event){
    const drag=this.scrub;
    if(!drag||(event&&event.pointerId!==drag.id))return;
    this.scrub=null;
    if(this.range.hasPointerCapture(drag.id))this.range.releasePointerCapture(drag.id);
    if(event)this.player.seek(this.range.valueAsNumber,drag.resume);
  }
  open(scene){
    this.scene=scene;
    this.track=null;
    this.density=1;
    this.jump();
    this.pose=PlaybackCamera.wide;
    this.paper.style.transform="";
    this.tip.hidden=this.paper.hidden=true;
    this.loading.hidden=false;
    this.enable(false);
    this.showMenu(false);
    this.time(0,0);
    this.playing(false);
    this.dialog.showModal();
    this.syncFullscreen();
    this.observer.observe(this.stage);
    document.addEventListener("fullscreenchange",this.syncFullscreen);
    this.player=new DrawingPlayer(scene,this);
  }
  close(){
    if(!this.active)return;
    this.finishScrub();
    this.observer.disconnect();
    document.removeEventListener("fullscreenchange",this.syncFullscreen);
    clearTimeout(this.timer);
    this.player.dispose();
    this.player=this.scene=this.view=null;
    this.canvas.width=this.canvas.height=1;
    this.dialog.close();
    if(this.ownFullscreen&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
    this.ownFullscreen=false;
    this.restore();
  }
  error(error){
    this.close();
    this.report(error);
  }
  async fullscreen(){
    if(!document.fullscreenEnabled)return;
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else{
        await document.documentElement.requestFullscreen();
        if(this.active)this.ownFullscreen=true;
        else await document.exitFullscreen();
      }
    }catch{
      this.full.title="浏览器未允许全屏";
    }
  }
  resize(){
    if(!this.active)return;
    const {width:w,height:h}=this.scene;
    const k=window.devicePixelRatio||1;
    const stageWidth=this.stage.clientWidth,stageHeight=this.stage.clientHeight;
    const scale=Math.min(stageWidth/w,stageHeight/h);
    if(!scale)return;
    const fitWidth=Math.max(1,Math.round(w*scale*k)),fitHeight=Math.max(1,Math.round(h*scale*k));
    this.paperWidth=fitWidth/k;
    this.paperHeight=fitHeight/k;
    this.paper.style.width=this.paperWidth+"px";
    this.paper.style.height=this.paperHeight+"px";
    const ratios=[Math.max(1,stageWidth/this.paperWidth),Math.max(1,stageHeight/this.paperHeight)];
    if(this.track&&ratios.some((r,i)=>r!==this.stageRatio[i])){
      this.track=PlaybackCamera.plan(this.player.timeline,this.player.duration,ratios);
      this.jump();
    }
    this.stageRatio=ratios;

    // Use spare pixels for fine lines on smaller papers. Keep the sampling
    // grid fixed across camera moves, seeks and speed changes. Never reduce
    // native resolution or supersample beyond a 1080p pixel budget.
    const density=Math.min(this.density,Math.sqrt(1920*1080/(fitWidth*fitHeight)));
    const factor=density>=1.15?density:1;
    const width=Math.round(fitWidth*factor),height=Math.round(fitHeight*factor);
    if(this.track)this.frameAt(this.player.position*this.player.duration);
    if(this.view?.width===width&&this.view.height===height)return;
    this.view={width,height,matrix:[width/w,0,0,height/h,0,0]};
    if(this.player?.last){
      this.tip.hidden=true;
      this.player.seek(this.player.position);
    }
  }
  viewport(){return this.view;}
  jump(){
    this.blend=null;
    this.paper.style.transition=this.tip.style.transition="";
  }
  reframe(seconds){
    this.jump();
    if(this.player.running)this.blend={start:seconds,from:this.pose};
    else this.paper.style.transition=this.tip.style.transition="transform .45s ease";
    this.frameAt(seconds);
  }
  frameAt(seconds){
    let pose=this.tracking?PlaybackCamera.at(this.track,seconds):PlaybackCamera.wide;
    if(this.blend){
      const t=(seconds-this.blend.start)/.5;
      if(t>=1||seconds>=this.player.duration)this.blend=null;
      else{
        const {timeline,duration}=this.player;
        const action=timeline.actions[timeline.at(seconds/duration).index];
        pose=PlaybackCamera.mix(this.blend.from,pose,Math.max(0,t),action?.bounds,this.stageRatio);
      }
    }
    this.pose=pose;
    const {zoom,x,y}=pose;
    // The camera constrains the drawing itself. Either edge may cross the
    // window independently, even when some paper margin is still visible.
    this.paper.style.transform=zoom===1?"":"translate("+x*100+"%,"+y*100+"%) scale("+zoom+")";
    if(!this.tip.hidden){
      const [tx,ty]=this.tipPosition;
      this.tip.style.transform="translate("+tx*this.paperWidth+"px,"+ty*this.paperHeight+"px) scale("+1/zoom+")";
    }
  }
  present(bitmap,tip){
    if(this.canvas.width!==bitmap.width)this.canvas.width=bitmap.width;
    if(this.canvas.height!==bitmap.height)this.canvas.height=bitmap.height;
    this.context.transferFromImageBitmap(bitmap);
    if(!this.loading.hidden){
      this.enable(true);
      this.loading.hidden=true;
      this.toggle.focus({preventScroll:true});
    }
    this.paper.hidden=false;
    const [x,y]=tip;
    this.tip.hidden=!(x>=0&&x<=this.scene.width&&y>=0&&y<=this.scene.height);
    if(!this.tip.hidden)this.tipPosition=[x/this.scene.width,y/this.scene.height];
  }
  enable(ready){
    for(const control of this.bar.querySelectorAll("input,button:not([data-pb=exit])"))control.disabled=!ready;
  }
  static format(seconds){
    const pad=v=>String(v).padStart(2,"0");
    return pad(Math.floor(seconds/60))+":"+pad(Math.floor(seconds%60));
  }
  time(position,duration){
    if(this.track)this.frameAt(position*duration);
    this.readout(position,duration);
  }
  readout(position,duration){
    this.range.value=position;
    this.range.style.setProperty("--done",position*100+"%");
    const total=Math.ceil(duration);
    const text=PlaybackView.format(position===1?total:position*duration)+" / "+PlaybackView.format(total);
    if(this.clock.textContent!==text){
      this.clock.textContent=text;
      this.range.setAttribute("aria-valuetext",text);
    }
  }
  playing(running){
    if(this.toggle.dataset.on===String(running))return;
    if(running)this.paper.style.transition=this.tip.style.transition="";
    this.toggle.dataset.on=running;
    this.toggle.ariaLabel=running?"暂停":"播放";
    this.toggle.title=this.toggle.ariaLabel+" (空格)";
    this.wake();
  }
  setDuration(seconds){
    this.player.configure(seconds,this.emphasis.checked);
  }
  commitLength(){
    const value=this.length.value.trim();
    const match=/^(?:(\d+):([0-5]?\d)|(\d+))$/.exec(value);
    const seconds=match&&(match[3]?Number(match[3]):Number(match[1])*60+Number(match[2]));
    if(this.player&&seconds>0&&Number.isSafeInteger(seconds))this.setDuration(seconds);
    else this.length.value=this.length.defaultValue;
  }
  settings(timeline,duration,position){
    const updating=Boolean(this.track);
    this.track=PlaybackCamera.plan(timeline,duration,this.stageRatio);
    if(updating)this.reframe(position*duration);
    else if(this.tracking&&this.track.peak>1){
      this.density=this.track.peak;
      this.resize();
    }
    this.length.defaultValue=this.length.value=PlaybackView.format(Math.ceil(duration));
    this.emphasis.checked=timeline.emphasis;
    for(const b of this.rates){
      const seconds=timeline.natural/Number(b.dataset.rate);
      b.setAttribute("aria-pressed",String(seconds===duration));
      b.title=PlaybackView.format(Math.ceil(seconds));
    }
  }
  showMenu(on){
    this.menu.hidden=!on;
    this.speed.setAttribute("aria-expanded",String(on));
    this.wake();
  }
  wake(){
    clearTimeout(this.timer);
    this.dialog.classList.remove("idle");
    if(!this.player?.running||!this.menu.hidden||this.scrub)return;
    this.timer=setTimeout(()=>{
      if(!this.bar.matches(":hover"))this.dialog.classList.add("idle");
    },2000);
  }
  key(e){
    const p=this.player;
    if(e.target===this.length||e.altKey||e.ctrlKey||e.metaKey||!p?.timeline)return;
    const key=e.key;
    if(key===" "){
      if(this.menu.contains(e.target))return;
      if(!e.repeat)p.play(!p.running);
    }else if(key==="ArrowLeft"||key==="ArrowRight"){
      const direction=key==="ArrowLeft"?-1:1;
      if(p.running)p.seek(Math.max(0,Math.min(1,p.position+direction*5/p.duration)));
      else p.step(direction);
    }else if(key==="Home"||key==="End")p.seek(key==="Home"?0:1);
    else if(key.toLowerCase()==="f"){if(!e.repeat)this.fullscreen();}
    else return;
    e.preventDefault();
    this.wake();
  }
}
