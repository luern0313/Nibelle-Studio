struct Draw {
  header: vec4f,        // output width, output height, mode, global alpha
  box: vec4f,
  geometry: vec4f,      // path, clips table, clip count, paint descriptor
  inverse: vec4f,       // a,b,c,d
  origin: vec4f,        // e,f, padding
  source: vec4f,        // texture crop x,y,r,b
  aux: vec4f,           // masks: x,y,w,offset; texture: width,height,smoothing,...
  custom: vec4f,        // blur/profile parameters
}
@group(0) @binding(0) var<storage, read> draws: array<Draw>;
@group(0) @binding(1) var<storage, read> data: array<f32>;
@group(1) @binding(0) var input_image: texture_2d<f32>;
@group(1) @binding(1) var image_sampler: sampler;
@group(1) @binding(2) var<storage, read> brush_alpha: array<u32>;
@group(1) @binding(3) var second_image: texture_2d<f32>;
@group(1) @binding(4) var nib_image_0: texture_2d<f32>;
@group(1) @binding(5) var nib_image_1: texture_2d<f32>;
@group(1) @binding(6) var nib_image_2: texture_2d<f32>;
@group(1) @binding(7) var nib_image_3: texture_2d<f32>;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) command: u32,
}
@vertex fn vertex(@builtin(vertex_index) vertex_id: u32,
                  @builtin(instance_index) command: u32) -> Vertex {
  let corners=array<vec2f,6>(vec2f(0,0),vec2f(1,0),vec2f(0,1),vec2f(0,1),vec2f(1,0),vec2f(1,1));
  let c=draws[command];
  let p=mix(c.box.xy,c.box.zw,corners[vertex_id])/c.header.xy;
  return Vertex(vec4f(p.x*2.0-1.0,1.0-p.y*2.0,0.0,1.0),command);
}
fn unpack(t:u32) -> vec4f {
  return vec4f(data[t],data[t+1u],data[t+2u],data[t+3u]);
}
fn covered(w:i32,parity:bool)->bool {
  if(parity){return (w&1)!=0;}
  return w!=0;
}
fn scanline(begin:u32,count:u32,left:f32,y:f32,parity:bool)->f32 {
  let right=left+1.0;
  var positions:array<f32,8>;
  var directions:array<i32,8>;
  var number=0u;
  var w=0;
  var sites=vec4i(0);
  let xs=vec4f(left)+vec4f(0.125,0.375,0.625,0.875);
  for(var j=begin;j<begin+count*5u;j+=5u){
    let e=unpack(j);
    if(y<e.x||y>=e.y){continue;}
    let x=e.z+(y-e.x)*e.w;
    if(x<=left){continue;}
    let sign=i32(data[j+4u]);
    w+=sign;
    sites+=select(vec4i(0),vec4i(sign),vec4f(x)>xs);
    if(x>=right){continue;}
    if(number<8u){
      var at=number;
      while(at>0u && positions[at-1u]>x){
        positions[at]=positions[at-1u];directions[at]=directions[at-1u];at--;
      }
      positions[at]=x;directions[at]=sign;
    }
    number++;
  }
  if(number>8u){
    let yes=select(sites!=vec4i(0),(sites&vec4i(1))!=vec4i(0),parity);
    return dot(select(vec4f(0.0),vec4f(0.25),yes),vec4f(1.0));
  }
  if(number==0u){return select(0.0,1.0,covered(w,parity));}
  var x0=left;var value=0.0;
  for(var j=0u;j<number;j++){
    let x=positions[j];
    if(covered(w,parity)){value+=x-x0;}
    w-=directions[j];x0=x;
  }
  if(covered(w,parity)){value+=right-x0;}
  return value;
}
fn coverage(path:u32,p:vec2f) -> f32 {
  if(path==0u){return 1.0;}
  let rect=unpack(path);
  if(any(p+0.5<=rect.xy)||any(p-0.5>=rect.zw)){return 0.0;}
  let mode=u32(data[path+4u]);
  if(mode==0u){
    let size=clamp(min(p+0.5,rect.zw)-max(p-0.5,rect.xy),vec2f(0.0),vec2f(1.0));
    return size.x*size.y;
  }
  let band=i32(floor(p.y/8.0))-i32(data[path+5u]);
  let n=i32(data[path+6u]);
  if(band<0||band>=n){return 0.0;}
  let info=u32(data[path+7u])+u32(band)*2u;
  let start=u32(data[info]);let count=u32(data[info+1u]);
  if(count==0u){return 0.0;}
  var samples=0.0;
  for(var i=0u;i<8u;i++){
    samples+=scanline(start,count,p.x-0.5,p.y-0.4375+f32(i)*0.125,mode==2u);
  }
  return samples*0.125;
}
fn mapped(c:Draw,p:vec2f)->vec2f{
  return c.origin.xy+c.inverse.xy*p.x+c.inverse.zw*p.y;
}
fn ink(slot:u32,q:vec2f)->vec4f{
  let kind=u32(data[slot]);
  if(kind==0u){
    let rgba=unpack(slot+1u);
    return vec4f(rgba.rgb*rgba.a,rgba.a);
  }
  let a=vec2f(data[slot+1u],data[slot+2u]);
  let d=vec2f(data[slot+3u],data[slot+4u])-a;
  let p=q-a;
  var t=0.0;
  if(kind==1u){
    let span=dot(d,d);
    if(span==0.0){return vec4f(0.0);}
    t=dot(p,d)/span;
  }
  else{
    let r0=data[slot+5u];let dr=data[slot+6u]-r0;
    let A=dot(d,d)-dr*dr;
    let B=-2.0*(dot(p,d)+r0*dr);
    let C=dot(p,p)-r0*r0;
    if(abs(A)<1e-7){
      if(abs(B)<1e-7){return vec4f(0.0);}
      t=-C/B;
    }else{
      let disc=B*B-4.0*A*C;
      if(disc<0.0){return vec4f(0.0);}
      let s=sqrt(disc);
      t=max((-B+s)/(2.0*A),(-B-s)/(2.0*A));
      if(r0+t*dr<0.0){t=min((-B+s)/(2.0*A),(-B-s)/(2.0*A));}
    }
    if(r0+t*dr<0.0){return vec4f(0.0);}
  }
  let first=u32(data[slot+7u]);let count=u32(data[slot+8u]);
  if(count==0u){return vec4f(0.0);}
  var last=unpack(first+1u);var previous=data[first];
  if(t>=previous){
    for(var i=1u;i<count;i++){
      let pos=first+i*5u;let stop=data[pos];
      let next=unpack(pos+1u);
      if(t<stop){
        last=mix(last,next,clamp((t-previous)/max(1e-8,stop-previous),0.0,1.0));
        break;
      }
      last=next;previous=stop;
    }
  }
  return vec4f(last.rgb*last.a,last.a);
}
fn texel(p:vec2i,dim:vec2i)->vec4f{
  if(any(p<vec2i(0))||any(p>=dim)){return vec4f(0.0);}
  return textureLoad(input_image,p,0);
}
fn cubic_weight(a:f32)->f32{
  let x=abs(a);
  if(x<1.0){return ((7.0*x-12.0)*x*x+16.0/3.0)/6.0;}
  if(x<2.0){return (((-7.0/3.0*x+12.0)*x-20.0)*x+32.0/3.0)/6.0;}
  return 0.0;
}
fn sample_image(c:Draw,q:vec2f)->vec4f{
  let q2=clamp(q,c.source.xy+0.5,c.source.zw-0.5);
  let size=vec2f(textureDimensions(input_image));
  if(u32(c.aux.z)==2u){
    let origin=vec2i(floor(q2-0.5));
    let t=q2-0.5-vec2f(origin);
    let lo=vec2i(c.source.xy);let hi=vec2i(c.source.zw)-vec2i(1);
    var v=vec4f(0.0);
    for(var y=-1;y<=2;y++){
      let b=cubic_weight(f32(y)-t.y);
      for(var x=-1;x<=2;x++){
        let a=cubic_weight(f32(x)-t.x);
        v+=textureLoad(input_image,clamp(origin+vec2i(x,y),lo,hi),0)*(a*b);
      }
    }
    return clamp(v,vec4f(0.0),vec4f(1.0));
  }
  if(u32(c.aux.z)==0u){return textureLoad(input_image,vec2i(floor(q2)),0);}
  return textureSampleLevel(input_image,image_sampler,q2/size,0.0);
}
@fragment fn fragment(v:Vertex)->@location(0) vec4f{
  let c=draws[v.command];let p=v.position.xy;let xy=vec2i(p);
  var cover=coverage(u32(c.geometry.x),p);
  let list=u32(c.geometry.y);
  for(var i=0u;i<u32(c.geometry.z);i++){
    cover*=coverage(u32(data[list+i]),p);
    if(cover<=0.0){discard;}
  }
  if(cover<=0.0){discard;}
  let mode=u32(c.header.z);
  var colour=vec4f(0.0);
  if(mode==0u){
    colour=ink(u32(c.geometry.w),mapped(c,p));
  }else if(mode==1u){
    colour=sample_image(c,mapped(c,p));
  }else if(mode==2u){
    let off=u32(c.aux.w)+(u32(xy.y)-u32(c.aux.y))*u32(c.aux.z)+(u32(xy.x)-u32(c.aux.x));
    colour=ink(u32(c.geometry.w),mapped(c,p))*f32(brush_alpha[off])/255.0;
  }else if(mode==3u||mode==4u){
    let stride=select(vec2i(0,1),vec2i(1,0),mode==3u);
    let dim=vec2i(c.aux.xy);let at=u32(c.custom.x);let radius=i32(c.custom.y);
    for(var k=-radius;k<=radius;k++){
      colour+=texel(xy+k*stride,dim)*data[at+u32(abs(k))];
    }
  }else if(mode==5u){
    let rgba=textureLoad(input_image,xy,0);
    let value=dot(rgba.rgb,vec3f(.2126,.7152,.0722));
    colour=vec4f(value);
  }else if(mode==6u){
    colour=vec4f(0.0);
  }else if(mode==7u){
    let s=textureLoad(input_image,xy,0);
    let b=textureLoad(second_image,xy,0);
    let pos=mapped(c,p);
    var nearest=c.custom.z*c.custom.z;
    var sigma=0.0;
    let begin=u32(c.custom.x);let count=u32(c.custom.y);
    for(var i=begin;i<begin+count*6u;i+=6u){
      let line=unpack(i);
      let a=line.xy;let d=line.zw-a;
      let q=pos-a;
      let t=clamp(dot(q,d)/max(1e-8,dot(d,d)),0.0,1.0);
      let delta=q-t*d;let ds=dot(delta,delta);
      if(ds<nearest){nearest=ds;sigma=mix(data[i+4u],data[i+5u],t);}
    }
    let lo=c.aux.z;let hi=c.aux.w;
    if(sigma<=lo||sigma>hi+0.00001){discard;}
    colour=mix(s,b,clamp((sigma-lo)/(hi-lo),0.0,1.0));
  }else if(mode==11u){
    let d=abs(textureLoad(input_image,xy,0)-textureLoad(second_image,xy,0));
    return vec4f(clamp(max(d.rgb,vec3f(d.a))*4.,vec3f(0),vec3f(1)),1);
  }else if(mode==10u){
    return vec4f(vec3f(textureLoad(input_image,xy,0).a),1);
  }else if(mode==8u){
    let exact=textureLoad(input_image,vec2i(p+c.origin.xy),0);
    if(c.custom.w>0.0){return vec4f(exact.rgb+c.custom.rgb*(1.0-exact.a),1.0);}
    if(exact.a<=0.0){return vec4f(0.0);}
    return vec4f(clamp(exact.rgb/exact.a,vec3f(0.0),vec3f(1.0)),exact.a);
  }
  // NIB_CUSTOM_HOOK
  var result=colour*(c.header.w*cover);
  // Fractional coverage modulates the destination-in operation rather than replacing it.
  if(c.origin.z==1.0){result.a=1.0-cover+colour.a*c.header.w*cover;}
  return result;
}

