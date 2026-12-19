const test=require("node:test");
const assert=require("node:assert/strict");
const {render,compile,parseSpine}=require("./brush-renderer");
const mark={id:"pencil-a",d:"M5 20 C24 3 27 39 50 23 S86 17 102 12",size:3,
  pressure:"0:0 .31:1 .85:.67 1:0",seed:17,gaps:".45:.52"};
const paint={wander:1,stride:13,variation:.3,roughness:.39,grain:2.1,bias:.4,dryness:.91,flow:.75};
test("repeatability, independence across marks, and smooth control",()=>{
  const original=render(mark,paint);
  render({...mark,id:"neighbor",seed:223},paint);
  assert.deepEqual(original,render(mark,paint));
  assert.notDeepEqual(original,render(mark,paint,{seedOffset:1}));
  assert.deepEqual(render(mark,paint,{strength:0}),render({...mark,seed:999},paint,{strength:0}));
  assert.doesNotMatch(original.map(p=>p.d).join(""),/NaN|Infinity/);
});
test("relative paths and reflected control points",()=>{
  assert.deepEqual(parseSpine("m1 2 q2 3 5 6 t7 6"),parseSpine("M1 2 Q3 5 6 8 Q9 11 13 14"));
  assert.deepEqual(parseSpine("M0 1c1 2 3 4 5 6s4 2 6 9"),parseSpine("M0 1 C1 3 3 5 5 7 C7 9 9 9 11 16"));
  assert.deepEqual(parseSpine("M5 8 7 8 v3 h-2"),parseSpine("M5 8 L7 8 L7 11 L5 11"));
});
test("ink gaps really remove the entire cross section",()=>{
  const s={...mark,d:"M0 0H100",size:3,gaps:".20:.47",pressure:"0:1 1:1"};
  for(const layer of render(s,{dryness:1,grain:2})){
    for(const contour of layer.d.split("M").slice(1)){
      const numbers=contour.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const xs=numbers.filter((_,i)=>i%2===0);
      assert(Math.max(...xs)<=20.001||Math.min(...xs)>=46.999,"a contour bridges the gap");
    }
  }
  assert.deepEqual(render({...s,gaps:"0:1"},paint),[]);
});
test("pinned tapered ends and graceful zero-length behavior",()=>{
  const out=render({...mark,d:"M1 4 C1 4 3 11 8 14",gaps:""},paint);
  assert.match(out[0].d,/^M1 4C/);assert.match(out[0].d,/8 14L8 14/);
  assert.deepEqual(render({...mark,d:"M4 5l0 0"},paint),[]);
});
test("malformed and unsupported authoring input is rejected",()=>{
  for(const d of ["M1 2Z","M0 0Lx","M1 0 M1 1L2 0","M4 5 A1 2 3 0 0 8 9"])assert.throws(()=>render({...mark,d},paint));
  for(const bad of [{size:0},{pressure:"0:1 .5:1 .4:2 1:0"},{gaps:".6:.7 .65:.8"}])assert.throws(()=>render({...mark,...bad},paint));
  assert.throws(()=>render(mark,{wobbl:1}));assert.throws(()=>render(mark,paint,{strength:NaN}));
});
test("paper is fixed across gesture seeds and optional in plain output",()=>{
  const style={...paint,tooth:.48,paperScale:1.4};
  const a=compile(mark,style,{filterId:"paper-one"});
  assert.match(a.paper.xml,/feTurbulence/);
  assert.equal(a.paper.xml,compile({...mark,seed:932},style,{filterId:"paper-one"}).paper.xml);
  assert.equal(compile(mark,style,{strength:0}).paper,null);
  assert.equal(compile(mark,{...style,tooth:0}).paper,null);
});
