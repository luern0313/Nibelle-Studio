"use strict";

// Each entry describes one isolated movement. The GPU owns its geometry.
// All distances are measured in document space, independent of the viewport.
class PlaybackTimeline {
  constructor(metrics,scene){
    const diagonal=Math.hypot(scene.width,scene.height);
    const actions=this.actions=[];
    let last=null;
    // GpuDisplay.begin_playback supplies packed canvas-space action metrics.
    const stride=13;
    for(let i=0;i<metrics.length;i+=stride){
      const [kind,travel,span,width,bend,x,y,endX,endY,left,top,right,bottom]=metrics.subarray(i,i+stride);
      const shift=last?Math.hypot(x-last.x,y-last.y)/diagonal:0;
      const size=span/diagonal;
      const repeated=last&&kind===last.kind&&size<.05&&last.size<.05&&shift<.07;
      const lift=kind===2||!last?0:.018+Math.min(.13,shift*.4);
      const ink=kind===0;
      // An opening wash should not keep the audience waiting on blank paper.
      const paper=kind===1&&!last&&size>.55;
      const draw=kind===2 ? .36 : Math.min(paper ? .55 : 3,.065+travel/diagonal*(ink?2.2:1.05)*(1+bend*.6));
      const weight=kind===2||paper?1:Math.min(3.5,.17+size*10+Math.min(.6,width/diagonal*(ink?75:3)));
      const bounds={left:left/scene.width,top:top/scene.height,right:right/scene.width,bottom:bottom/scene.height};
      actions.push({duration:draw+lift,contact:lift/(draw+lift),weight:repeated?weight*.45:weight,bounds});
      last=kind===2?null:{x:endX,y:endY,kind,size};
    }
    this.natural=actions.reduce((sum,a)=>sum+a.duration,0);
    this.boundaries=new Float64Array(actions.length+1);
    this.emphasize(true);
  }
  get count(){return this.actions.length;}
  get suggested(){return Math.min(60,this.natural);}
  emphasize(enabled){
    this.emphasis=enabled;
    const ends=this.boundaries;
    let sum=0;
    for(const [i,a] of this.actions.entries()){
      sum+=a.duration*(enabled?a.weight:1);
      ends[i+1]=sum;
    }
    for(let i=1;i<ends.length;i++)ends[i]/=sum;
  }
  at(position){
    const ends=this.boundaries;
    let lo=0,hi=this.count;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(ends[mid+1]<=position)lo=mid+1;
      else hi=mid;
    }
    if(lo===this.count)return {index:lo,phase:0,progress:0};
    const phase=(position-ends[lo])/(ends[lo+1]-ends[lo]);
    const {contact}=this.actions[lo];
    const t=Math.max(0,(phase-contact)/(1-contact));
    // Ease contact and lift without stopping in the middle of a continuous line.
    const progress=t*(.55+.45*t*(3-2*t));
    return {index:lo,phase,progress};
  }
  position({index,phase}){
    const ends=this.boundaries;
    return phase?ends[index]+phase*(ends[index+1]-ends[index]):ends[index];
  }
  step(position,direction){
    const {index,phase}=this.at(position);
    const target=direction>0?index+1:phase>0?index:index-1;
    return this.boundaries[Math.max(0,Math.min(this.count,target))];
  }
}
