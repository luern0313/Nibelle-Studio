"use strict";
// Brush samples. All brushes of one artwork share a sheet that the engine parses once.
// Each brush has a band. A stroke brush draws one S-shaped stroke at its median width in
// the stroke's own units, so blur, wander and paper grain keep their real proportion to
// the width, and the band then scales it to one display weight. Fill brushes share one
// rounded block at one scale, so their soft edges compare directly.
class BrushSamples{
  // One band in sheet units. A row sample scales a band to its slot's height; the large
  // sample scales it to the row's width.
  static WIDTH=104;
  static HEIGHT=32;
  static WEIGHT=5;
  static FILL_SCALE=4;
  static INK="#3b3330";
  static PATH="M8 23C24 4 44 4 52 16S80 28 96 9";
  // Bands rendered into one GPU canvas at a time.
  static CHUNK=32;

  constructor(scene,brushes){
    this.scene=scene;this.brushes=brushes;
    this.backendVersion=StudioGpu.previewVersion;
    this.sheets=null;this.failed=new Map();this.images=new Map();this.key=null;
    this.canvas=createRenderCanvas(1,1);this.disposed=false;
  }
  static number(value){return String(Number(value.toFixed(5)));}
  static attribute(value){return String(value).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;");}
  // Sample IDs must not meet the definitions the engine copies from the artwork.
  prefix(){
    const taken=Object.keys(this.scene.resources??{});
    let prefix="brush-sample";
    for(let n=1;taken.some(id=>id===prefix||id.startsWith(prefix+"-"));n++)prefix="brush-sample-"+n;
    return prefix;
  }
  band(brush,index,y,prefix){
    const S=BrushSamples,id=prefix+"-"+index,clip=prefix+"-clip-"+index;
    const params=Object.entries(brush.preset.params).map(([key,value])=>" nib:"+key+'="'+S.attribute(value)+'"').join("");
    let mark;
    if(brush.kind==="shape"){
      mark='<g transform="translate(0 '+y+') scale('+S.FILL_SCALE+')"><rect id="'+id+'" x="3" y="2" width="20" height="4" rx="1.5" fill="'+S.INK+'" nib:brush="sys-fill"'+params+"/></g>";
    }else{
      const width=brush.sampleWidth,unit=width/S.WEIGHT;
      const d=S.PATH.replace(/\d+(?:\.\d+)?/g,n=>S.number(Number(n)*unit));
      const texture=brush.texture?.instance?' nib:texture="#'+S.attribute(brush.texture.id)+'"':"";
      mark='<g transform="translate(0 '+y+") scale("+S.number(1/unit)+')"><path id="'+id+'" d="'+d+'" fill="none" stroke="'+S.INK+'" stroke-width="'+S.number(width)+'" nib:brush="sys-pen"'+params+texture+"/></g>";
    }
    return {id,clip:'<clipPath id="'+clip+'"><rect y="'+y+'" width="'+S.WIDTH+'" height="'+S.HEIGHT+'"/></clipPath>',
      mark:'<g clip-path="url(#'+clip+')">'+mark+"</g>"};
  }
  check(signal){
    if(this.disposed||signal?.aborted||StudioGpu.lost||this.backendVersion!==StudioGpu.previewVersion)
      throw new DOMException("笔刷预览已取消","AbortError");
  }
  async sheet(brushes,prefix,signal){
    this.check(signal);
    const S=BrushSamples,start=this.brushes.indexOf(brushes[0]);
    const bands=brushes.map((brush,i)=>this.band(brush,start+i,i*S.HEIGHT,prefix));
    const body="<defs>"+bands.map(b=>b.clip).join("")+"</defs>"+bands.map(b=>b.mark).join("");
    const textures=[...new Set(brushes.filter(b=>b.texture?.instance).map(b=>b.texture.id))];
    const drawing=await StudioGpu.sampleSheet(this.scene,S.WIDTH,brushes.length*S.HEIGHT,body,textures,signal);
    try{this.check(signal);}catch(error){drawing.free();throw error;}
    return {drawing,brushes,ids:bands.map(b=>b.id)};
  }
  async build(signal){
    this.check(signal);
    if(this.sheets)return;
    const prefix=this.prefix(),built=[],failed=new Map();
    try{
      try{built.push(await this.sheet(this.brushes,prefix,signal));}
      catch(error){
        this.check(signal);
        if(error.name==="AbortError")throw error;
        // One malformed preset must not hide the other brushes.
        for(const brush of this.brushes){
          try{built.push(await this.sheet([brush],prefix,signal));}
          catch(error){
            this.check(signal);
            if(error.name==="AbortError")throw error;
            failed.set(brush.id,StudioGpu.message(error));
          }
        }
      }
      this.check(signal);
      this.sheets=built;this.failed=failed;
    }catch(error){for(const sheet of built)sheet.drawing.free();throw error;}
  }
  // `off` holds the brushes whose texture is switched off in the current view.
  state(sheet,off){
    return JSON.stringify({bypass:sheet.brushes.flatMap((brush,i)=>off.has(brush.id)&&brush.texture?.instance?[sheet.ids[i]+"@texture"]:[])});
  }
  // Draws every row sample at `width` × `height` device pixels. Each band is scaled to the
  // height and centred, so a band starts on a whole pixel row and copies one to one.
  // Returns false when the images are already current.
  async rows(width,height,off,signal){
    const S=BrushSamples,key=width+"x"+height+"|"+[...off].sort().join("\n");
    if(this.key===key)return false;
    await this.build(signal);
    this.check(signal);
    const images=new Map();
    const scale=height/S.HEIGHT,left=(width-S.WIDTH*scale)/2;
    for(const sheet of this.sheets){
      const state=this.state(sheet,off);
      for(let first=0;first<sheet.brushes.length;first+=S.CHUNK){
        this.check(signal);
        const count=Math.min(S.CHUNK,sheet.brushes.length-first),canvas=this.canvas;
        canvas.width=width;canvas.height=count*height;
        const painted=await StudioGpu.paintSample(sheet.drawing,canvas,new DOMMatrix().translate(left,0).scale(scale).translate(0,-first*S.HEIGHT),state,signal);
        this.check(signal);
        if(!painted)return false;
        for(let i=0;i<count;i++){
          const image=createRenderCanvas(width,height);
          image.className="bp-sample-image";
          image.getContext("2d").drawImage(canvas,0,i*height,width,height,0,0,width,height);
          images.set(sheet.brushes[first+i].id,image);
        }
      }
    }
    this.images=images;this.key=key;
    return true;
  }
  // Resize the visible sample only once its replacement is ready.
  async large(brush,target,width,off,signal){
    const S=BrushSamples;
    await this.build(signal);
    this.check(signal);
    const sheet=this.sheets.find(s=>s.brushes.includes(brush));
    if(!sheet)return false;
    const canvas=this.canvas;
    canvas.width=width;canvas.height=Math.round(width*S.HEIGHT/S.WIDTH);
    const scale=width/S.WIDTH;
    const painted=await StudioGpu.paintSample(sheet.drawing,canvas,new DOMMatrix().scale(scale).translate(0,-sheet.brushes.indexOf(brush)*S.HEIGHT),this.state(sheet,off),signal);
    this.check(signal);
    if(!painted)return false;
    target.width=canvas.width;target.height=canvas.height;
    target.getContext("2d").drawImage(canvas,0,0);
    return true;
  }
  dispose(){
    this.disposed=true;
    for(const sheet of this.sheets??[])sheet.drawing.free();
    this.sheets=null;
    StudioGpu.releaseSurface(this.canvas);
    this.canvas.width=this.canvas.height=1;
  }
}
