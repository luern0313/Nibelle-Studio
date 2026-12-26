"use strict";

// Geometry stays in authored coordinates. Transforms and screen-sized markers belong to the caller.
const PathGeometry=(()=>{
  const numberPattern=/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
  const separator=/[\s,]/;
  const difference=(a,b)=>[a[0]-b[0],a[1]-b[1]];
  const samePoint=(a,b)=>Math.abs(a[0]-b[0])<1e-9&&Math.abs(a[1]-b[1])<1e-9;
  const length=v=>Math.hypot(...v);
  function parse(d){
    const subpaths=[];
    let offset=0,command="",current=null,position=[0,0],previous=null;
    function skip(){while(offset<d.length&&separator.test(d[offset]))offset++;}
    function number(){
      skip();
      numberPattern.lastIndex=offset;
      const match=numberPattern.exec(d);
      if(!match)throw Error("路径数值无效");
      offset=numberPattern.lastIndex;
      return Number(match[0]);
    }
    // Arc flags are single characters; "0110" may mean 0, 1, 10.
    function flag(){
      skip();
      const ch=d[offset++];
      if(ch!=="0"&&ch!=="1")throw Error("弧线标志无效");
      return ch==="1";
    }
    function start(point){
      current={start:point,segments:[],closed:false};
      subpaths.push(current);
      previous=null;
    }
    function reflected(control){
      return control?[2*position[0]-control[0],2*position[1]-control[1]]:position;
    }
    while(true){
      skip();
      if(offset===d.length)break;
      if(/[a-z]/i.test(d[offset]))command=d[offset++];
      if(!command)throw Error("路径缺少命令");
      const kind=command.toUpperCase(),relative=kind!==command;
      const x=()=>number()+(relative?position[0]:0);
      const y=()=>number()+(relative?position[1]:0);
      const point=()=>[x(),y()];
      if(kind==="M"){
        position=point();
        start(position);
        command=relative?"l":"L";
        continue;
      }
      if(!current)throw Error("路径缺少起点");
      if(kind==="Z"){
        if(!samePoint(position,current.start)){
          current.segments.push({kind:"L",from:position,to:current.start});
        }
        position=current.start;
        current.closed=true;
        previous=null;
        command="";
        continue;
      }
      if(current.closed)start(position);
      let segment;
      switch(kind){
        case "H": segment={kind:"L",to:[x(),position[1]]};break;
        case "V": segment={kind:"L",to:[position[0],y()]};break;
        case "L": segment={kind,to:point()};break;
        case "C": segment={kind,c1:point(),c2:point(),to:point()};break;
        case "S": segment={kind:"C",c1:reflected(previous?.c2),c2:point(),to:point()};break;
        case "Q": segment={kind,c:point(),to:point()};break;
        case "T": segment={kind:"Q",c:reflected(previous?.c),to:point()};break;
        case "A": segment={kind,rx:Math.abs(number()),ry:Math.abs(number()),rotation:number(),
          large:flag(),sweep:flag(),to:point()};break;
        default: throw Error("不支持的路径命令 "+command);
      }
      segment.from=position;
      current.segments.push(segment);
      position=segment.to;
      previous=segment;
    }
    return subpaths;
  }
  function polygon(points,closed){
    if(!points.length)return [];
    const ends=points.slice(1);
    if(closed)ends.push(points[0]);
    const segments=ends.map((to,i)=>({kind:"L",from:points[i],to}));
    return [{start:points[0],segments,closed}];
  }
  function ellipse(cx,cy,rx,ry){
    if(rx<=0||ry<=0)return [];
    const points=[[cx+rx,cy],[cx,cy+ry],[cx-rx,cy],[cx,cy-ry]];
    const segments=points.map((from,i)=>({kind:"A",from,to:points[(i+1)%4],rx,ry,rotation:0,large:false,sweep:true}));
    return [{start:points[0],segments,closed:true}];
  }
  function shape(node){
    const a=node.a,num=k=>Number(a[k]??0);
    switch(node.type){
      case "path": return parse(a.d??"");
      case "circle": return ellipse(num("cx"),num("cy"),num("r"),num("r"));
      case "ellipse": return ellipse(num("cx"),num("cy"),num("rx"),num("ry"));
      case "line": return polygon([[num("x1"),num("y1")],[num("x2"),num("y2")]],false);
      case "polygon": case "polyline":{
        const values=(a.points??"").trim().split(/[\s,]+/).filter(Boolean).map(Number);
        const points=[];
        for(let i=0;i+1<values.length;i+=2)points.push([values[i],values[i+1]]);
        return polygon(points,node.type==="polygon");
      }
      case "rect": case "paintLayer":{
        const x=num("x"),y=num("y"),w=num("width"),h=num("height");
        if(w<=0||h<=0)return [];
        const r=x+w,b=y+h;
        const rx=Math.min(Math.max(Number(a.rx??a.ry??0),0),w/2);
        const ry=Math.min(Math.max(Number(a.ry??a.rx??0),0),h/2);
        if(!rx||!ry)return polygon([[x,y],[r,y],[r,b],[x,b]],true);
        return parse(`M${x+rx} ${y}H${r-rx}A${rx} ${ry} 0 0 1 ${r} ${y+ry}V${b-ry}A${rx} ${ry} 0 0 1 ${r-rx} ${b}H${x+rx}A${rx} ${ry} 0 0 1 ${x} ${b-ry}V${y+ry}A${rx} ${ry} 0 0 1 ${x+rx} ${y}Z`);
      }
      default:return [];
    }
  }
  // Convert SVG endpoint arc parameters to an ellipse in centre/angle form.
  function arc(s){
    let {rx,ry}=s;
    if(!rx||!ry||samePoint(s.from,s.to))return null;
    const [x1,y1]=s.from,[x2,y2]=s.to;
    const phi=s.rotation*Math.PI/180,cos=Math.cos(phi),sin=Math.sin(phi);
    const dx=(x1-x2)/2,dy=(y1-y2)/2;
    const xp=cos*dx+sin*dy,yp=-sin*dx+cos*dy;
    const radiusScale=Math.hypot(xp/rx,yp/ry);
    if(radiusScale>1){rx*=radiusScale;ry*=radiusScale;}
    const denominator=rx*rx*yp*yp+ry*ry*xp*xp;
    const k=(s.large===s.sweep?-1:1)*Math.sqrt(Math.max(0,rx*rx*ry*ry/denominator-1));
    const cxp=k*rx*yp/ry,cyp=-k*ry*xp/rx;
    const ux=(xp-cxp)/rx,uy=(yp-cyp)/ry,vx=(-xp-cxp)/rx,vy=(-yp-cyp)/ry;
    const angle=Math.atan2(uy,ux);
    let sweep=Math.atan2(ux*vy-uy*vx,ux*vx+uy*vy);
    if(!s.sweep&&sweep>0)sweep-=2*Math.PI;
    if(s.sweep&&sweep<0)sweep+=2*Math.PI;
    return {rx,ry,cos,sin,angle,sweep,cx:cos*cxp-sin*cyp+(x1+x2)/2,cy:sin*cxp+cos*cyp+(y1+y2)/2};
  }
  function point(s,t){
    const u=1-t;
    if(s.kind==="C")return [0,1].map(i=>u**3*s.from[i]+3*u*u*t*s.c1[i]+3*u*t*t*s.c2[i]+t**3*s.to[i]);
    if(s.kind==="Q")return [0,1].map(i=>u*u*s.from[i]+2*u*t*s.c[i]+t*t*s.to[i]);
    const a=s.kind==="A"&&arc(s);
    if(a){
      const angle=a.angle+a.sweep*t,x=a.rx*Math.cos(angle),y=a.ry*Math.sin(angle);
      return [a.cx+a.cos*x-a.sin*y,a.cy+a.sin*x+a.cos*y];
    }
    return [0,1].map(i=>s.from[i]*u+s.to[i]*t);
  }
  function tangent(s,t){
    const chord=difference(s.to,s.from),u=1-t;
    // Coincident end controls still have a direction, given by the next distinct point.
    const pick=(...vectors)=>vectors.find(v=>length(v)>1e-9)??chord;
    if(s.kind==="C"){
      if(t===0)return pick(difference(s.c1,s.from),difference(s.c2,s.from));
      if(t===1)return pick(difference(s.to,s.c2),difference(s.to,s.c1));
      return pick([0,1].map(i=>3*u*u*(s.c1[i]-s.from[i])+6*u*t*(s.c2[i]-s.c1[i])+3*t*t*(s.to[i]-s.c2[i])));
    }
    if(s.kind==="Q")return pick([0,1].map(i=>u*(s.c[i]-s.from[i])+t*(s.to[i]-s.c[i])));
    const a=s.kind==="A"&&arc(s);
    if(a){
      const angle=a.angle+a.sweep*t,x=-a.rx*Math.sin(angle)*a.sweep,y=a.ry*Math.cos(angle)*a.sweep;
      return [a.cos*x-a.sin*y,a.sin*x+a.cos*y];
    }
    return chord;
  }
  const smoothLimit=Math.sin(3*Math.PI/180);
  function smooth(a,b){
    if(!a||!b)return false;
    return a[0]*b[0]+a[1]*b[1]>0&&Math.abs(a[0]*b[1]-a[1]*b[0])<length(a)*length(b)*smoothLimit;
  }
  function anchors(subpaths){
    const anchor=point=>({point,before:null,after:null,into:null,out:null});
    return subpaths.map(sub=>{
      const list=[anchor(sub.start)];
      for(const s of sub.segments){
        const prev=list.at(-1),next=anchor(s.to);
        prev.after=s.c1??s.c??null;
        next.before=s.c2??s.c??null;
        prev.out=tangent(s,0);
        next.into=tangent(s,1);
        list.push(next);
      }
      if(sub.closed&&list.length>1&&samePoint(list.at(-1).point,list[0].point)){
        const last=list.pop();
        list[0].before=last.before;
        list[0].into=last.into;
      }
      for(const a of list){
        a.smooth=smooth(a.into,a.out);
        if(a.before&&samePoint(a.before,a.point))a.before=null;
        if(a.after&&samePoint(a.after,a.point))a.after=null;
      }
      return {...sub,anchors:list};
    });
  }
  function outline(subpaths){
    const commands=[];
    for(const sub of subpaths){
      commands.push("M"+sub.start.join(" "));
      for(const s of sub.segments){
        let args=s.to;
        if(s.kind==="C")args=[...s.c1,...s.c2,...s.to];
        if(s.kind==="Q")args=[...s.c,...s.to];
        if(s.kind==="A")args=[s.rx,s.ry,s.rotation,Number(s.large),Number(s.sweep),...s.to];
        commands.push(s.kind+args.join(" "));
      }
      if(sub.closed)commands.push("Z");
    }
    return commands.join("");
  }
  // Path2D and the overlay both accept the authored path verbatim.
  const outlines=new WeakMap();
  function outlineFor(node){
    if(node.type==="path")return node.a.d??"";
    if(!outlines.has(node))outlines.set(node,outline(shape(node)));
    return outlines.get(node);
  }
  return {parse,shape,anchors,outline,outlineFor,point,tangent,arc};
})();
if(typeof module!=="undefined")module.exports=PathGeometry;
