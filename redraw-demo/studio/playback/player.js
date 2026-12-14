"use strict";

// The clock runs independently of frame delivery. Only the most recent target
// survives a slow frame. Settings and pause anchor to the last presented pixels.
class DrawingPlayer {
  constructor(scene,output){
    this.output=output;
    this.controller=new AbortController();
    this.session=StudioGpu.playback(scene,LayerStack.forScene(scene).renderState(),this.controller.signal);
    this.position=0;
    this.running=false;
    this.raf=0;
    this.session.ready.then(metrics=>{
      if(this.closed)return;
      if(!metrics.length)throw Error("当前没有可演示的内容");
      this.timeline=new PlaybackTimeline(metrics,scene);
      this.duration=this.timeline.suggested;
      this.output.settings(this.timeline,this.duration,this.position);
      this.running=!document.hidden;
      this.draw(0);
    }).catch(error=>this.fail(error));
  }
  fail(error){
    if(!this.closed&&error.name!=="AbortError")this.output.error(error);
  }
  schedule(){
    if(this.raf||this.closed||!this.timeline||this.job)return;
    this.raf=requestAnimationFrame(now=>{
      this.raf=0;
      // Avoid rendering faster than 60 Hz on high-refresh displays.
      if(this.running&&this.origin!=null){
        if(now+1<this.nextFrame){
          this.schedule();
          return;
        }
        this.nextFrame=Math.max(now,this.nextFrame+1000/60);
      }
      const elapsed=this.running&&this.origin!=null?Math.max(0,now-this.origin)/1000:0;
      const position=Math.min(1,this.anchor+elapsed/this.duration);
      this.draw(position);
    });
  }
  async draw(position){
    const cursor=this.timeline.at(position),view=this.output.viewport();
    const job=this.job=new AbortController();
    try{
      // During a pen lift the clock advances but the paper does not change.
      if(this.last?.index!==cursor.index||this.last.view!==view||this.last.progress!==cursor.progress){
        const {bitmap,tip}=await this.session.frame(view,cursor.index,cursor.progress,job.signal);
        if(this.job!==job){bitmap.close();return;}
        this.last={index:cursor.index,progress:cursor.progress,view};
        this.output.present(bitmap,tip);
      }
      this.position=position;
      if(this.running&&this.origin==null)this.startClock();
      if(position===1)this.running=false;
      this.output.time(position,this.duration);
      this.output.playing(this.running);
    }catch(error){
      if(this.job===job)this.fail(error);
    }finally{
      if(this.job===job){
        this.job=null;
        if(this.running)this.schedule();
      }
    }
  }
  cancel(){
    cancelAnimationFrame(this.raf);
    this.raf=0;
    this.job?.abort();
    this.job=null;
  }
  startClock(){
    this.origin=performance.now();
    this.nextFrame=this.origin+1000/60;
    this.anchor=this.position;
  }
  play(on){
    if(!this.timeline)return;
    if(!this.last&&!on){this.running=false;return;}
    this.cancel();
    this.running=on;
    this.output.playing(on);
    if(!on)return;
    if(this.position===1)this.seek(0);
    else{this.startClock();this.schedule();}
  }
  seek(position,running=this.running){
    this.cancel();
    this.output.jump();
    this.running=running;
    this.output.playing(running);
    this.anchor=position;
    this.origin=null;
    this.schedule();
  }
  step(direction){
    this.seek(this.timeline.step(this.position,direction),false);
  }
  configure(duration,emphasis){
    const t=this.timeline,cursor=t.at(this.position);
    this.cancel();
    if(emphasis!==t.emphasis){
      t.emphasize(emphasis);
      this.position=t.position(cursor);
    }
    this.duration=duration;
    this.output.settings(t,duration,this.position);
    this.output.time(this.position,duration);
    if(this.running){this.startClock();this.schedule();}
  }
  dispose(){
    this.closed=true;
    this.cancel();
    this.controller.abort();
    this.session.dispose();
  }
}
