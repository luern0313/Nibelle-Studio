"use strict";
// Open pencil/pen strokes in SVG user space. No raster, DOM, coordinate snapping or reference image.
const BrushRenderer = (() => {
  const {fmt,xy,dist,mix,clamp,smooth,finite,parseSpine,spineTable,random,noise,hash,pairs,pressure,limits,defaults}=typeof module!=="undefined"&&module.exports?require("../renderer/shared/brush-sampling"):BrushSampling;
  // Centripetal direction, bounded handles: smooth vector edges even at high zoom.
  function smoothSide(pts){
    const out=[];
    for(let i=0;i+1<pts.length;i++){
      const p=pts[i],q=pts[i+1],u=pts[Math.max(0,i-1)],v=pts[Math.min(pts.length-1,i+2)];
      const len=dist(p,q),a=len/(3*Math.max(len,dist(u,q),1e-8)),b=len/(3*Math.max(len,dist(p,v),1e-8));
      out.push("C"+xy([p[0]+(q[0]-u[0])*a,p[1]+(q[1]-u[1])*a])+" "+
        xy([q[0]-(v[0]-p[0])*b,q[1]-(v[1]-p[1])*b])+" "+xy(q));
    }
    return out.join("");
  }
  function swath(start,end,step,section,events=[]){
    const a=[],b=[],n=Math.max(3,Math.ceil((end-start)/step));
    if(n>50000)throw Error("Too many brush sections; increase the brush scale or split the stroke");
    const stations=Array.from({length:n+1},(_,i)=>mix(start,end,i/n));
    for(const s of events)if(s>start&&s<end)stations.push(s);
    stations.sort((x,y)=>x-y);
    for(let i=0;i<stations.length;i++){
      const s=stations[i];
      if(i&&s-stations[i-1]<1e-9)continue;
      const [l,r]=section(s,(s-start)/(end-start));a.push(l);b.push(r);
    }
    b.reverse();
    return "M"+xy(a[0])+smoothSide(a)+"L"+xy(b[0])+smoothSide(b)+"Z";
  }
  function render(stroke,settings={},options={}){
    for(const k of Object.keys(settings))if(!Object.hasOwn(defaults,k))throw Error("Unknown brush setting "+k);
    const cfg={...defaults,...settings};
    for(const [k,range] of Object.entries(limits))cfg[k]=finite(cfg[k],k,...range);
    const size=finite(stroke.size,"stroke-width",.01,1000);
    const strength=finite(options.strength??1,"strength",0,2);
    const seed=hash(stroke.id+"|"+(stroke.seed??0)+"|"+(options.seedOffset??0));
    const prof=pairs(stroke.pressure??"0:1 1:1","pressure");
    const gaps=pairs(stroke.gaps,"gaps",true);
    const guide=spineTable(parseSpine(stroke.d)),len=guide.length;
    if(!guide.at)return [];
    const events=prof.map(([t])=>t*len);
    const widthAt=s=>size*pressure(prof,clamp(s/len,0,1));
    const step=Math.max(.16,Math.min(3,cfg.stride/5,cfg.grain/3));
    function frame(s){
      const [x,y,nx,ny]=guide.at(s),width=widthAt(s);
      const pin=smooth(clamp(Math.min(s,len-s)/Math.min(len*.21,cfg.stride*.65),0,1));
      const shift=strength*cfg.wander*pin*noise(seed,0,s,cfg.stride);
      const w=width*.5*Math.max(.12,1+strength*cfg.variation*noise(seed,1,s,cfg.stride*.73));
      const l=w*Math.max(.1,1+strength*cfg.roughness*(1+cfg.bias)*noise(seed,2,s,cfg.grain));
      const r=w*Math.max(.1,1+strength*cfg.roughness*(1-cfg.bias)*noise(seed,3,s,cfg.grain*1.17));
      return t=>[x+nx*(shift+mix(-r,l,t)),y+ny*(shift+mix(-r,l,t))];
    }
    // Breaks shorten continuously as strength approaches zero; each exposed end runs out of ink.
    const spans=[];let start=0;
    if(strength>0)for(const [a,b] of gaps){
      const mid=(a+b)*len/2,half=(b-a)*len*Math.min(1,strength)/2;
      if(mid-half>start)spans.push([start,mid-half]);start=mid+half;
    }
    if(start<len)spans.push([start,len]);
    let pigment="",dryEdges="",graphite="";
    for(const [lo,hi] of spans){
      const fade=Math.min(size*1.8,(hi-lo)*.25)*Math.min(strength,1);
      function tip(s){
        return Math.min(lo>0?smooth(clamp((s-lo)/Math.max(.001,fade),0,1)):1,
                        hi<len?smooth(clamp((hi-s)/Math.max(.001,fade),0,1)):1);
      }
      pigment+=swath(lo,hi,step,s=>{const p=frame(s),w=tip(s);return [p(.5-w/2),p(.5+w/2)]},events);
      if(!strength||!cfg.dryness)continue;
      // Longitudinal voids run with the nib, bounded inside the ribbon. No texture bitmap.
      const spacing=Math.max(4,size*3.4,cfg.grain*2.2);
      let pos=lo+fade+spacing*(.15+.55*random(seed,4,Math.round(lo)));
      for(let i=0;pos<hi-fade;i++){
        const key=Math.round(lo*19)+i;
        const left=pos,right=left+spacing*(.20+.65*random(seed,5,key));
        pos=right+spacing*(.10+1.22*random(seed,4,key));
        if(right>=hi-fade||random(seed,6,key)>cfg.dryness)continue;
        const lane=.14+.19*random(seed,7,key),extent=cfg.dryness*Math.min(1.4,strength)*.094;
        pigment+=swath(left,right,step*.7,(s,t)=>{
          const p=frame(s),w=extent*Math.sin(Math.PI*t)**1.6;
          const tilt=.06*t+.025*noise(seed,9,s,cfg.grain);
          return [p(lane+tilt-w*.54),p(lane+tilt+w)];
        });
        if(random(seed,10,key)<.48)
          dryEdges+=swath(left,right,step,(s,t)=>{const p=frame(s),w=.085*Math.sin(Math.PI*t)*Math.min(1,strength);
            return [p(1.045),p(1.045+w)]});
      }
      // A denser strip of graphite on the opposite side of the nib. Its inner edge changes with
      // loading over distance; it stays clear of the voids and tapers at each authored pen lift.
      if(cfg.dryness>.35){
        graphite+=swath(lo,hi,step,(s,t)=>{
          const f=frame(s),taper=tip(s),v=.65+.14*noise(seed,12,s,cfg.stride*.68);
          const end=Math.min(1,t*10,(1-t)*10);
          return [f(.5+(v-.5)*taper),f(.5+(v-.5+(.965-v)*end)*taper)];
        });
      }
    }
    const layers=[];
    const bodyAlpha=clamp(1-strength*(1-cfg.flow),0,1);
    if(pigment)layers.push({d:pigment,opacity:bodyAlpha*(graphite?1-.17*cfg.dryness*Math.min(strength,1):1)});
    if(graphite)layers.push({d:graphite,opacity:.44*cfg.dryness*Math.min(strength,1)*cfg.flow});
    if(dryEdges)layers.push({d:dryEdges,opacity:.32*cfg.flow});
    return layers;
  }
  // A paper surface belongs to local drawing coordinates, not to a stroke's random stream.
  // Apply it after compositing graphite layers, once, so deposited pigment shares one grain.
  function compile(stroke,settings={},options={}){
    const layers=render(stroke,settings,options);
    const a=clamp((settings.tooth??0)*(options.strength??1),0,1);
    if(!a||!layers.length)return {layers,paper:null};
    const scale=Number(settings.paperScale??defaults.paperScale);
    const id=options.filterId||"br-paper-"+hash(stroke.id).toString(16);
    if(!/^[a-zA-Z_][\w.-]*$/.test(id))throw Error("Invalid paper filter id");
    const values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  "+fmt(3.7*a)+" "+fmt(2.3*a)+" 0 0 "+fmt(1-3.38*a);
    const xml='<filter xmlns="http://www.w3.org/2000/svg" id="'+id+
      '" x="-15%" y="-15%" width="130%" height="130%" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">'+
      '<feTurbulence type="fractalNoise" baseFrequency="'+fmt(.73/scale)+' '+fmt(1.13/scale)+'" numOctaves="2" seed="31"/>'+
      '<feColorMatrix type="matrix" values="'+values+'" result="paper"/>'+
      '<feComposite in="SourceGraphic" in2="paper" operator="in"/></filter>';
    return {layers,paper:{id,xml}};
  }
  return {render,compile,parseSpine,defaults,
    sampling:{spineTable,pairs,pressure,noise,hash,finite,limits,clamp,smooth}};
})();
if(typeof module!=="undefined"&&module.exports)module.exports=BrushRenderer;
if(typeof require!=="undefined"&&require.main===module){
  try{
    const fs=require("node:fs"),jobs=JSON.parse(fs.readFileSync(0,"utf8"));
    const results=jobs.map(job=>{try{return BrushRenderer.compile(job.stroke,job.settings,job.options)}
      catch(e){throw Error(job.stroke.id+": "+e.message)}});
    process.stdout.write(JSON.stringify(results));
  }catch(e){console.error(e.message);process.exitCode=1}
}
