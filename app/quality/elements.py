"""Count authored movements and surfaces inside their original SVG layers."""
from collections import Counter, defaultdict
from itertools import combinations
from math import cos, hypot, radians
import re
from xml.etree import ElementTree as ET

from fontTools.pens.recordingPen import RecordingPen
from fontTools.svgLib.path import parse_path


def pen_ends(commands):
    moves=[p[0] for op,p in commands if op=="moveTo"]
    if len(moves)!=1 or any(op=="closePath" for op,_ in commands):
        return []
    points=moves + [pt for op,pts in commands if op in ("lineTo","qCurveTo","curveTo") for pt in pts]
    ends=[]
    for line in (points,points[::-1]):
        x,y=line[0]
        for nx,ny in line[1:]:
            length=hypot(nx-x,ny-y)
            if length>.1:
                ends.append((x,y,(x-nx)/length,(y-ny)/length))
                break
    return ends


def continuations(pens):
    pairs=[]
    for (layer,_),items in pens.items():
        for (a,ends_a),(b,ends_b) in combinations(items,2):
            for ax,ay,ux,uy in ends_a:
                for bx,by,vx,vy in ends_b:
                    gap=hypot(ax-bx,ay-by)
                    if gap<=2.25 and -(ux*vx+uy*vy)>=cos(radians(20)) and abs((bx-ax)*uy-(by-ay)*ux)<1:
                        pairs.append({"layer":layer,"pens":[a,b],"gap_px":round(gap,2)})
                        break
                else:
                    continue
                break
    return pairs


def element_counts(source):
    from zipfile import ZipFile, is_zipfile
    if is_zipfile(source):
        with ZipFile(source) as archive, archive.open("scene.svg") as scene:
            root = ET.parse(scene).getroot()
    else:
        root = ET.parse(source).getroot()
    layers = defaultdict(Counter)
    subtrees = defaultdict(Counter)
    totals = Counter()
    pens = defaultdict(list)

    def visit(node, layer, role, fill, stroke, ancestors, transforms):
        tag = node.tag.rsplit("}", 1)[-1]
        if tag in {"defs", "mask", "clipPath", "metadata", "title", "desc"}:
            return
        if tag == "g" and node.get("id"):
            layer = node.get("id")
            ancestors = (*ancestors, layer)
        role = node.get("data-paint-role", role)
        style = dict(item.split(":",1) for item in node.get("style","").replace(" ","").split(";") if ":" in item)
        fill = style.get("fill", node.get("fill", fill))
        stroke = style.get("stroke", node.get("stroke", stroke))
        if node.get("transform"):
            transforms=(*transforms,node.get("transform"))
        if tag in {"path", "polygon", "polyline", "line", "rect", "circle", "ellipse", "paintLayer"}:
            row = Counter(elements=1)
            if stroke != "none":
                row["strokes"] += 1
            if fill != "none":
                row[{"ink": "ink_shapes", "light": "lights"}.get(role, "colors")] += 1
            if tag == "path":
                pen = RecordingPen()
                parse_path(node.get("d", ""), pen)
                for verb, _ in pen.value:
                    if verb == "moveTo":
                        row["subpaths"] += 1
                    elif verb in {"lineTo", "curveTo", "qCurveTo"}:
                        row["segments"] += 1
                row["stroke_segments" if stroke != "none" else "fill_segments"] += row["segments"]
                if stroke != "none" and row["subpaths"] > 1:
                    row["multi_move_strokes"] += 1
                if stroke!="none" and all(re.fullmatch(r"\s*translate\([^()]+\)\s*",x) for x in transforms):
                    ends=pen_ends(pen.value)
                    if len(ends)==2:
                        pens[layer,transforms].append((node.get("id") or "(unnamed)",ends))
            layers[layer].update(row)
            totals.update(row)
            for parent in ancestors:
                subtrees[parent].update(row)
        for child in node:
            visit(child, layer, role, fill, stroke, ancestors, transforms)

    visit(root, "svg", "color", "black", "none", (), ())
    return {"total": dict(totals), "layers": {name: dict(row) for name, row in layers.items()},
            "including_children": {name: dict(row) for name, row in subtrees.items()},
            "continuation_candidates":continuations(pens)}


def changes(previous, current):
    def delta(a,b):
        return {k:b.get(k,0)-a.get(k,0) for k in sorted(a.keys() | b.keys())}
    before,after=previous["including_children"],current["including_children"]
    return {"total":delta(previous["total"],current["total"]),
            "including_children":{k:delta(before.get(k,{}),after.get(k,{})) for k in sorted(before.keys() | after.keys())}}
