"""End-to-end checks against the staged GPU CLI and its published shader sample."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SKILL = ROOT / "nibsvg-anime-redraw"
CLI = SKILL / "bin" / ("nibsvg.cmd" if os.name == "nt" else "nibsvg")
SAMPLE = SKILL / "assets/shader-study"


class ShaderPackage(unittest.TestCase):
    def test_package_and_slots(self):
        with tempfile.TemporaryDirectory(prefix="nibsvg-shaders-") as tmp:
            work = Path(tmp)
            draft = work / "draft"
            shutil.copytree(SAMPLE, draft)
            package = work / "sample.nibsvg"

            def cli(*args, failed=False, env=None):
                proc = subprocess.run([str(CLI), *map(str,args)], capture_output=True,
                                      encoding="utf-8", env=env)
                if failed:
                    self.assertNotEqual(proc.returncode, 0)
                else:
                    self.assertEqual(proc.returncode, 0, proc.stderr)
                return proc

            def render(*args):
                file = work / "out.png"
                cli("render", *args, "--out", file)
                with Image.open(file) as image:
                    return np.array(image.convert("RGBA"))

            off_env = dict(os.environ, NIBSVG_TEST_BACKEND="none")
            cli("pack", "--draft", draft, "--out", package, env=off_env)
            first = package.read_bytes()
            cli("pack", "--draft", draft, "--out", package)
            self.assertEqual(first, package.read_bytes())
            with ZipFile(package) as archive:
                self.assertEqual(set(archive.namelist()),
                                 {"scene.svg", "shaders/candies.wgsl", "shaders/ink.wgsl", "assets/tip.png"})
            cli("check", package, "--gpu", "--json")
            full = render(package)
            np.testing.assert_array_equal(full, render("--draft", draft))
            meta = json.loads(cli("inspect", package, "--resources", "--json").stdout)
            self.assertEqual(len(meta["bindings"]),8)
            disabled = {}
            for b in meta["bindings"]:
                address = b["address"]
                pixels = render(package, "--bypass", address)
                self.assertFalse(np.array_equal(full, pixels), address)
                disabled[address] = pixels
            np.testing.assert_array_equal(full[:, 95:130], disabled["rose@material"][:, 95:130])
            np.testing.assert_array_equal(full[:, 211:], disabled["wall@effect:bend-use"][:, 211:])
            for scale in [1,2]:
                image = full if scale==1 else render(package,"--scale",scale)
                roi=render(package,"--region",141,30,60,60,"--scale",scale)
                diff=np.abs(roi.astype(int)-image[30*scale:90*scale,141*scale:201*scale].astype(int))
                self.assertLessEqual(int(diff.max()),2)
            before=render(package,"--at","rose@material","--debug","before")
            after=render(package,"--at","rose@material","--debug","after")
            self.assertTrue(np.any(before!=after))
            delta=render(package,"--at","rose@material","--debug","delta")
            self.assertTrue(np.any(delta[:,:,:3]))
            self.assertFalse(np.any(delta[:,140:,:3]))
            guide=render(package,"--at","ribbon@material","--debug","guide")
            self.assertTrue(np.any(guide[:,:,0]!=guide[:,:,1]))
            solo=render(package,"--layer","wall")
            self.assertGreater(np.count_nonzero(solo[:,:,3]),500)
            self.assertEqual(solo[0,0,3],0)
            cli("swatch","--draft",draft,"--at","stroke@texture","--out",work/"swatch.png")
            with Image.open(work/"swatch.png") as image:
                self.assertEqual(image.size,(128,64))
            blur_file=draft/"scene.svg"
            xml=blur_file.read_text(encoding="utf-8")
            authored_off=xml.replace('id="warm-use" ref=', 'id="warm-use" enabled="false" ref=')
            blur_file.write_text(authored_off,encoding="utf-8")
            np.testing.assert_array_equal(render("--draft",draft),disabled["sheet@effect:warm-use"])
            np.testing.assert_array_equal(render("--draft",draft,"--enable","sheet@effect:warm-use"),full)
            def stack(entries):
                declarations="".join(f'<nib:effect id="test-{i}" builtin="{name}@1"/>' for i,name in enumerate(entries))
                applications="".join(f'<nib:apply id="proof-{i}" ref="#test-{i}"/>' for i in range(len(entries)))
                blur_file.write_text(xml.replace('<nib:effectStack id="proof">',declarations+'<nib:effectStack id="proof">'+applications),encoding="utf-8")
            stack(["gaussian-blur","luma-halftone","glitch"])
            filtered=render("--draft",draft)
            stack(["glitch","luma-halftone","gaussian-blur"])
            reordered=render("--draft",draft)
            self.assertTrue(np.any(filtered!=reordered))
            self.assertTrue(np.any(full!=filtered))
            blur_file.write_text(xml,encoding="utf-8")
            shader = draft/"shaders/candies.wgsl"
            source=shader.read_text(encoding="utf-8")
            shader.write_text(source.replace("s.base.rgb+vec3f(grain+ridge)","vec3f(0.11,0.22,0.33)"),encoding="utf-8")
            different=render("--draft",draft)
            self.assertTrue(np.any(full!=different))
            np.testing.assert_array_equal(full[:20],different[:20])
            shader.write_text(source+"\nfn broken(",encoding="utf-8")
            err=cli("pack","--draft",draft,"--out",package,failed=True)
            self.assertIn("candies.wgsl",err.stderr)
            structured=json.loads(cli("check","--draft",draft,"--json",failed=True).stderr)
            self.assertIsInstance(structured.get("line"),int)
            self.assertTrue(structured.get("file","").endswith("candies.wgsl"))
            self.assertEqual(package.read_bytes(),first)
            output=work/"missing.png"
            err=cli("render",package,"--out",output,env=off_env,failed=True)
            self.assertIn("GPU",err.stderr)
            self.assertFalse(output.exists())

if __name__ == "__main__":
    unittest.main()

