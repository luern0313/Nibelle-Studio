"use strict";

// Canvas2D supplies vector containment predicates only. The displayed and exported artwork stays on the GPU.
const CanvasHitTest=(()=>{
  const ctx=createRenderCanvas(1,1).getContext("2d");
  const strokes=createStrokeHit(ctx);
  const scenes=new WeakMap(),shapes=new WeakMap();
  const clear={alpha:0,light:0},opaque={alpha:1,light:1};
  const {opacity}=Nibelle;
  const rule=value=>value==="evenodd"?"evenodd":"nonzero";
  const determinant=m=>m.a*m.d-m.b*m.c;

  // Only solid colours have a known alpha/luminance without rendering. Gradients and shaders
  // use geometric coverage, like pen pressure, feathering and texture.
  function pigment(value,solidPaints){
    if(value==="none")return clear;
    const channels=solidPaints.get(value);
    if(!channels)return opaque;
    const [r,g,b,alpha]=channels;
    const light=.2126*r+.7152*g+.0722*b;
    return {alpha,light:alpha*light};
  }
  const fade=(color,amount)=>({alpha:color.alpha*amount,light:color.light*amount});
  const over=(top,base)=>({alpha:top.alpha+base.alpha*(1-top.alpha),light:top.light+base.light*(1-top.alpha)});
  function paint(node,mode,solidPaints){
    const style=node.style,value=style[mode]??(mode==="fill"?"black":"none");
    return fade(pigment(value==="currentColor"?style.color??"black":value,solidPaints),opacity(style[mode+"-opacity"]));
  }
  function strokeJoin(node){
    const join=node.style["stroke-linejoin"];
    if(node.pen||join==="round")return "round";
    return join==="bevel"?"bevel":"miter";
  }
  function shape(node,solidPaints){
    let spec=shapes.get(node);
    if(spec)return spec;
    const style=node.style;
    const d=node.type==="path"?node.a.d??"":PathGeometry.outline(PathGeometry.shape(node));
    // The engine splits ordinary dashes in authored coordinates, before any affine
    // transform. Brushes intentionally keep the entire centreline.
    const material=node.bindings?.find(binding=>binding.slot==="material");
    const cap=node.pen?"round":style["stroke-linecap"];
    const stroke=paint(node,"stroke",solidPaints);
    const strokeD=node.dashCenter??node.strokeCenter;
    spec={path:new Path2D(d),fill:node.type==="line"?clear:paint(node,"fill",solidPaints),stroke,width:Number(style["stroke-width"]??1),
      material,materialFill:node.type==="line"||style.fill==="none"?clear:fade(opaque,opacity(style["fill-opacity"])),
      rule:rule(style["fill-rule"]),cap:cap==="round"||cap==="square"?cap:"butt",join:strokeJoin(node),
      miter:Math.max(1,Number(style["stroke-miterlimit"]??4)),
      strokePath:strokeD==null?null:new Path2D(strokeD),
      nativeDash:node.dashCenter===undefined?node.dash:null};
    shapes.set(node,spec);
    return spec;
  }
  function fillPaint(state,spec){
    // A material can synthesize alpha even when its input colour is transparent.
    return spec.material&&state.stack.bindingEnabled(spec.material.address)?spec.materialFill:spec.fill;
  }
  function transformedBox(m,box){
    return Nibelle.box(m,box.x,box.y,box.w,box.h);
  }
  function indexGeometry(root){
    const nodes=new WeakMap();
    function visit(node,parent){
      // A mask or clipPath outside <defs> may contain a valid alphaTo/clipTo target
      // even though neither resource nor child has a row in the painted layer tree.
      nodes.set(node,{parent});
      for(const child of node.children)visit(child,node);
    }
    visit(root,null);
    return nodes;
  }
  function documentState(scene){
    let state=scenes.get(scene);
    if(!state){
      const stack=LayerStack.forScene(scene),items=new Map(),ids=new Map();
      for(const item of stack.items.values()){
        items.set(item.node,item);
        if(item.node.a.id)ids.set(item.node.a.id,item);
      }
      state={stack,items,ids,geometry:indexGeometry(scene.tree),view:scene.viewBox,fit:scene.fit,solidPaints:scene.solidPaints,
        paper:[0,0,scene.width,scene.height]};
      scenes.set(scene,state);
    }
    return state;
  }
  function prepareDashes(scene,signal,batchReady){
    if(!scene.dashed.length)return null;
    const state=documentState(scene);
    // Mask and alpha sources contribute their own painted strokes even when
    // they have no layer row. Geometric clips read only a shape's silhouette.
    state.dashBranches??=dashBranches(scene.tree);
    const needed=new Set(),sampled=new Set();
    function visit(node,intrinsic){
      if(intrinsic){
        if(sampled.has(node))return;
        sampled.add(node);
      }
      if(node.type!=="mask"){
        if(!(intrinsic?sourceVisible(state,node):state.items.get(node)?.shown)||
            !opacity(node.a.opacity)||!paintEnabled(state,node))return;
        if(node.dashIndex!==undefined&&node.dashCenter===undefined&&Number(node.style["stroke-width"]??1)>0&&
            paint(node,"stroke",scene.solidPaints).alpha)needed.add(node);
      }
      for(const child of state.dashBranches.get(node)??[]){
        visit(child,intrinsic||child===node.mask||child===node.alphaBase);
      }
    }
    visit(scene.tree,false);
    const nodes=[...needed];
    if(!nodes.length)return null;
    return loadDashes(scene,state,nodes,signal,batchReady);
  }
  async function loadDashes(scene,state,nodes,signal,batchReady){
    const batchSize=8;
    // Only one batch waits in the render queue. Completed geometry is already
    // usable while later batches yield to foreground painting.
    for(let start=0;start<nodes.length;start+=batchSize){
      const batch=nodes.slice(start,start+batchSize);
      const centers=await StudioGpu.dashCenters(scene,batch.map(node=>node.dashIndex),signal);
      if(signal.aborted)return;
      batch.forEach((node,i)=>{
        node.dashCenter=centers[i];
        shapes.delete(node);
        const placed=state.geometry.get(node).world;
        if(placed){
          placed.documentPath=null;
          placed.witnessBatches=null;
        }
      });
      if(start+batchSize<nodes.length&&!batchReady())return;
    }
  }
  // Keep just the branches that can reach a dash. Visibility and binding edits
  // then need no traversal of unrelated shapes or large solid-colour masks.
  function dashBranches(root){
    const branches=new Map();
    function keep(node){
      if(!branches.has(node)){
        const children=node.type==="mask"?node.painted:[...node.painted,node.mask,node.alphaBase];
        const relevant=children.filter(child=>child&&keep(child));
        branches.set(node,relevant.length||node.dashIndex!==undefined?relevant:null);
      }
      return branches.get(node);
    }
    keep(root);
    return branches;
  }
  // Transform and bounds are immutable; layer visibility, binding switches and paint order
  // are read from the live stack on every lookup.
  function world(state,node){
    const info=state.geometry.get(node);
    if(!info.world){
      const parent=info.parent?world(state,info.parent).matrix:state.fit;
      const matrix=parent.multiply(node.m);
      info.world={matrix,box:transformedBox(matrix,node.paintBounds),documentPath:null};
    }
    return info.world;
  }
  // The same mask definition may be placed on two objects with different transforms.
  // Instance placements and sampled colours belong only to this lookup's document point.
  function instance(query,node,matrix){
    let placements=query.instances.get(node);
    if(!placements){placements=new Map();query.instances.set(node,placements);}
    const {a,b,c,d,e,f}=matrix,key=[a,b,c,d,e,f].join(",");
    if(!placements.has(key)){
      placements.set(key,{matrix,box:transformedBox(matrix,node.paintBounds)});
    }
    return placements.get(key);
  }
  function reference(query,node,placement,base){
    const original=world(query.state,node),target=world(query.state,base);
    if(placement===original)return target;
    // Rust uses current * node.world.inverse() * base.world for a referenced source.
    original.inverse??=original.matrix.inverse();
    const matrix=placement.matrix.multiply(original.inverse).multiply(target.matrix);
    return instance(query,base,matrix);
  }
  function pointQuery(state,x,y,onUnprepared){
    return {state,x,y,onUnprepared,instances:new Map(),colors:new Map()};
  }
  function contains(box,x,y,tolerance=0){
    return x>=box[0]-tolerance&&y>=box[1]-tolerance&&x<=box[2]+tolerance&&y<=box[3]+tolerance;
  }
  function inBounds(placement,x,y,tolerance){
    return contains(placement.box,x,y,tolerance);
  }
  function localPoint(m,x,y){
    const det=determinant(m),dx=x-m.e,dy=y-m.f;
    return [(m.d*dx-m.c*dy)/det,(m.a*dy-m.b*dx)/det];
  }
  // A resource can be placed by many owners. Its children and their bounds are
  // indexed once in the parent's user space, independent of any owner transform.
  function parentBox(state,child){
    return state.geometry.get(child).parentBox??=transformedBox(child.m,child.paintBounds);
  }
  function spatialTree(entries){
    const box=[Infinity,Infinity,-Infinity,-Infinity];
    for(const {bounds} of entries){
      box[0]=Math.min(box[0],bounds[0]);box[1]=Math.min(box[1],bounds[1]);
      box[2]=Math.max(box[2],bounds[2]);box[3]=Math.max(box[3],bounds[3]);
    }
    if(entries.length<=8)return {box,entries};
    const axis=box[2]-box[0]>=box[3]-box[1]?0:1;
    const centre=e=>e.bounds[axis]+e.bounds[axis+2];
    entries.sort((a,b)=>centre(a)-centre(b));
    const half=entries.length>>1;
    return {box,left:spatialTree(entries.slice(0,half)),right:spatialTree(entries.slice(half))};
  }
  function collect(tree,x,y,out){
    if(!contains(tree.box,x,y))return;
    if(tree.entries){
      for(const e of tree.entries)if(contains(e.bounds,x,y))out.push(e.index);
    }else{
      collect(tree.left,x,y,out);collect(tree.right,x,y,out);
    }
  }
  function visitChildren(query,node,placement,visit){
    const children=node.painted;
    if(!children.length)return false;
    const {state}=query,[x,y]=localPoint(placement.matrix,query.x,query.y);
    const canonical=placement===world(state,node);
    function candidate(child){
      // Only a child that survives the broad phase needs an instance matrix.
      // Temporary child placements never enter the query's shared-resource cache.
      return visit(child,canonical?world(state,child):{matrix:placement.matrix.multiply(child.m)});
    }
    if(children.length<=16){
      for(let i=children.length-1;i>=0;i--){
        const child=children[i];
        if(contains(parentBox(state,child),x,y)&&candidate(child))return true;
      }
      return false;
    }
    // An opaque top mask layer or a containing clip shape settles the query
    // immediately, even when thousands of lower children overlap it.
    const top=children.at(-1);
    if(contains(parentBox(state,top),x,y)&&candidate(top))return true;
    const info=state.geometry.get(node);
    if(info.order!==children){
      info.order=children;
      info.tree=spatialTree(children.slice(0,-1).map((c,index)=>({index,bounds:parentBox(state,c)})));
    }
    const found=[];
    collect(info.tree,x,y,found);
    // LayerStack replaces node.painted on reorder. The order within the tree's
    // spatial partitions must never become the mask's compositing order.
    found.sort((a,b)=>b-a);
    return found.some(i=>candidate(children[i]));
  }
  // Canvas tests the inverse-transformed point in float coordinates. A translated
  // viewBox can round the centre and all its subpixel probes to one local value.
  // Rebase the geometry only when that rounding matters. The local path is shared
  // by all placements of this shape; its instance transform keeps the same metric.
  function probeFrame(spec,m,at){
    if(!at.step)return null;
    const [x,y]=localPoint(m,at.x,at.y);
    function fits(ox,oy){
      const ex=Math.abs(x-ox)*2**-22,ey=Math.abs(y-oy)*2**-22;
      return Math.abs(m.a)*ex+Math.abs(m.c)*ey<at.step[0]&&
        Math.abs(m.b)*ex+Math.abs(m.d)*ey<at.step[1];
    }
    if(fits(0,0))return null;
    const frames=spec.probeFrames??=[];
    for(const frame of frames)if(fits(frame.x,frame.y))return frame;

    const ox=Math.fround(x),oy=Math.fround(y);
    const shift=new DOMMatrix([1,0,0,1,-ox,-oy]);
    const shifted=path=>{const p=new Path2D();p.addPath(path,shift);return p;};
    const local=Object.create(spec);
    local.path=shifted(spec.path);
    if(spec.strokePath)local.strokePath=shifted(spec.strokePath);
    const frame={x:ox,y:oy,spec:local};
    // Bound the number of copies without making instances of a shared mask
    // discard a reusable frame on every visit.
    if(frames.length===4)frames.shift();
    frames.push(frame);
    return frame;
  }
  function inside(spec,m,at,fillRule){
    const f=probeFrame(spec,m,at);
    if(f){spec=f.spec;m=m.translate(f.x,f.y);}
    ctx.setTransform(m);
    return ctx.isPointInPath(spec.path,at.x,at.y,fillRule);
  }
  function strokeAt(spec,m,at,onUnprepared=at.onUnprepared){
    const f=probeFrame(spec,m,at);
    return strokes.exact(f?f.spec:spec,f?m.translate(f.x,f.y):m,at.x,at.y,onUnprepared);
  }
  function paintEnabled(state,node){
    const backdrop=node.bindings?.find(binding=>binding.source);
    if(backdrop&&(!state.stack.bindingEnabled(backdrop.address)||!state.ids.get(backdrop.source)?.visible))return false;
    if(node.type==="paintLayer"){
      const material=node.bindings?.find(binding=>binding.slot==="material");
      if(!material||!state.stack.bindingEnabled(material.address))return false;
    }
    return true;
  }
  function silhouette(query,node,placement){
    if(node.a.display==="none"||["hidden","collapse"].includes(node.style.visibility))return false;
    if(node.path)return inside(shape(node,query.state.solidPaints),placement.matrix,query,rule(node.style["clip-rule"]));
    return node.type==="g"&&visitChildren(query,node,placement,(child,p)=>silhouette(query,child,p));
  }
  function objectBox(node){
    const b=node.bounds;
    return new DOMMatrix([b.w,0,0,b.h,b.x,b.y]);
  }
  function coordinate(value,span,origin){
    return value.endsWith("%")?origin+parseFloat(value)*span/100:Number(value);
  }
  function maskRegion(state,node){
    const info=state.geometry.get(node);
    if(info.maskRegion)return info.maskRegion;
    const a=node.mask.a,object=a.maskUnits!=="userSpaceOnUse",b=node.bounds;
    const [vx,vy,vw,vh]=object?[0,0,1,1]:state.view;
    let x=coordinate(a.x??"-10%",vw,vx),y=coordinate(a.y??"-10%",vh,vy);
    let w=coordinate(a.width??"120%",vw,0),h=coordinate(a.height??"120%",vh,0);
    if(object){x=b.x+x*b.w;y=b.y+y*b.h;w*=b.w;h*=b.h;}
    return info.maskRegion={x,y,w,h};
  }
  function maskPlacement(query,node,m){
    const content=node.mask.a.maskContentUnits==="objectBoundingBox"?m.multiply(objectBox(node)):m;
    return instance(query,node.mask,content);
  }
  function maskAt(query,node,m){
    const {state,x,y}=query,mask=node.mask;
    const region=maskRegion(state,node),[px,py]=localPoint(m,x,y);
    if(!(region.w>0&&region.h>0&&px>=region.x&&px<=region.x+region.w&&py>=region.y&&py<=region.y+region.h))return 0;
    const placement=maskPlacement(query,node,m);
    if(!inBounds(placement,x,y,0))return 0;
    // Mask definitions are never drawable alphaTo sources. Cache their composited
    // children by the content placement, after clipping to this owner's mask region.
    if(!query.colors.has(placement))query.colors.set(placement,childrenColor(query,mask,placement));
    const color=query.colors.get(placement);
    return mask.a["mask-type"]==="alpha"?color.alpha:color.light;
  }
  function clipPlacement(query,node,m){
    const clip=node.clip,units=clip.a.clipPathUnits==="objectBoundingBox"?m.multiply(objectBox(node)):m;
    return instance(query,clip,units.multiply(clip.m));
  }
  function clipAt(query,node,m){
    const placed=clipPlacement(query,node,m);
    // instance() returns a placement scoped to this sample and effective transform.
    return placed.clipHit??=inBounds(placed,query.x,query.y,0)&&
      visitChildren(query,node.clip,placed,(child,p)=>silhouette(query,child,p));
  }
  // Called on canonical tree placements only. The frame and ancestor limits are
  // immutable here; resource instances still use their own effective transform.
  function cutBox(query,node,placement,ancestor){
    if(placement.cutBox)return placement.cutBox;
    let [l,t,r,b]=ancestor;
    function restrict(box){
      l=Math.max(l,box[0]);t=Math.max(t,box[1]);r=Math.min(r,box[2]);b=Math.min(b,box[3]);
    }
    if(node.geometryBase)restrict(world(query.state,node.geometryBase).box);
    if(node.alphaBase)restrict(world(query.state,node.alphaBase).box);
    if(node.clip)restrict(clipPlacement(query,node,placement.matrix).box);
    if(node.mask){
      restrict(transformedBox(placement.matrix,maskRegion(query.state,node)));
      restrict(maskPlacement(query,node,placement.matrix).box);
    }
    return placement.cutBox=[l,t,r,b];
  }
  function reaches(box,x,y,radius){
    if(box[0]>=box[2]||box[1]>=box[3])return false;
    const dx=Math.max(box[0]-x,0,x-box[2]),dy=Math.max(box[1]-y,0,y-box[3]);
    return dx*dx+dy*dy<=radius*radius;
  }
  function coverage(query,node,placement){
    const m=placement.matrix,{x,y}=query;
    const alpha=opacity(node.a.opacity);
    if(!alpha||!determinant(m))return 0;
    if(node.geometryBase){
      const base=node.geometryBase,target=reference(query,node,placement,base);
      if(!inBounds(target,x,y,0)||!inside(shape(base,query.state.solidPaints),target.matrix,query,rule(base.style["fill-rule"])))return 0;
    }
    if(node.clip&&!clipAt(query,node,m))return 0;
    let amount=alpha;
    if(node.alphaBase){
      const base=node.alphaBase,target=reference(query,node,placement,base);
      amount*=intrinsicColor(query,base,target).alpha;
    }
    if(amount&&node.mask)amount*=maskAt(query,node,m);
    return amount;
  }
  function childrenColor(query,node,placement){
    let result=clear;
    // Accumulate from the top to stop as soon as the lower children cannot contribute.
    visitChildren(query,node,placement,(child,p)=>{
      const color=sampleColor(query,child,p);
      if(color.alpha)result=over(result,color);
      return result.alpha===1;
    });
    return result;
  }
  // Alpha references render the source intrinsically, even when the user filters its row out.
  // Solid white/black mask layers composite in paint order, including holes made with black.
  function intrinsicColor(query,node,placement){
    if(!inBounds(placement,query.x,query.y,0))return clear;
    if(!query.colors.has(placement))query.colors.set(placement,sampleColor(query,node,placement));
    return query.colors.get(placement);
  }
  function sourceVisible(state,node){
    const item=state.items.get(node);
    return item?item.authoredPaintVisible:node.a.display!=="none"&&!["hidden","collapse"].includes(node.style.visibility);
  }
  function sampleColor(query,node,placement){
    const {state}=query,m=placement.matrix;
    if(!sourceVisible(state,node)||!paintEnabled(state,node))return clear;
    const amount=coverage(query,node,placement);
    if(!amount)return clear;
    if(!node.path)return fade(childrenColor(query,node,placement),amount);
    const spec=shape(node,state.solidPaints),fill=fillPaint(state,spec);
    let color=fill.alpha&&inside(spec,m,query,spec.rule)?fill:clear;
    if(strokeAt(spec,m,query))color=over(spec.stroke,color);
    return fade(color,amount);
  }
  function withinCuts(at,cuts){
    const [l,t,r,b]=at.state.paper;
    if(at.x<l||at.y<t||at.x>r||at.y>b)return false;
    for(let cut=cuts;cut;cut=cut.parent)if(!coverage(at,cut.node,cut.placement))return false;
    return true;
  }
  // Path containment includes a boundary. Check a subpixel square on the same
  // side of every cut; an isolated shared edge or vertex cannot fill it.
  function hasArea(at,radius,covered,paint){
    const {x,y,state}=at;
    // Keep offsets subpixel at the current zoom and distinct in Canvas2D float space.
    const delta=v=>Math.max((radius||Math.min(1,state.paper[2],state.paper[3]))*1e-4,Math.abs(v)*2**-22);
    const dx=delta(x),dy=delta(y),probes=at.probes??=[];
    const sample=(i,j)=>{
      const k=(i+1)*3+j+1;
      if(!probes[k]){
        const q=pointQuery(state,x+i*dx,y+j*dy,at.onUnprepared);
        q.step=[dx,dy];probes[k]=q;
      }
      return probes[k];
    };
    const allowed=q=>covered(q)&&(!paint||paint(q));
    for(const i of [1,-1])if(allowed(sample(i,0))){
      for(const j of [1,-1])if(allowed(sample(0,j))&&allowed(sample(i,j)))return true;
    }
    // A sharp filled vertex can have positive area without containing any
    // axis-aligned quadrant. An enclosing cut preserves that original direct hit.
    if(!paint)return false;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)if((i||j)&&!covered(sample(i,j)))return false;
    return true;
  }
  function hits(scene,x,y,tolerance,firstOnly,onUnprepared){
    const result=[];
    if(x<0||y<0||x>scene.width||y>scene.height)return result;
    const state=documentState(scene),query=pointQuery(state,x,y,onUnprepared);
    const paperEdge=x<=tolerance||y<=tolerance||x>=scene.width-tolerance||y>=scene.height-tolerance;
    function coveredAtPointer(cuts){
      if(!cuts)return true;
      return cuts.covered??=coveredAtPointer(cuts.parent)&&!!coverage(query,cuts.node,cuts.placement);
    }
    function visit(item,cuts){
      const node=item.node;
      if(!item.shown||node.type==="adjustmentLayer")return false;
      const placement=world(state,node),m=placement.matrix;
      if(!inBounds(placement,x,y,tolerance)||!paintEnabled(state,node)||!opacity(node.a.opacity)||!determinant(m))return false;
      if(node.clip||node.geometryBase||node.mask||node.alphaBase){
        const box=cutBox(query,node,placement,cuts?cuts.placement.cutBox:state.paper);
        if(!reaches(box,x,y,tolerance))return false;
        cuts={node,placement,parent:cuts};
        if(!onUnprepared&&!tolerance&&!coveredAtPointer(cuts))return false;
      }
      if(node.path){
        const spec=shape(node,state.solidPaints);
        const fill=fillPaint(state,spec);
        const paint=(at,pending)=>(fill.alpha&&inside(spec,m,at,spec.rule))||strokeAt(spec,m,at,pending);
        const restricted=cuts||paperEdge;
        let pendingStroke=false;
        const noteStroke=onUnprepared&&spec.nativeDash?()=>{pendingStroke=true;}:undefined;
        // During dash preparation only ask for coverage where the shape can hit.
        // Once ready, a rejecting mask can still skip expensive path tests.
        const exact=onUnprepared
          ?paint(query,noteStroke)&&coveredAtPointer(cuts)
          :coveredAtPointer(cuts)&&paint(query);
        const direct=exact&&(!restricted||hasArea(query,tolerance,at=>withinCuts(at,cuts),paint));
        if(!direct){
          // Exact ink and masks signal uncertainty through the point query.
          // A widened hit also needs the prepared dash geometry.
          if(spec.nativeDash){
            if(onUnprepared&&((pendingStroke&&coveredAtPointer(cuts))||
              strokes.near(node,spec,placement,x,y,tolerance,null)))onUnprepared();
            return false;
          }
          const confirm=restricted?(px,py)=>{
            const at=pointQuery(state,px,py,onUnprepared);
            return withinCuts(at,cuts)&&hasArea(at,tolerance,p=>withinCuts(p,cuts));
          }:null;
          if(!strokes.near(node,spec,placement,x,y,tolerance,confirm))return false;
        }
        result.push(item);
        return firstOnly;
      }
      for(let i=item.children.length-1;i>=0;i--){
        if(visit(item.children[i],cuts))return true;
      }
      return false;
    }
    visit(state.stack.root,null);
    return result;
  }
  return {
    prepareDashes,
    at:(scene,x,y,tolerance=0,onUnprepared)=>hits(scene,x,y,tolerance,true,onUnprepared)[0]??null,
    stackAt:(scene,x,y,tolerance=0,onUnprepared)=>hits(scene,x,y,tolerance,false,onUnprepared)
  };
})();
