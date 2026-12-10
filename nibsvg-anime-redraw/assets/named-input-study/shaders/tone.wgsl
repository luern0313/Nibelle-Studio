fn warm_ink(s: NibSurface) -> vec4f {
    return vec4f(s.base.rgb * vec3f(1.0, 0.75, 0.5), s.base.a);
}
