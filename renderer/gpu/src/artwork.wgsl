// Per-invocation sampling context for an artwork fragment.
var<private> nib_pixel: vec2f;
var<private> nib_transform: vec4f;
var<private> nib_radius: f32;
var<private> nib_size: vec2f;
fn nib_straight(v:vec4f)->vec4f {
    return vec4f(v.rgb/max(v.a,1e-10),v.a);
}
fn nib_read_image(image:texture_2d<f32>,delta:vec2f)->vec4f {
    let d=clamp(delta,vec2f(-nib_radius),vec2f(nib_radius));
    let xy=nib_pixel+nib_transform.xy*d.x+nib_transform.zw*d.y;
    // Sample transparent beyond the logical surface, including when a pooled texture is larger.
    let corner=vec2i(floor(xy-0.5));
    let t=fract(xy-0.5);
    var out=vec4f(0);
    for(var y=0;y<2;y++){for(var x=0;x<2;x++){
        let q=corner+vec2i(x,y);
        if(all(q>=vec2i(0))&&all(q<vec2i(nib_size))){
            let weight=select(1-t.x,t.x,x==1)*select(1-t.y,t.y,y==1);
            out+=textureLoad(image,q,0)*weight;
        }
    }}
    return nib_straight(out);
}
fn nib_sample(delta:vec2f)->vec4f {return nib_read_image(second_image,delta);}
fn nib_fragment(c:Draw,p:vec2f,paint:vec4f)->vec4f {
    nib_ptr=u32(c.custom.x);
    nib_pixel=p;
    nib_transform=c.source;
    nib_radius=c.custom.y;
    nib_size=c.header.xy;
    let kind=u32(c.custom.z);
    var pixel=paint;
    var object=c.aux.xy+c.aux.zw*p.x+vec2f(c.origin.w,c.custom.w)*p.y;
    if(kind!=0u && kind!=5u){
        object=mapped(c,p);
        pixel=textureLoad(input_image,vec2i(p),0);
    }
    var base=nib_straight(pixel);
    if(kind==3u){base=nib_sample(vec2f(0));}
    let surface=nib_prepare(object,base,0.,0.,1.,1.);
    if(kind==4u||kind==5u){
        let rgb=vec3f(surface.guide_dir*0.5+0.5,1.-smoothstep(0.,3.,abs(surface.guide_distance)));
        return vec4f(rgb*pixel.a,pixel.a);
    }
    let value=clamp(nib_run(surface),vec4f(0),vec4f(1));
    var alpha=value.a;
    if(kind==1u){alpha=pixel.a;}
    if(kind==3u){alpha*=pixel.a;}
    return vec4f(value.rgb*alpha,alpha);
}
