"use strict";

// The authored stroke, its minimum screen width and witnesses on a clipped dash
// share one geometry. The caller evaluates layer coverage at each witness.
function createStrokeHit(ctx){
  const project=(m,[x,y])=>m.transformPoint({x,y});
  const clamp=u=>Math.min(1,Math.max(0,u));

  function exact(spec,m,x,y,onUnprepared){
    if(spec.width<=0||!spec.stroke.alpha)return false;
    ctx.setTransform(m);
    ctx.lineWidth=spec.width;
    ctx.lineCap=spec.cap;
    ctx.lineJoin=spec.join;
    ctx.miterLimit=spec.miter;
    const path=spec.strokePath??spec.path;
    // A native dash and kurbo can differ in phase along a curve. During
    // preparation defer both positive and negative answers within its footprint.
    if(!spec.nativeDash)return ctx.isPointInStroke(path,x,y);
    if(onUnprepared){
      if(spec.cap==="square")ctx.lineWidth=spec.width*Math.SQRT2;
      ctx.lineCap="round";
      if(ctx.isPointInStroke(path,x,y))onUnprepared();
      return false;
    }
    const [offset,pattern]=spec.nativeDash;
    ctx.setLineDash(pattern);
    ctx.lineDashOffset=offset;
    const hit=ctx.isPointInStroke(path,x,y);
    ctx.setLineDash([]);
    return hit;
  }

  // On a parameter interval of length h, the interpolation error of a chord is
  // at most h² max|C''| / 8. Measure this after the entire affine transform.
  function chordError(s,m){
    const norm=(x,y)=>Math.hypot(m.a*x+m.c*y,m.b*x+m.d*y);
    const second=(a,b,c)=>norm(a[0]-2*b[0]+c[0],a[1]-2*b[1]+c[1]);
    if(s.kind==="Q")return second(s.from,s.c,s.to)/4;
    if(s.kind==="C")return .75*Math.max(second(s.from,s.c1,s.c2),second(s.c1,s.c2,s.to));
    if(s.kind==="A"){
      const a=PathGeometry.arc(s);
      if(a){
        const u=norm(a.rx*a.cos,a.rx*a.sin),v=norm(-a.ry*a.sin,a.ry*a.cos);
        return a.sweep*a.sweep*Math.hypot(u,v)/8;
      }
    }
    return 0;
  }
  function witnessBatches(node,m,center){
    const parts=center==null?PathGeometry.shape(node):PathGeometry.parse(center);
    const batches=[];
    for(const part of parts)for(const segment of part.segments){
      const a=project(m,segment.from),b=project(m,segment.to),error=chordError(segment,m);
      let batch=batches.at(-1);
      if(!batch||batch.spans.length===32){
        batch={box:[Infinity,Infinity,-Infinity,-Infinity],spans:[]};batches.push(batch);
      }
      const box=batch.box;
      box[0]=Math.min(box[0],a.x-error,b.x-error);box[1]=Math.min(box[1],a.y-error,b.y-error);
      box[2]=Math.max(box[2],a.x+error,b.x+error);box[3]=Math.max(box[3],a.y+error,b.y+error);
      batch.spans.push({segment,a,b,error,lo:0,hi:1});
    }
    return batches;
  }
  function split(span,m){
    if(!span.halves){
      const {segment,a,b,lo,hi}=span,mid=(lo+hi)/2,error=span.error/4;
      const point=project(m,PathGeometry.point(segment,mid));
      span.halves=[{segment,a,b:point,lo,hi:mid,error},{segment,a:point,b,lo:mid,hi,error}];
    }
    return span.halves;
  }
  function visibleNear(node,spec,placement,x,y,radius,confirm){
    const m=placement.matrix;
    placement.witnessBatches??=witnessBatches(node,m,spec.strokeCenter);
    function witness(span){
      const {a,b,lo,hi,error,segment}=span;
      const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
      const projected=length?((x-a.x)*dx+(y-a.y)*dy)/(length*length):.5;
      const nearest=clamp(projected);
      if(Math.hypot(a.x+nearest*dx-x,a.y+nearest*dy-y)>radius+error)return false;
      // Subdivide only nearby spans. Finer zooms extend this cached tree;
      // zooming out reuses its coarser levels.
      if(error>radius/32&&hi-lo>1e-12)return split(span,m).some(witness);
      if(!length&&!error)return false;
      // Test inside the part of the chord crossing the tolerance circle. This
      // also gives an interior witness when the pointer lies just past a cap.
      const perpendicular=length?Math.abs((x-a.x)*dy-(y-a.y)*dx)/length:0;
      const reach=length?Math.sqrt(Math.max(0,radius*radius-perpendicular*perpendicular))/length:.5;
      const lower=clamp(projected-reach),upper=clamp(projected+reach);
      for(const u of [nearest,(nearest+lower)/2,(nearest+upper)/2,(lower+upper)/2]){
        const t=lo+clamp(u)*(hi-lo);
        // A butt endpoint touching the outside of a clip has zero painted area.
        if(t===0||t===1)continue;
        const p=project(m,PathGeometry.point(segment,t));
        if(Math.hypot(p.x-x,p.y-y)>radius)continue;
        // An interior point of this positive-width dash is on the true stroke,
        // including a subpixel curve which the browser may flatten differently.
        if(confirm(p.x,p.y))return true;
        const [tx,ty]=PathGeometry.tangent(segment,t),norm=Math.hypot(tx,ty);
        if(!norm)continue;
        const k=spec.width/(2*norm),nx=k*(-m.a*ty+m.c*tx),ny=k*(-m.b*ty+m.d*tx);
        // The centre can be clipped while part of its cross-section remains visible.
        for(const side of [-.5,.5,-.9,.9]){
          const px=p.x+side*nx,py=p.y+side*ny;
          if(Math.hypot(px-x,py-y)<=radius&&exact(spec,m,px,py)&&confirm(px,py))return true;
        }
      }
      return false;
    }
    for(const {box,spans} of placement.witnessBatches){
      if(x>=box[0]-radius&&x<=box[2]+radius&&y>=box[1]-radius&&y<=box[3]+radius&&spans.some(witness))return true;
    }
    return false;
  }
  function near(node,spec,placement,x,y,radius,confirm){
    if(!radius||spec.width<=0||!spec.stroke.alpha)return false;
    const m=placement.matrix;
    if(placement.minStrokeWidth===undefined){
      const largest=(Math.hypot(m.a+m.d,m.b-m.c)+Math.hypot(m.a-m.d,m.b+m.c))/2;
      placement.minStrokeWidth=spec.width*Math.abs(m.a*m.d-m.b*m.c)/largest;
    }
    if(placement.minStrokeWidth>=2*radius)return false;
    if(!placement.documentPath){
      placement.documentPath=new Path2D();
      placement.documentPath.addPath(spec.strokePath??spec.path,m);
    }
    ctx.resetTransform();
    ctx.lineWidth=2*radius;
    ctx.lineJoin="round";
    ctx.lineCap="round";
    if(!ctx.isPointInStroke(placement.documentPath,x,y))return false;
    return !confirm||visibleNear(node,spec,placement,x,y,radius,confirm);
  }
  function invalidatePath(placement){
    placement.documentPath=null;
    placement.witnessBatches=null;
  }
  return {exact,near,invalidatePath};
}
