fn read_glass(s: NibSurface) -> vec4f {
    let pane = nib_sample(vec2f(0.0));
    let ripple = nib_input_ripple(vec2f(0.0));
    let dx = 6.0 + (2.0 * ripple.r - 1.0) * 8.0 * ripple.a;
    let scenery = nib_input_scenery(vec2f(dx, 0.0));
    return vec4f(mix(pane.rgb, scenery.rgb, scenery.a), pane.a);
}
