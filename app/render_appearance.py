"""Compile namespaced brush attributes in an SVG into portable vector paint."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parent
SVG = "http://www.w3.org/2000/svg"
BRUSH = "urn:nibelle:paint:2"
ET.register_namespace("", SVG)
ET.register_namespace("nib", BRUSH)
S = "{"+SVG+"}"
B = "{"+BRUSH+"}"
SETTINGS = {"wander","stride","roughness","grain","bias","variation","dryness","flow","tooth","paperScale"}

def prepare(source, strength=1, seed_offset=0):
    if not math.isfinite(strength) or not 0 <= strength <= 2:
        raise ValueError("strength must be in [0,2]")
    if Path(source).suffix.lower() != ".svg":
        raise ValueError("Brush outline export requires a standalone .svg file")
    root = ET.parse(source).getroot()
    if root.get("data-nibelle-version") != "2":
        raise ValueError('Nibelle brush strokes require data-nibelle-version="2"')
    parents = {child: parent for parent in root.iter() for child in parent}
    presets = {}
    targets = []
    jobs = []
    ids = set()
    for element in root.iter():
        if "id" in element.attrib:
            element_id = element.get("id")
            if element_id in ids:
                raise ValueError("Duplicate id: "+element_id)
            ids.add(element_id)
        if element.tag == B+"preset":
            name = element.get("id")
            params = {k:v for k,v in element.attrib.items() if k != "id"}
            if not name or params.keys()-SETTINGS:
                raise ValueError("Invalid brush preset: "+str(name))
            presets[name] = params
        elif element.tag.startswith(B):
            raise ValueError("Unsupported brush element: "+element.tag)
    for element in root.iter():
        attrs = {k[len(B):]:v for k,v in element.attrib.items() if k.startswith(B)}
        if not attrs:
            continue
        name = attrs.pop("brush",None)
        element_id = element.get("id")
        if element.tag != S+"path" or name not in presets or not element_id:
            raise ValueError(f"Expected a named SVG path with a declared brush: {element_id}, {name}")
        paint = element.get("stroke")
        if not paint or paint=="none" or element.get("fill")!="none":
            raise ValueError(f"{element_id}: supply explicit stroke paint and fill='none'")
        stroke = {"id":element_id,"d":element.get("d",""),"size":element.get("stroke-width",1)}
        for key in ("pressure","gaps","seed"):
            if key in attrs:
                stroke[key] = attrs.pop(key)
        if attrs.keys()-SETTINGS:
            raise ValueError(f"{element_id}: unexpected brush options {sorted(attrs.keys()-SETTINGS)}")
        filter_id=f"br-paper-{len(jobs)}"
        while filter_id in ids:
            filter_id+="-1"
        ids.add(filter_id)
        jobs.append({"stroke":stroke,"settings":{**presets[name],**attrs},
                     "options":{"strength":strength,"seedOffset":seed_offset,"filterId":filter_id}})
        targets.append(element)
    if not jobs:
        raise ValueError("No brush strokes in source")
    return root,targets,jobs,parents

def compile_art(source, strength=1, seed_offset=0):
    root,targets,jobs,parents=prepare(source,strength,seed_offset)
    result = subprocess.run(["node",str(ROOT/"brush-renderer.js")],input=json.dumps(jobs),
                            text=True,encoding="utf-8",capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.strip())
    for element,output in zip(targets,json.loads(result.stdout),strict=True):
        parent = parents[element]
        group = ET.Element(S+"g",{k:v for k,v in element.attrib.items()
            if not k.startswith(B) and k not in ("fill","d","stroke","stroke-width","stroke-opacity","fill-opacity")})
        group.set("fill",element.get("stroke"))
        group.set("stroke","none")
        group.set("fill-rule","evenodd")
        group.set("fill-opacity",element.get("stroke-opacity","1"))
        for child in element:
            if child.tag in (S+"title",S+"desc"):
                group.append(child)
        deposit=group
        if output["paper"]:
            paper=output["paper"]
            ET.SubElement(group,S+"defs").append(ET.fromstring(paper["xml"]))
            deposit=ET.SubElement(group,S+"g",{"filter":f"url(#{paper['id']})"})
        for layer in output["layers"]:
            ET.SubElement(deposit,S+"path",{"d":layer["d"],"opacity":str(layer["opacity"])})
        index = list(parent).index(element)
        parent.remove(element)
        parent.insert(index,group)
        group.tail = element.tail
    for element,parent in parents.items():
        if element.tag == B+"preset":
            parent.remove(element)
    root.attrib.pop("data-nibelle-version",None)
    return root

def write_svg(root, path):
    path=Path(path)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".svg.tmp") as temp:
        name=temp.name
        try:
            ET.ElementTree(root).write(temp,encoding="utf-8",xml_declaration=True)
        except BaseException:
            temp.close()
            Path(name).unlink(missing_ok=True)
            raise
    try:
        os.replace(name,path)
    finally:
        Path(name).unlink(missing_ok=True)

if __name__ == "__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source",type=Path)
    cli.add_argument("output",type=Path)
    cli.add_argument("--strength",type=float,default=1)
    cli.add_argument("--seed-offset",type=int,default=0)
    args=cli.parse_args()
    if args.output.suffix.lower() != ".svg":
        cli.error("Use .svg for the exported outlines")
    if args.source.resolve()==args.output.resolve():
        cli.error("Choose a separate output to preserve the editable source")
    try:
        write_svg(compile_art(args.source,args.strength,args.seed_offset),args.output)
    except (ValueError, OSError, ET.ParseError) as error:
        cli.exit(1,f"{error}\n")
