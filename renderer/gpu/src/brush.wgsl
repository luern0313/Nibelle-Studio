struct Brush {
  inv: vec4f,
  paper: vec4f,
  seed: vec4u,
}
struct Segment {
  a: vec4f,
  d: vec4f,
  direction: vec4f,
  planes: vec4f,
  ink: vec4f,
  rect: vec4u,
  flags: vec4u,
  bounds: vec4f,
  origin: vec4f,
}
struct Task {
  cell: vec4u,
  mask: vec4u,
  refs: vec4u,
}
@group(0) @binding(0) var<storage, read> brushes: array<Brush>;
@group(0) @binding(1) var<storage, read> segments: array<Segment>;
@group(0) @binding(2) var<storage, read> tasks: array<Task>;
@group(0) @binding(3) var<storage, read> indices: array<u32>;
@group(0) @binding(4) var<storage, read_write> alpha: array<u32>;
fn eased(x: f32) -> f32 {
  return x * x * (3.0 - 2.0 * x);
}
fn rand(seed: u32, stream: u32, index: i32) -> f32 {
  var n = seed ^ ((stream + 1u) * 0x9e3779b1u) ^ ((bitcast<u32>(index) + 1u) * 0x85ebca6bu);
  n = (n ^ (n >> 16u)) * 0x21f0aaadu;
  n = (n ^ (n >> 15u)) * 0x735a2d97u;
  return f32(n ^ (n >> 15u)) * 2.3283064365386963e-10;
}
fn noise(seed: u32, stream: u32, s: f32, period: f32) -> f32 {
  let q = s / period;
  let i = floor(q);
  return mix(rand(seed, stream, i32(i)), rand(seed, stream, i32(i) + 1), eased(q - i)) * 2.0 - 1.0;
}
@compute @workgroup_size(8, 8)
fn sample(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) grid: vec3u,
          @builtin(local_invocation_id) lane: vec3u) {
  let id = group.x + group.y * grid.x;
  if (id >= arrayLength(&tasks)) { return; }
  let task = tasks[id];
  let xy = task.cell.xy + lane.xy;
  if (any(xy < task.cell.zw) || any(xy >= task.mask.xy)) { return; }
  let brush = brushes[task.refs.z];
  let u = brush.inv.xy;
  let v = brush.inv.zw;
  let center_shift = (u + v) * 0.5;
  var weights: array<u32, 16>;
  for (var j = task.refs.x; j < task.refs.x + task.refs.y; j++) {
    let seg = segments[indices[j]];
    if (any(xy < seg.rect.xy) || any(xy >= seg.rect.zw)) { continue; }
    let step = vec2f(xy - seg.rect.xy);
    let corner = seg.origin.xy + u * step.x + v * step.y;
    let center = corner + center_shift;
    let tangent = seg.direction.yz;
    let normal = vec2f(-tangent.y, tangent.x);
    let len = seg.direction.x;
    let start_plane = seg.planes.xy;
    let end_plane = seg.planes.zw;
    if (abs(dot(center, normal)) > seg.bounds.x ||
       (seg.flags.x != 0u && dot(center, start_plane) < seg.bounds.y) ||
       (seg.flags.y != 0u && dot(center - seg.d.xy, end_plane) > seg.bounds.z)) { continue; }
    for (var k = 0u; k < 16u; k++) {
      let uv = (vec2f(f32(k & 3u), f32(k >> 2u)) + 0.5) * 0.25;
      let p = corner + u * uv.x + v * uv.y;
      let across = dot(p, normal);
      let along = dot(p, tangent);
      let fraction = clamp(along / len, 0.0, 1.0);
      let side = mix(select(seg.a.w, seg.a.z, across >= 0.0), select(seg.d.w, seg.d.z, across >= 0.0), fraction);
      if (side <= 0.0 || abs(across) > side ||
         (seg.flags.x != 0u && dot(p, start_plane) < 0.0) ||
         (seg.flags.y != 0u && dot(p - seg.d.xy, end_plane) > 0.0)) { continue; }
      if (along < 0.0 || along > len) {
        let cap = select(seg.flags.w, seg.flags.z, along < 0.0);
        let over = select(along - len, -along, along < 0.0);
        if (!((cap == 1u && over * over + across * across <= side * side) ||
              (cap == 2u && over < side * 0.45))) { continue; }
      }
      let s = seg.ink.x + seg.ink.y * fraction;
      if (brush.seed.z != 0u && s > bitcast<f32>(brush.seed.z)) { continue; }
      var load = seg.ink.z + seg.ink.w * fraction;
      if (brush.paper.x != 0.0) {
        let fibers = noise(brush.seed.x, 7u, s, brush.paper.w) + 0.7 * cos(across / side * 12.0 + s * 0.06);
        load *= 1.0 - brush.paper.x * eased(clamp((fibers - 0.15) * 1.5, 0.0, 1.0));
      }
      if (brush.paper.y != 0.0) {
        let paper = (seg.a.xy + p) / brush.paper.z;
        let row = floor(paper.y);
        let n0 = noise(31u, bitcast<u32>(i32(row)), paper.x, 1.0);
        let n1 = noise(31u, bitcast<u32>(i32(row) + 1), paper.x, 1.0);
        load *= 1.0 - brush.paper.y * eased(clamp((mix(n0, n1, eased(paper.y - row)) + 0.4) * 1.3, 0.0, 1.0));
      }
      // NIB_TEXTURE
      weights[k] = max(weights[k], u32(floor(load * 255.0 + 0.5)));
    }
  }
  var sum = 0u;
  for (var k = 0u; k < 16u; k++) { sum += weights[k]; }
  let at = task.mask.w + (xy.y - task.cell.w) * task.mask.z + (xy.x - task.cell.z);
  // Uint8ClampedArray rounds half to even, as in the Canvas engine.
  alpha[at] = (sum + 7u + ((sum >> 4u) & 1u)) >> 4u;
}

