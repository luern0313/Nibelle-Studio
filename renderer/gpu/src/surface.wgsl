struct NibSurface {
    object_px:vec2f, canvas_px:vec2f, base:vec4f, seed:u32,
    along:f32, across:f32, pressure:f32, ink:f32,
    guide_dir:vec2f, guide_distance:f32, guide_along:f32,
}
fn nib_noise2(p:vec2f,seed:u32)->f32 {
    let q=vec2u(vec2i(floor(p)));
    var n=(q.x*747796405u+q.y*2891336453u)^seed;
    n=(n^(n>>16u))*2246822519u;
    return f32(n^(n>>13u))/4294967296.0;
}
fn nib_prepare(p:vec2f,base:vec4f,along:f32,across:f32,pressure:f32,ink_load:f32)->NibSurface {
    let i=nib_ptr;
    let canvas=vec2f(nib_word(i+4u),nib_word(i+5u))+p.x*vec2f(nib_word(i),nib_word(i+1u))+p.y*vec2f(nib_word(i+2u),nib_word(i+3u));
    let seed=u32(nib_word(i+6u))+(u32(nib_word(i+7u))<<16u);
    let count=u32(nib_word(i+8u));var direction=vec2f(0.0);
    var distance=0.0;var length_on_guide=0.0;
    for(var k=0u;k<count;k++){
        let j=i+u32(nib_word(i+9u))+k*5u;
        let a=vec2f(nib_word(j),nib_word(j+1u));let d=vec2f(nib_word(j+2u),nib_word(j+3u));
        let len=length(d);let t=clamp(dot(p-a,d)/max(1e-8,len*len),0.0,1.0);
        let delta=p-a-t*d;let dist=length(delta);
        if(k==0u||dist<abs(distance)){
            direction=d/max(1e-8,len);distance=select(-dist,dist,d.x*delta.y-d.y*delta.x>=0);
            length_on_guide=nib_word(j+4u)+t*len;
        }
    }
    return NibSurface(p,canvas,base,seed,along,across,pressure,ink_load,direction,distance,length_on_guide);
}
// Periodic grayscale brush tip or paper. Coordinates are in repetitions.
fn nib_tip(uv:vec2f)->f32 {
    let w=u32(nib_word(nib_ptr+10u));let h=u32(nib_word(nib_ptr+11u));
    if(w==0u || h==0u){return 1.0;}
    let q=vec2u(fract(uv)*vec2f(f32(w),f32(h)));
    let at=nib_ptr+u32(nib_word(nib_ptr+12u))+q.y*w+q.x;
    return nib_word(at);
}
