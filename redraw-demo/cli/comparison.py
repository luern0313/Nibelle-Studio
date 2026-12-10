"""Reference-only diagnostics. All measurements refer to the original raster grid."""
import json

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps, ImageStat

from .images import atomic_write, background, crop_box, save_png, xywh


def maximum(image):
    r,g,b=image.split()
    return ImageChops.lighter(ImageChops.lighter(r,g),b)


def ink_comparison(reference, candidate, box, mask):
    try:
        import numpy as np
        from quality.ink import correspondence, evidence, flags, overlay_flags
    except ImportError as exc:
        raise ValueError(f"--ink 需要质量评估依赖，可在当前 Python 环境安装 quality/requirements.txt：{exc}") from exc
    # Include neighbours outside the requested rectangle when locating the ink core.
    halo=crop_box(reference.size,xywh(box),20)
    inner=(box[0]-halo[0],box[1]-halo[1],box[2]-halo[0],box[3]-halo[1])
    area_mask=np.asarray(mask.crop(halo))>0
    def features(image):
        pixels=np.asarray(image.crop(halo))
        padded=np.pad(pixels,((12,12),(12,12),(0,0)),mode="edge")
        ridge,angle,coherence=evidence(padded,np.ones(padded.shape[:2],bool))
        return ridge[12:-12,12:-12]&area_mask,angle[12:-12,12:-12],coherence[12:-12,12:-12]
    ref,art=features(reference),features(candidate)
    found,angle=flags(area_mask.shape,correspondence(ref,art))
    supported,_=flags(area_mask.shape,correspondence(art,ref))
    crop=np.s_[inner[1]:inner[3],inner[0]:inner[2]]
    missing,extra=ref[0]&~found,art[0]&~supported
    def fraction(a,b):
        return round(float(a[crop].sum()/b[crop].sum()),4) if b[crop].any() else None
    numbers={"reference_samples":int(ref[0][crop].sum()),"drawn_samples":int(art[0][crop].sum()),
             "recall":fraction(found,ref[0]),"precision":fraction(supported,art[0]),
             "missing":int(missing[crop].sum()),"extra":int(extra[crop].sum()),"angle_flags":int(angle[crop].sum())}
    overlay=overlay_flags(np.asarray(candidate.crop(halo)),missing,extra,angle)
    return numbers,Image.fromarray(overlay[crop])


def compare(reference,candidate,previous,mask,box,color,with_ink,routes=None):
    local_mask=mask.crop(box)
    samples=local_mask.histogram()[255]
    if not samples:
        raise ValueError("指定区域的前景蒙版没有样本")
    ref=background(reference,color).convert("RGB")
    ref_tile=ref.crop(box)
    meaningful_alpha=reference.getchannel("A").getextrema()[0]<255
    report={"size":list(reference.size),"region":xywh(box),"background":color,"samples":samples}
    panels=[("Reference",ref_tile)]
    if routes is not None:
        try:
            import numpy as np
            from quality.review import measure_routes
        except ImportError as exc:
            raise ValueError(f"--routes 需要质量评估依赖：{exc}") from exc
        scoped=Image.new("L",mask.size)
        scoped.paste(local_mask,box)
        domain=np.asarray(scoped)>0
    previous_rgb=None
    for label,image in [("previous",previous),("current",candidate)]:
        if image is None:
            continue
        rgb=background(image,color).convert("RGB")
        if label=="previous":
            previous_rgb=rgb
        tile=rgb.crop(box)
        diff=ImageChops.difference(ref_tile,tile)
        error=maximum(diff)
        metrics={"rgb_mae":round(sum(ImageStat.Stat(diff,local_mask).mean)/3,4)}
        if meaningful_alpha:
            alpha=ImageChops.difference(reference.getchannel("A").crop(box),image.getchannel("A").crop(box))
            metrics["alpha_mae"]=round(ImageStat.Stat(alpha,local_mask).mean[0],4)
            error=ImageChops.lighter(error,alpha)
        panels.append((label.capitalize(),tile))
        if label=="current":
            heat=ImageOps.colorize(error.point(lambda v:min(255,v*4)),"#241f27","#ff985f")
            panels.append(("Difference (4x)",Image.composite(heat,Image.new("RGB",tile.size,"#656565"),local_mask)))
        if with_ink:
            metrics["ink"],overlay=ink_comparison(ref,rgb,box,mask)
            if label=="current":
                panels.append(("Ink evidence",overlay))
        if routes is not None:
            metrics["routes"]=measure_routes(np.asarray(ref),np.asarray(rgb),routes,domain=domain)
        report[label]=metrics
    if previous is not None:
        rgb_delta=ImageChops.difference(previous_rgb,rgb)
        alpha_delta=ImageChops.difference(previous.getchannel("A"),candidate.getchannel("A"))
        changed=ImageChops.lighter(maximum(rgb_delta),alpha_delta).point(lambda v:255 if v>1 else 0)
        changed=ImageChops.multiply(changed,mask)
        inside=changed.crop(box).histogram()[255]
        bounds=changed.getbbox()
        report["edit"]={"changed_inside":inside,"changed_outside":changed.histogram()[255]-inside,
                        "bounds":xywh(bounds) if bounds else None}
    return report,panels


def save_review(out,report,panels):
    w,h=panels[0][1].size
    # Give the caption enough room even for a one-pixel inspection region.
    column=max(w,104)
    board=Image.new("RGB",(len(panels)*(column+8)+8,h+32),"#f7f5ef")
    draw=ImageDraw.Draw(board)
    labels={"Reference":"原图","Previous":"上轮稿","Current":"当前稿","Difference (4x)":"差异（放大 4 倍）","Ink evidence":"墨迹复核"}
    for font_name in ("msyh.ttc","NotoSansCJK-Regular.ttc","PingFang.ttc"):
        try:
            font=ImageFont.truetype(font_name,14)
            break
        except OSError:
            continue
    else:
        font=ImageFont.load_default()
        labels={}
    for i,(name,image) in enumerate(panels):
        x=8+i*(column+8)
        draw.text((x,3),labels.get(name,name),font=font,fill="#42382f")
        board.paste(image,(x,24))
    save_png(board,out/"review.png")
    atomic_write(out/"metrics.json",lambda p:p.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8"))
