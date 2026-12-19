"""Command-level regressions for crop coordinates, scene selection and reference-only QA."""
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
ART='''<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2"
 width="120" height="80" viewBox="10 20 60 40">
 <defs><linearGradient id="blue"><stop stop-color="#123456"/><stop offset="1" stop-color="#44aadd"/></linearGradient>
 <clipPath id="cut"><rect x="10" y="20" width="10" height="8"/></clipPath>
 <mask id="mask" maskUnits="userSpaceOnUse" x="10" y="20" width="20" height="20">
 <rect x="10" y="20" width="20" height="20" fill="white"/></mask></defs>
 <rect id="paper" fill="red" x="10" y="20" width="60" height="40"/>
 <g id="coat" data-paint-role="color" transform="translate(5 2)" clip-path="url(#cut)" mask="url(#mask)" opacity=".5">
 <rect id="blue-coat" x="10" y="20" width="12" height="10" nib:brush="sys-fill" nib:edgeBlur="0" fill="url(#blue)"/>
 <rect x="14" y="20" width="8" height="10" fill="yellow" data-paint-role="light"/></g>
 <g id="hidden" display="none"><rect id="hidden-green" x="10" y="20" width="60" height="40" fill="lime"/></g></svg>'''


class Commands(unittest.TestCase):
    def setUp(self):
        work=TemporaryDirectory(prefix="nibelle-test-")
        self.addCleanup(work.cleanup)
        self.work=Path(work.name)
        self.art=self.work/"带子.svg"
        self.art.write_text(ART,encoding="utf-8")

    def cli(self,*args,ok=True):
        result=subprocess.run([sys.executable,"-B",str(ROOT/"nibelle.py"),*map(str,args)],
                              cwd=self.work,capture_output=True,encoding="utf-8",
                              env={**os.environ,"PYTHONIOENCODING":"utf-8"})
        if not ok:
            self.assertNotEqual(result.returncode,0)
            return result.stderr
        self.assertEqual(result.returncode,0,result.stderr)
        return json.loads(result.stdout)

    def png(self,name):
        with Image.open(self.work/name) as image:
            return image.convert("RGBA")

    def test_layers_inspection_and_exact_batch_crop(self):
        data=self.cli("inspect",self.art,"--json","--objects","--region",11,5,20,20)
        by_id={row["id"]:row for row in data["layers"] if row["id"]}
        self.assertNotIn("cut",by_id)
        self.assertEqual(by_id["blue-coat"]["bounds"],[10,4,24,20])
        self.assertEqual(by_id["coat"]["roles"],{"color":1,"light":1})
        self.assertEqual(by_id["coat"]["brushes"],{"sys-fill":1})
        self.assertFalse(by_id["hidden-green"]["visible"])
        shine=next(row["address"] for row in data["layers"] if row["role"]=="light")
        self.cli("render",self.art,"--layer",shine,"--layer","blue-coat","--scale",2,
                 "--region",0,0,120,80,"--out","full.png","--region",6,2,31,22,"--out","tile.png")
        full=self.png("full.png")
        self.assertEqual(full.crop((12,4,74,48)).tobytes(),self.png("tile.png").tobytes())
        self.assertEqual(full.getpixel((42,16))[:3],(255,255,0))
        self.assertIn(full.getpixel((42,16))[3],(127,128))
        self.assertEqual(full.getpixel((66,16))[3],0)  # Outside ancestor clip.
        self.assertLess(full.getpixel((24,16))[0],90)  # Gradient still resolved.
        self.cli("render",self.art,"--layer","coat","--hide-layer",shine,"--role","color","--out","base.png")
        self.assertLess(self.png("base.png").getpixel((21,8))[0],90)
        self.cli("render",self.art,"--layer","hidden-green","--out","revealed.png")
        self.assertEqual(self.png("revealed.png").getpixel((30,30)),(0,255,0,255))
        self.assertIn("cut",self.cli("render",self.art,"--layer","cut","--out","bad.png",ok=False))
        self.assertFalse((self.work/"bad.png").exists())

    def test_reference_clean_and_coordinate_grid(self):
        raw=Image.new("RGBA",(45,32),(93,47,19,128))
        raw.putpixel((23,12),(0,255,0,255))
        raw.save(self.work/"ref.png")
        rows=self.cli("ref","ref.png","--region",2,4,20,13,"--context",6,"--grid",10,"--out","tile.png")
        self.assertEqual(rows[0]["region"],[0,0,28,23])
        self.assertEqual(self.png("tile.png").tobytes(),raw.crop((0,0,28,23)).tobytes())
        self.assertNotEqual(self.png("tile.guide.png").tobytes(),self.png("tile.png").tobytes())
        self.cli("ref","ref.png","--region",1,1,4,4,"--region",31,0,16,4,
                 "--out","first.png","--out","second.png",ok=False)
        self.assertFalse((self.work/"first.png").exists())
        self.cli("ref","ref.png","--out","ref.png",ok=False)
        self.assertEqual(self.png("ref.png").tobytes(),raw.tobytes())

    def test_regional_render_above_full_canvas_limit(self):
        self.art.write_text('''<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="1000">
          <rect x="1100" y="30" width="4" height="3" fill="#406080"/>
          <g><path d="M180 105L100 110L180 115" fill="none" stroke="black"
                   stroke-width="10" stroke-miterlimit="30"/></g>
        </svg>''',encoding="utf-8")
        rows=self.cli("render",self.art,"--scale",16.25,"--context",2,"--background","#fff",
                      "--region",1100,30,4,3,"--out","paint.png","--region",0,0,3,1,"--out","corner.png",
                      "--region",32,108,8,4,"--out","miter.png")
        self.assertEqual([row["region"] for row in rows],[[1098,28,8,7],[0,0,5,3],[30,106,12,8]])
        self.assertEqual([row["pixels"] for row in rows],[[130,114],[81,49],[195,130]])
        paint=self.png("paint.png")
        self.assertEqual(paint.getpixel((65,57)),(64,96,128,255))
        self.assertEqual(paint.getpixel((0,0)),(255,255,255,255))
        self.assertEqual(self.png("corner.png").getextrema(),((255,255),)*4)
        self.assertEqual(self.png("miter.png").getpixel((80,65)),(0,0,0,255))
        self.cli("render",self.art,"--scale",16.25,"--out","too-large.png",ok=False)
        self.assertFalse((self.work/"too-large.png").exists())
        self.cli("render",self.art,"--scale",.25,"--region",0,0,8,8,"--out","first.png",
                 "--region",0,0,1,1,"--out","empty.png",ok=False)
        self.assertFalse((self.work/"first.png").exists())
        self.assertFalse((self.work/"empty.png").exists())

    def test_diagnose_transformed_batch_and_ambiguous_ink(self):
        self.art.write_text('''<svg xmlns="http://www.w3.org/2000/svg" width="180" height="90" viewBox="10 0 90 45">
          <g transform="translate(10 0)" stroke="black" stroke-width="1" fill="none">
          <path id="track" d="M8 12 H78"/><path id="twins" d="M8 32 H78"/></g></svg>''',encoding="utf-8")
        from PIL import ImageDraw
        ref=Image.new("RGB",(180,90),"white")
        draw=ImageDraw.Draw(ref)
        for y in (27,61,67):
            draw.rectangle((16,y-1,156,y),fill="black")
        ref.save(self.work/"ref.png")
        data=self.cli("diagnose","ref.png",self.art,"--region",40,15,90,60,"--stroke","track",
                      "--stroke","twins","--json","--overlay","measure.png")
        a,b=data["strokes"]
        self.assertEqual([a["id"],b["id"]],["track","twins"])
        mid=next(s for s in a["sections"] if s["part"]=="中段")
        self.assertAlmostEqual(mid["offset_px"],3,delta=.4)
        self.assertAlmostEqual(mid["width_px"],2,delta=.5)
        self.assertTrue(all(s["offset_px"] is None for s in b["sections"]))
        self.assertEqual(self.png("measure.png").size,tuple(data["region"][2:]))
        self.assertIn("missing",self.cli("diagnose","ref.png",self.art,"--stroke","missing",ok=False))

    def test_compare_without_demo_and_local_edit(self):
        source=Image.new("RGBA",(40,32),"white")
        source.putpixel((0,0),(0,0,0,0))
        source.save(self.work/"ref.png")
        source.save(self.work/"old.png")
        for point in [(8,8),(21,20),(30,30)]:
            source.putpixel(point,(0,0,0,255))
        source.save(self.work/"now.png")
        mask=Image.new("L",source.size,255)
        mask.putpixel((30,30),0)
        mask.save(self.work/"mask.png")
        self.cli("compare","ref.png","now.png","--region",2,2,12,10,"--mask","mask.png",
                 "--previous","old.png","--out","review")
        report=json.loads((self.work/"review/metrics.json").read_text(encoding="utf-8"))
        self.assertEqual(report["current"]["rgb_mae"],round(255/120,4))
        self.assertEqual(report["previous"]["rgb_mae"],0)
        self.assertEqual(report["current"]["alpha_mae"],0)
        self.assertEqual(report["edit"],{"changed_inside":1,"changed_outside":1,"bounds":[8,8,14,13]})
        self.assertTrue((self.work/"review/review.png").is_file())
        mask.resize((2,2)).save(self.work/"small.png")
        self.cli("compare","ref.png","small.png","--out","bad",ok=False)


if __name__=="__main__":
    unittest.main()
