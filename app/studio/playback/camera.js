"use strict";

// Camera poses are relative to the fitted paper. A point u on one axis
// projects to (u-.5)*zoom+offset, measured from the center of the stage.
class PlaybackCamera {
  static wide={zoom:1,x:0,y:0};
  static maxZoom=2.6;

  // Keep two measures of a passage. Time-weighted moments describe where
  // most drawing happens. The outer bounds protect even a single thin stroke.
  static sample(timeline,count){
    const {actions,boundaries}=timeline;
    const cells=[];
    let first=0;
    for(let i=0;i<count;i++){
      const start=i/count,end=(i+1)/count;
      while(first<actions.length&&boundaries[first+1]<=start)first++;
      const cell={left:1,top:1,right:0,bottom:0,mass:0,x:0,y:0,xx:0,yy:0,wide:false};
      for(let j=first;j<actions.length&&boundaries[j]<end;j++){
        const {bounds,contact}=actions[j];
        const {left,top,right,bottom}=bounds;
        const w=right-left,h=bottom-top;
        if(w<=0||h<=0)continue;
        const touch=boundaries[j]+contact*(boundaries[j+1]-boundaries[j]);
        const elapsed=Math.min(end,boundaries[j+1])-Math.max(start,touch);
        if(elapsed<=0)continue;
        // A broad wash before or after a detail has little bearing on its
        // focal point. Its full extent still constrains the camera at contact.
        const time=elapsed/(1+8*(w*w+h*h));
        const x=(left+right)/2,y=(top+bottom)/2;
        cell.mass+=time;
        cell.x+=time*x;
        cell.y+=time*y;
        // The variance of a uniform interval of width w is w²/12.
        cell.xx+=time*(x*x+w*w/12);
        cell.yy+=time*(y*y+h*h/12);
        cell.left=Math.min(cell.left,left);
        cell.top=Math.min(cell.top,top);
        cell.right=Math.max(cell.right,right);
        cell.bottom=Math.max(cell.bottom,bottom);
        cell.wide||=Math.max(w,h)>.72||w*h>.32;
      }
      cells.push(cell);
    }
    return cells;
  }

  static plan(timeline,duration,stageRatio=[1,1]){
    // Bound the work even for a manually entered, very long duration.
    const count=Math.min(32768,Math.ceil(duration/.15)),step=duration/count;
    if(duration<2.5)return {frames:[],step,peak:1};
    const cells=this.sample(timeline,count);
    const targets=this.focus(cells,step,stageRatio);
    const frames=this.smooth(targets,step,stageRatio);
    return {frames,step,peak:frames.reduce((peak,p)=>Math.max(peak,p.zoom),1)};
  }

  static focus(cells,step,stageRatio){
    const count=cells.length,[rx,ry]=stageRatio;
    const radius=Math.ceil(1.5/step),targets=[];
    let focusX=.5,focusY=.5,level=1;

    for(let i=0;i<count;i++){
      let mass=0,x=0,y=0,xx=0,yy=0;
      let left=1,right=0,top=1,bottom=0,wide=false;
      const seconds=(i+.5)*step;
      for(let j=Math.max(0,i-radius);j<=Math.min(count-1,i+radius);j++){
        const c=cells[j],dt=(j-i)*step;
        // Adjacent samples contribute to the curve during this entire cell.
        if(Math.abs(j-i)<=1){
          left=Math.min(left,c.left);right=Math.max(right,c.right);
          top=Math.min(top,c.top);bottom=Math.max(bottom,c.bottom);
          wide||=c.wide;
        }
        // Favor the next few strokes. The longer, lighter tail anticipates
        // changes of direction without chasing a single distant mark.
        const weight=Math.max(0,1-Math.abs(dt-.15)/.8)+.18*Math.max(0,1-Math.abs(dt)/1.5);
        mass+=c.mass*weight;
        x+=c.x*weight;y+=c.y*weight;
        xx+=c.xx*weight;yy+=c.yy*weight;
      }
      if(mass){
        x/=mass;y/=mass;
        const w=Math.sqrt(12*Math.max(0,xx/mass-x*x));
        const h=Math.sqrt(12*Math.max(0,yy/mass-y*y));
        const size=Math.max(w/rx,h/ry,.82*w,.82*h);
        const wanted=size>.59?1:Math.min(this.maxZoom,.8/(size+.105));
        if(Math.abs(wanted-level)>.24)level=wanted;
        // Keep the focus still within the central field. On a letterboxed
        // axis allow gentle movement without sliding the paper across the desk.
        if(Math.abs(x-focusX)*level>.15*Math.min(rx,1.6))focusX=x;
        if(Math.abs(y-focusY)*level>.15*Math.min(ry,1.6))focusY=y;
      }
      const bookend=i<2||i>=count-2||seconds<=.5||(count-i-.5)*step<=.8;
      const limit=wide||bookend?1:this.limit(right-left,bottom-top,stageRatio);
      targets.push({left,right,top,bottom,limit,zoom:level,cx:focusX,cy:focusY});
    }

    return targets;
  }

  // Hold one framing across nearby strokes. Pool adjacent intervals in pairs
  // so one stray mark cannot pull a long, settled shot towards its position.
  static holds(targets,step,stageRatio){
    const [rx,ry]=stageRatio;
    // Squared screen displacement, including the change of scale near a paper edge.
    const distance=(a,b)=>((a.x-b.x)/rx)**2+((a.y-b.y)/ry)**2+((a.zoom-b.zoom)*.4)**2;
    // A pan can briefly spread the focus across two parts. Keep the
    // magnification shared by both sides if the intervening strokes fit.
    const reach=Math.ceil(1/step);
    const peak=(i,direction)=>{
      let z=1;
      for(let k=1;k<=reach;k++){
        const p=targets[i+direction*k];
        if(!p||p.limit===1)break;
        z=Math.max(z,Math.min(p.zoom,p.limit));
      }
      return z;
    };
    let groups=targets.map((c,i)=>{
      const zoom=Math.min(c.limit,Math.max(c.zoom,Math.min(peak(i,-1),peak(i,1))));
      const pose=this.fit(zoom,(.5-c.cx)*zoom,(.5-c.cy)*zoom,c,stageRatio);
      return {...c,start:i,end:i+1,pose};
    });
    const join=(a,b,tolerance)=>{
      const left=Math.min(a.left,b.left),right=Math.max(a.right,b.right);
      const top=Math.min(a.top,b.top),bottom=Math.max(a.bottom,b.bottom);
      const limit=Math.min(a.limit,b.limit,this.limit(right-left,bottom-top,stageRatio));
      const wa=a.end-a.start,wb=b.end-b.start;
      const mean=key=>(a.pose[key]*wa+b.pose[key]*wb)/(wa+wb);
      const wanted=mean("zoom"),zoom=Math.min(limit,wanted);
      const pose=this.fit(zoom,mean("x")*zoom/wanted,mean("y")*zoom/wanted,
                          {left,top,right,bottom},stageRatio);
      // Weight framing error by dwell time, capped so small differences
      // can share the same pose even at slow playback speeds.
      const cost=distance(pose,a.pose)*Math.min(2,wa*step)+distance(pose,b.pose)*Math.min(2,wb*step);
      if(cost>tolerance)return null;
      return {left,right,top,bottom,limit,start:a.start,end:b.end,pose};
    };
    // First consolidate near-identical positions, then consider larger
    // sections. This keeps a transition from shifting an entire long hold.
    const threshold=.034;
    for(let tolerance=.002;;tolerance=Math.min(threshold,tolerance*2)){
      const next=[];
      for(let i=0;i<groups.length;){
        const pair=i+1<groups.length&&join(groups[i],groups[i+1],tolerance);
        next.push(pair||groups[i]);
        i+=pair?2:1;
      }
      if(tolerance>=threshold&&next.length===groups.length)return groups;
      groups=next;
    }
  }

  static smooth(targets,step,stageRatio){
    const count=targets.length,[rx,ry]=stageRatio;
    const frames=new Array(count);
    for(const {start,end,pose} of this.holds(targets,step,stageRatio)){
      frames.fill(pose,start,end);
    }
    // Move directly between the held poses. Only borrow as much time as
    // the distance requires, starting early enough to frame the new stroke.
    const panStep=.86*step,zoomStep=2.45*step;
    const move=(a,b,delta)=>Math.max(a-delta,Math.min(a+delta,b));
    for(const direction of [-1,1]){
      const start=direction<0?count-1:0;
      for(let i=start+direction;i>=0&&i<count;i+=direction){
        const from=frames[i-direction],p=frames[i];
        if(p===from)continue;
        const zoom=Math.min(targets[i].limit,move(from.zoom,p.zoom,zoomStep));
        const x=move(from.x,p.x,panStep*rx),y=move(from.y,p.y,panStep*ry);
        if(zoom!==p.zoom||x!==p.x||y!==p.y)frames[i]=this.fit(zoom,x,y,targets[i],stageRatio);
      }
    }
    return frames;
  }

  static limit(w,h,[rx,ry]){
    const span=Math.max(w/rx,h/ry);
    return span>0?Math.max(1,Math.min(this.maxZoom,.9/span)):this.maxZoom;
  }

  // Preserve context around the active strokes. The paper may move on an
  // otherwise letterboxed axis, but never completely away from stage center.
  static fit(zoom,x,y,box,[rx,ry]){
    if(zoom<=1)return this.wide;
    const margin=(zoom-1)/2;
    function offset(value,lo,hi,ratio){
      const inset=.04*ratio;
      const min=Math.max(-margin,(.5-lo)*zoom-ratio/2+Math.min(inset,lo*zoom));
      const max=Math.min(margin,(.5-hi)*zoom+ratio/2-Math.min(inset,(1-hi)*zoom));
      return Math.max(min,Math.min(max,value));
    }
    return {zoom,x:offset(x,box.left,box.right,rx),y:offset(y,box.top,box.bottom,ry)};
  }

  // A manual change of speed or camera setting can span several new actions.
  static mix(a,b,t,box,stageRatio){
    const f=t*t*(3-2*t);
    const zoom=a.zoom+(b.zoom-a.zoom)*f,x=a.x+(b.x-a.x)*f,y=a.y+(b.y-a.y)*f;
    if(!box)return {zoom,x,y};
    const limit=this.limit(box.right-box.left,box.bottom-box.top,stageRatio);
    return this.fit(Math.min(zoom,limit),x,y,box,stageRatio);
  }

  static at({frames,step},seconds){
    // A quadratic B-spline blends three safe poses with nonnegative weights.
    // It is continuous in velocity and deterministic when seeking backwards.
    const time=seconds/step,i=Math.floor(time);
    if(i<1||i+1>=frames.length)return this.wide;
    const a=frames[i-1],b=frames[i],c=frames[i+1],t=time-i;
    if(a===b&&b===c)return b;
    const first=(1-t)**2/2,last=t*t/2;
    const value=key=>b[key]+first*(a[key]-b[key])+last*(c[key]-b[key]);
    return {zoom:value("zoom"),x:value("x"),y:value("y")};
  }
}
