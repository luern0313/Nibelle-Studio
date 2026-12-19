"""Nibelle CLI。所有区域使用参考图的原始像素坐标。"""
import argparse
import json
import math
import platform
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

from cli.images import atomic_write, background, crop_box, guide_path, read_image, reference_view, save_png, scaled_box, xywh

ROOT=Path(__file__).resolve().parent


def native_cli():
    archive=Path(sys.argv[0]).resolve()
    base=archive.parent.parent if archive.suffix==".pyz" else ROOT/"cli"
    system={"Darwin":"macos","Windows":"windows","Linux":"linux"}.get(platform.system())
    machine=platform.machine().lower()
    arch={"amd64":"x64","x86_64":"x64","aarch64":"arm64","arm64":"arm64"}.get(machine)
    if system=="windows" and arch=="arm64" and not (base/"bin/windows-arm64/nibelle.exe").is_file():
        arch="x64"
    return base/"bin"/f"{system}-{arch}"/("nibelle.exe" if system=="windows" else "nibelle")


def positive_scale(value):
    n=float(value)
    if not math.isfinite(n) or n<=0:
        raise argparse.ArgumentTypeError("倍率必须为正的有限数")
    return n


def color(value):
    if not re.fullmatch(r"#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?|transparent",value):
        raise argparse.ArgumentTypeError("请指定 #RGB、#RRGGBB 或 transparent")
    return value


def named_file(value):
    path=Path(value)
    if not path.is_file():
        raise argparse.ArgumentTypeError(f"找不到文件 {path}")
    return path


def make_parser():
    parser=argparse.ArgumentParser(prog="nibelle",description=__doc__)
    sub=parser.add_subparsers(dest="command",required=True)
    inspect=sub.add_parser("inspect",help="查看图层树和保守的绘画包围盒")
    ref=sub.add_parser("ref",help="裁切原图，按需另存辅助图")
    render=sub.add_parser("render",help="按图层渲染整图或指定区域的 PNG")
    compare=sub.add_parser("compare",help="原尺寸比较原图、当前稿和可选上轮稿")
    for cmd in (inspect,ref,render,compare):
        if cmd is compare:
            cmd.add_argument("reference",type=named_file)
        cmd.add_argument("source",type=named_file)
        multiple=cmd in (ref,render)
        cmd.add_argument("--region",nargs=4,type=int,action="append" if multiple else "store",
                         metavar=("X","Y","WIDTH","HEIGHT"),help="全图像素坐标，左上角为原点")
        cmd.add_argument("--out",type=Path,required=cmd is not inspect,action="append" if multiple else "store",
                         help="输出 PNG、inspect 报告或 compare 目录")
        if multiple:
            cmd.add_argument("--scale",type=positive_scale,default=1)
            cmd.add_argument("--context",type=int,default=0,metavar="PX",help="区域四周额外的原图像素")
    inspect.add_argument("--objects",action="store_true",help="同时列出组内的每个绘画对象")
    inspect.add_argument("--json",action="store_true")
    ref.add_argument("--grid",type=int,metavar="PX",help="按全图坐标绘制辅助网格")
    mode=ref.add_mutually_exclusive_group()
    mode.add_argument("--gray",action="store_true",help="生成灰度辅助图")
    mode.add_argument("--edges",action="store_true",help="生成亮度边缘辅助图")
    render.add_argument("--layer",action="append",default=[],metavar="ID",help="独显，可重复")
    render.add_argument("--hide-layer",action="append",default=[],metavar="ID",help="隐藏，可重复")
    render.add_argument("--role",action="append",choices=("ink","color","light"),default=[])
    render.add_argument("--pass",dest="paint_pass",choices=("all","ink","paint"),default="all")
    render.add_argument("--background",type=color,default="transparent")
    compare.add_argument("--previous",type=named_file,help="上轮 .nibl、.svg 画稿或渲染图")
    compare.add_argument("--mask",type=named_file,help="同尺寸白色前景蒙版")
    compare.add_argument("--routes",type=named_file,help="按全图坐标提供命名笔路 JSON，测量偏移、断口和两侧颜色")
    compare.add_argument("--background",type=color,default="#f7f5ef",help="两边共同使用的实色衬底")
    compare.add_argument("--ink",action="store_true",help="另外计算墨迹对应率和走向差异")
    diag=sub.add_parser("diagnose",help="在同一裁片上按 ID 批量校准可疑笔路")
    diag.add_argument("reference",type=named_file)
    diag.add_argument("source",type=named_file)
    diag.add_argument("--stroke",action="append",required=True,metavar="ID")
    diag.add_argument("--region",nargs=4,type=int,metavar=("X","Y","W","H"))
    diag.add_argument("--radius",type=int,default=8,metavar="PX",help="沿法线查找墨芯的半径，2–32，默认 8")
    diag.add_argument("--overlay",type=Path,metavar="PNG",help="另存一张原尺寸叠图")
    diag.add_argument("--json",action="store_true",help="输出结构化的分段读数")
    return parser


def backend(jobs):
    request=json.dumps(jobs,default=str,ensure_ascii=False)
    result=subprocess.run([str(native_cli()),"jobs"],input=request,capture_output=True,encoding="utf-8")
    if result.returncode:
        raise ValueError(result.stderr.strip() or "渲染失败")
    if result.stderr.strip():
        print(result.stderr.strip(),file=sys.stderr)
    return json.loads(result.stdout)


def protect_outputs(outputs, inputs):
    seen=set()
    for out in outputs:
        resolved=out.resolve()
        if resolved in seen or out.is_dir() or any(p in seen for p in resolved.parents) or any(resolved in p.parents for p in seen):
            raise ValueError(f"重复输出或输出是目录：{out}")
        if any(parent.exists() and not parent.is_dir() for parent in resolved.parents):
            raise ValueError(f"输出父路径不是目录：{out}")
        if any(resolved==src.resolve() or (out.exists() and out.samefile(src)) for src in inputs):
            raise ValueError(f"输出与输入重合：{out}")
        seen.add(resolved)


def inspect_art(args):
    data,=backend([{"op":"inspect","source":args.source,"region":args.region,"objects":args.objects}])
    if args.json:
        output=json.dumps(data,ensure_ascii=False,indent=2)
    else:
        w,h=data["size"]
        lines=[f"{args.source.name}  {w} × {h}  {data['elements']} 个绘画对象（从底到顶）"]
        for row in data["layers"]:
            selector=row["id"] or row["address"]
            label=row["name"] if row["name"]!=selector else row["type"]
            box=",".join(map(str,row["bounds"]))
            info=" ".join(filter(None,[row["role"],row["brush"],"" if row["visible"] else "隐藏"]))
            lines.append(f"{'  '*row['depth']}{selector}  {label}  [{box}]  {row['elements']}  {info}".rstrip())
        output="\n".join(lines)
    if args.out:
        protect_outputs([args.out],[args.source])
        atomic_write(args.out,lambda p:p.write_text(output+"\n",encoding="utf-8"))
    else:
        print(output)


def render_images(args, regions):
    with TemporaryDirectory(prefix="nibelle-") as working:
        staged=[Path(working)/f"{i}.png" for i in range(len(regions))]
        rows,=backend([{"op":"render","source":args.source,"outputs":staged,"regions":regions,
                        "context":args.context,"scale":args.scale,"layers":args.layer,
                        "hide":args.hide_layer,"roles":args.role,"pass":args.paint_pass,"background":args.background}])
        for row,source,out in zip(rows,staged,args.out):
            crop=row.pop("crop")
            if crop is None:
                atomic_write(out,lambda target:shutil.copyfile(source,target))
            else:
                image=read_image(source)
                if crop is not None:
                    image=image.crop(crop)
                save_png(image,out)
            row["file"]=str(out)
    return rows


def image_outputs(args):
    regions=args.region or [None]
    if len(regions)!=len(args.out):
        raise ValueError("每个 --region 需要一个对应的 --out；全图只指定一个 --out")
    if args.context<0 or (args.context and not args.region):
        raise ValueError("--context 需要指定区域和非负边距")
    guided=args.command=="ref" and (args.grid is not None or args.gray or args.edges)
    if args.command=="ref" and args.grid is not None and args.grid<1:
        raise ValueError("--grid 必须为正整数")
    protect_outputs(args.out+([guide_path(p) for p in args.out] if guided else []),[args.source])
    if args.command=="render":
        print(json.dumps(render_images(args,regions),ensure_ascii=False))
        return
    image=read_image(args.source)
    native=image.size
    if any(not math.isfinite(v*args.scale) for v in native):
        raise ValueError("倍率过大")
    pixels=[math.floor(v*args.scale+.5) for v in native]
    boxes=[crop_box(native,region,args.context) for region in regions]
    sizes=[tuple(xywh(scaled_box(box,native,pixels))[2:]) for box in boxes]
    for w,h in sizes:
        if min(w,h)<1 or max(w,h)>16384 or w*h>64_000_000:
            raise ValueError("输出尺寸无效或过大，请调整倍率")
    results=[]
    for region,box,size,out in zip(regions,boxes,sizes,args.out):
        row={"file":str(out),"region":xywh(box),"pixels":size}
        save_png(image.crop(box).resize(size,Image.Resampling.NEAREST),out)
        if guided:
            guide=reference_view(image,box,region,args.grid,args.gray,args.edges)
            save_png(guide.resize(size,Image.Resampling.NEAREST),guide_path(out))
            row["guide"]=str(guide_path(out))
        results.append(row)
    print(json.dumps(results,ensure_ascii=False))


def compare_art(args):
    from cli.comparison import compare, save_review
    art_files={label:path for label,path in (("current",args.source),("previous",args.previous)) if path}
    vectors={label:path for label,path in art_files.items() if path.suffix.lower() in (".svg",".nibl")}
    inputs=[args.reference,*art_files.values()]+[p for p in (args.mask,args.routes) if p]
    protect_outputs([args.out/"review.png",args.out/"metrics.json"],inputs)
    if args.background=="transparent":
        raise ValueError("compare 需要实色衬底来比较 RGB；参考图含透明区域时另测 alpha")
    reference=read_image(args.reference)
    box=crop_box(reference.size,args.region)
    mask=Image.new("L",reference.size,255)
    if args.mask:
        image=read_image(args.mask)
        if image.size!=reference.size:
            raise ValueError("前景蒙版与原图尺寸不同")
        mask=ImageChops.multiply(image.convert("L"),image.getchannel("A")).point(lambda x:255 if x>=128 else 0)
    with TemporaryDirectory(prefix="nibelle-review-") as working:
        jobs=[]
        paths=[]
        for label,source in art_files.items():
            if label in vectors:
                path=Path(working)/f"render-{label}.png"
                jobs.append({"op":"render","source":source,"out":path})
            else:
                path=source
            paths.append(path)
        if jobs:
            backend(jobs)
        images=[read_image(p) for p in paths]
        if any(im.size!=reference.size for im in images):
            raise ValueError("画稿或上轮稿与原图尺寸不同，请提供已对齐的原尺寸输入")
        previous=images[1] if len(images)>1 else None
        routes=json.loads(args.routes.read_text(encoding="utf-8-sig")) if args.routes else None
        if args.routes and not isinstance(routes,dict):
            raise ValueError("笔路 JSON 需要用名称对应一组 [x,y] 坐标")
        report,panels=compare(reference,images[0],previous,mask,box,args.background,args.ink,routes)
        report["inputs"]={name:str(p) for name,p in (("reference",args.reference),("current",args.source),
                          ("previous",args.previous),("mask",args.mask),("routes",args.routes)) if p}
        if vectors:
            from quality.elements import element_counts
            for label,source in vectors.items():
                report[label]["elements"]=element_counts(source)
        if "elements" in report["current"] and "elements" in report.get("previous",{}):
            from quality.elements import changes
            report["element_change"]=changes(report["previous"]["elements"],report["current"]["elements"])
        save_review(args.out,report,panels)
        print(json.dumps({"review":str(args.out/"review.png"),"metrics":str(args.out/"metrics.json"),
                          "region":report["region"],"rgb_mae":report["current"]["rgb_mae"]},ensure_ascii=False))


def diagnose_art(args):
    from cli.diagnosis import diagnose
    if not 2<=args.radius<=32:
        raise ValueError("--radius 应为 2–32 px")
    if args.overlay:
        protect_outputs([args.overlay],[args.reference,args.source])
    reference=read_image(args.reference)
    crop_box(reference.size,args.region)
    with TemporaryDirectory(prefix="nibelle-diagnose-") as working:
        patch=Path(working)/"composite.png"
        job={"op":"diagnose","source":args.source,"out":patch,"region":args.region,
             "radius":args.radius,"strokes":list(dict.fromkeys(args.stroke))}
        meta,=backend([job])
        if list(reference.size)!=meta["size"]:
            raise ValueError("画稿和参考图的原生尺寸不同")
        rows,plate=diagnose(reference,read_image(patch),meta["box"],meta["routes"],args.radius,bool(args.overlay))
        if plate:
            save_png(plate,args.overlay)
    if args.json:
        print(json.dumps({"region":xywh(meta["box"]),"strokes":rows},ensure_ascii=False))
    else:
        for row in rows:
            parts=[]
            for s in row["sections"]:
                reading="证据不足" if s["offset_px"] is None else f"偏移 {s['offset_px']:+.1f} px，墨宽 {s['width_px']:.1f} px"
                parts.append(f"{s['part']} {reading}（{s['reliable']}/{s['samples']}）")
            if row["drift"]:
                d=row["drift"]
                parts.append(f"复核 {d['from']:.0%}–{d['to']:.0%} 的主弧，原图墨芯方向 Δx {d['dx_px']:+.1f}、Δy {d['dy_px']:+.1f} px")
            print(row["id"]+"　"+" / ".join(parts))


def main():
    commands = {"capabilities", "check", "pack", "swatch"}
    native_options = {"--draft", "--bypass", "--enable", "--debug", "--at", "--resources", "--uses"}
    if len(sys.argv)>1 and (sys.argv[1] in commands or
            sys.argv[1] in {"render", "inspect"} and native_options.intersection(sys.argv[2:])):
        raise SystemExit(subprocess.run([native_cli(), *sys.argv[1:]]).returncode)
    parser=make_parser()
    args=parser.parse_args()
    try:
        if args.command=="inspect":
            inspect_art(args)
        elif args.command=="compare":
            compare_art(args)
        elif args.command=="diagnose":
            diagnose_art(args)
        else:
            image_outputs(args)
    except (ValueError,OSError,ImportError) as exc:
        parser.exit(1,f"nibelle: {exc}\n")


if __name__=="__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    main()
