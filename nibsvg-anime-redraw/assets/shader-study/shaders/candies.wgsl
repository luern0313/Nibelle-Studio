fn sugar(s:NibSurface,p:SugarParams)->vec4f {
    let grain=(nib_noise2(s.object_px,s.seed)-0.5)*p.strength;
    let ridge=0.042*sin(s.object_px.x*0.37+s.object_px.y*0.15);
    return vec4f(s.base.rgb+vec3f(grain+ridge),s.base.a);
}
fn shade(s:NibSurface)->vec4f {
    let stripe=0.87+0.13*sin(s.guide_distance*0.95+s.guide_along*0.14);
    return vec4f(s.base.rgb*stripe,s.base.a);
}
