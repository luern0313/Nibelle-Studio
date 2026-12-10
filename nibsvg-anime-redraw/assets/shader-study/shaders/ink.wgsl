fn fibre(s:NibSurface)->f32 {
    let dry=cos(s.along*1.8+s.across*6.0);
    return smoothstep(-0.65,0.25,dry)*nib_tip(vec2f(s.along/8.0,s.across*0.5+0.5));
}
fn proof_tint(s:NibSurface)->vec4f {
    return vec4f(s.base.rgb*vec3f(1.0,0.97,0.91),s.base.a);
}
