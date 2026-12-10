"use strict";
// Shared stroke measurement and reproducible noise in document coordinates.
const BrushSampling=(()=>{
  const numberPattern = /[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/y;
  const fmt = x => Number(x.toFixed(3)).toString();
  const xy = p => fmt(p[0])+" "+fmt(p[1]);
  const dist = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  const mix = (a,b,t) => a+(b-a)*t;
  const lerp = (a,b,t) => [mix(a[0],b[0],t),mix(a[1],b[1],t)];
  const clamp = (x,a,b) => Math.max(a,Math.min(b,x));
  const smooth = x => x*x*(3-2*x);
  function finite(v,label,min,max){
    if(v==null || String(v).trim()==="" || !Number.isFinite(Number(v)) || v<min || v>max)
      throw Error(label+" must be in ["+min+", "+max+"]");
    return Number(v);
  }
  function parseSpine(d){
    const tokens=[];
    for(let i=0;i<d.length;){
      if(/[\s,]/.test(d[i])){i++;continue}
      if(/[a-z]/i.test(d[i])){tokens.push(d[i++]);continue}
      numberPattern.lastIndex=i;
      const match=numberPattern.exec(d);
      if(!match||!Number.isFinite(+match[0]))throw Error("Invalid path at "+i);
      tokens.push(+match[0]);i=numberPattern.lastIndex;
    }
    const sizes={M:2,L:2,H:1,V:1,Q:4,T:2,C:6,S:4};
    const curves=[];
    let p=[0,0],cmd="",begun=false,lastC=null,lastQ=null;
    for(let i=0;i<tokens.length;){
      if(typeof tokens[i]==="string")cmd=tokens[i++];
      const op=cmd.toUpperCase(),n=sizes[op];
      if(!n || (!begun&&op!=="M"))throw Error("Expected one open M/L/H/V/Q/T/C/S path; found "+cmd);
      const vals=tokens.slice(i,i+n);
      if(vals.length!==n||vals.some(v=>typeof v!=="number"))throw Error("Missing coordinates for "+cmd);
      i+=n;
      const relative=cmd!==op;
      const point=j=>[vals[j]+(relative?p[0]:0),vals[j+1]+(relative?p[1]:0)];
      if(op==="M"){
        if(begun)throw Error("Use one element per pen lift");
        begun=true;p=point(0);cmd=relative?"l":"L";continue;
      }
      let end;
      if(op==="H")end=[vals[0]+(relative?p[0]:0),p[1]];
      else if(op==="V")end=[p[0],vals[0]+(relative?p[1]:0)];
      else end=point(n-2);
      const reflect=q=>q?[2*p[0]-q[0],2*p[1]-q[1]]:p;
      if(op==="C"||op==="S"){
        const a=op==="C"?point(0):reflect(lastC);lastC=point(n-4);
        curves.push([p,a,lastC,end]);lastQ=null;
      }else if(op==="Q"||op==="T"){
        lastQ=op==="Q"?point(0):reflect(lastQ);lastC=null;
        curves.push([p,lerp(p,lastQ,2/3),lerp(end,lastQ,2/3),end]);
      }else{
        curves.push([p,lerp(p,end,1/3),lerp(p,end,2/3),end]);lastC=lastQ=null;
      }
      p=end;
    }
    if(!curves.length)throw Error("Stroke needs at least one segment");
    return curves;
  }
  function bezier(c,t){
    const ab=lerp(c[0],c[1],t),bc=lerp(c[1],c[2],t),cd=lerp(c[2],c[3],t);
    const u=lerp(ab,bc,t),v=lerp(bc,cd,t);
    return {p:lerp(u,v,t),dx:v[0]-u[0],dy:v[1]-u[1]};
  }
  function spineTable(curves){
    const entries=[];let length=0;
    for(const c of curves){
      const net=dist(c[0],c[1])+dist(c[1],c[2])+dist(c[2],c[3]);
      if(net<1e-7)continue;
      const count=Math.max(8,Math.ceil(net/1.25));
      if(count>50000 || entries.length+count>150000)throw Error("Stroke too long; split at a pen lift");
      let prev=c[0];
      for(let j=1;j<=count;j++){
        const p=bezier(c,j/count).p,span=dist(prev,p);
        if(span>1e-9)entries.push({c,start:length,end:length+span,t0:(j-1)/count,t1:j/count});
        length+=span;prev=p;
      }
    }
    if(length<1e-5)return {length};
    function at(s){
      let lo=0,hi=entries.length-1;
      while(lo<hi){const mid=(lo+hi)>>1;if(entries[mid].end<s)lo=mid+1;else hi=mid}
      const a=entries[lo],t=mix(a.t0,a.t1,clamp((s-a.start)/(a.end-a.start),0,1));
      const v=bezier(a.c,t);let dx=v.dx,dy=v.dy;
      if(Math.hypot(dx,dy)<1e-8){
        const u=bezier(a.c,a.t0).p,w=bezier(a.c,a.t1).p;dx=w[0]-u[0];dy=w[1]-u[1];
      }
      const norm=Math.hypot(dx,dy)||1;
      return [v.p[0],v.p[1],-dy/norm,dx/norm];
    }
    return {length,at};
  }
  function hash(s){
    let h=2166136261;
    for(const c of String(s))h=Math.imul(h^c.charCodeAt(0),16777619);
    return h>>>0;
  }
  // Independent continuous noise fields along travelled distance, never a new draw per output point.
  function random(seed,stream,index){
    let n=seed^Math.imul(stream+1,0x9e3779b1)^Math.imul(index+1,0x85ebca6b);
    n=Math.imul(n^(n>>>16),0x21f0aaad);n=Math.imul(n^(n>>>15),0x735a2d97);
    return ((n^(n>>>15))>>>0)/4294967296;
  }
  function noise(seed,stream,s,period){
    const t=s/period,i=Math.floor(t);
    return mix(random(seed,stream,i),random(seed,stream,i+1),smooth(t-i))*2-1;
  }
  function pairs(text,label,asGaps=false){
    if(!text && asGaps)return [];
    const out=String(text).trim().split(/\s+/).map(pair=>{
      const v=pair.split(":");if(v.length!==2)throw Error("Bad "+label+" pair: "+pair);
      return [finite(v[0],label,0,1),finite(v[1],label,0,asGaps?1:8)];
    });
    out.forEach(([a,b],i)=>{
      if(asGaps ? (a>=b||i&&a<out[i-1][1]) : (i&&a<=out[i-1][0]))throw Error("Invalid order in "+label);
    });
    if(!asGaps&&(out[0][0]!==0||out.at(-1)[0]!==1))throw Error("Pressure must span 0 to 1");
    return out;
  }
  function pressure(profile,t){
    const k=profile.findIndex(p=>p[0]>=t);
    if(k<=0)return (k<0?profile.at(-1):profile[0])[1];
    const a=profile[k-1],b=profile[k];return mix(a[1],b[1],smooth((t-a[0])/(b[0]-a[0])));
  }
  const limits={wander:[0,20],stride:[.5,200],roughness:[0,.9],grain:[.25,100],
    bias:[-.85,.85],variation:[0,.85],dryness:[0,1],flow:[0,1],tooth:[0,1],paperScale:[.3,15]};
  const defaults={wander:0,stride:16,roughness:0,grain:3,bias:0,variation:0,dryness:0,flow:1,tooth:0,paperScale:1.7};
  return {fmt,xy,dist,mix,clamp,smooth,finite,parseSpine,spineTable,random,noise,hash,pairs,pressure,limits,defaults};
})();
if(typeof module!=="undefined" && module.exports)module.exports=BrushSampling;
