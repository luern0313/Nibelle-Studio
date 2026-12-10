"""具名输入从独立 skill 启动器到 PNG 的验收。Studio 测试也使用这里生成的同一份包。"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from zipfile import ZipFile

import numpy as np
from PIL import Image


SKILL = Path(os.environ.get("NIBSVG_TEST_SKILL", Path(__file__).resolve().parents[2] / "nibsvg-anime-redraw")).resolve()
SAMPLE = "named-input-study"
NIB = "{urn:nibsvg:paint:2}"
LAUNCHER = "nibsvg.cmd" if os.name == "nt" else "nibsvg"
WEST = "west-glass@effect:west-bend"
EAST = "east-glass@effect:east-bend"


def slot(name, label, source, required=True):
    return dict(name=name, label=label, required=required, source=source)


WINDOW_INPUTS = {
    WEST: [slot("scenery", "景物", "day-coast"), slot("ripple", "波纹", "tide-map", False)],
    EAST: [slot("scenery", "景物", "night-coast"), slot("ripple", "波纹", None, False)],
}


class InstalledSkill:
    def __init__(self, work):
        self.work = work
        self.root = work / "独立安装 NibSVG"
        # These five commands ship in bin/. Keep their working directory outside the skill.
        shutil.copytree(SKILL / "bin", self.root / "bin")

    def draft(self, name):
        return Path(shutil.copytree(SKILL / "assets" / name, self.root / "assets" / name))

    def run(self, *args, invalid=False):
        command = [str(self.root / "bin" / LAUNCHER), *map(str, args)]
        result = subprocess.run(command, cwd=self.work, capture_output=True,
                                encoding="utf-8", timeout=90)
        if invalid:
            if result.returncode == 0:
                raise AssertionError(f"无效画稿被接受：{args}")
            return result.stderr
        if result.returncode:
            raise AssertionError(f"{args}: {result.stderr or result.stdout}")
        return result.stdout

    def render(self, *args):
        out = self.work / "frame.png"
        self.run("render", *args, "--out", out)
        return rgba(out)


def rgba(file):
    with Image.open(file) as image:
        if image.mode != "RGBA":
            raise AssertionError(f"{file} 应为 RGBA，实际为 {image.mode}")
        return np.array(image)


def published_package(cli, draft):
    """可从两套测试只读验收同一份交付 ZIP。"""
    candidate = cli.work / "海港双窗.nibsvg"
    cli.run("pack", "--draft", draft, "--out", candidate)
    if supplied := os.environ.get("NIBSVG_NAMED_PACKAGE"):
        package = Path(supplied).resolve(strict=True)
    else:
        package = candidate
    with ZipFile(package) as archive:
        xml = ET.fromstring(archive.read("scene.svg"))
        files = ["scene.svg", *(n.attrib["src"] for n in xml.iter() if n.tag in {NIB + "module", NIB + "asset"})]
        for name in files:
            if archive.read(name) != (draft / name).read_bytes():
                raise AssertionError(f"交付包与正式草稿不一致：{name}")
    return package


def make_studio_fixture(work, synthetic):
    cli = InstalledSkill(work)
    if synthetic:
        draft = controls(work)
        package = work / "四色裁片.nibsvg"
        cli.run("pack", "--draft", draft, "--out", package)
        expected = CONTROL_INPUTS
    else:
        draft = cli.draft(SAMPLE)
        package = published_package(cli, draft)
        expected = WINDOW_INPUTS
    report = json.loads(cli.run("inspect", package, "--resources", "--json"))
    uses = {b["address"]: b for b in report["bindings"]}
    cli.run("render", package, "--out", work / "original.png")
    baseline = rgba(work / "original.png")
    rows = []
    for index, (address, inputs) in enumerate(expected.items()):
        binding = uses[address]
        if binding["inputs"] != inputs:
            raise AssertionError(f'{address}: inspect {binding["inputs"]}，声明 {inputs}')
        file = f"toggle-{index}.png"
        cli.run("render", package, "--bypass" if binding["enabled"] else "--enable",
                address, "--out", work / file)
        if np.array_equal(baseline, rgba(work / file)):
            raise AssertionError(f"切换样稿中的 {address} 对输出无影响")
        rows.append(dict(address=address, owner=binding["owner"], enabled=binding["enabled"],
                         inputs=inputs, file=file))
    scene = ET.parse(draft / "scene.svg")
    names = {el.get("id"): el.get("aria-label", el.get("id")) for el in scene.iter() if el.get("id")}
    if not synthetic:
        strip = scene.find('.//*[@id="calm-strip"]')
        if strip is None or strip.attrib.pop("display", None) != "none":
            raise AssertionError("静水带初始应隐藏")
        # Preserve NibSVG's namespace while editing only the test's private draft.
        ET.register_namespace("", "http://www.w3.org/2000/svg")
        ET.register_namespace("nib", NIB[1:-1])
        scene.write(draft / "scene.svg", encoding="utf-8")
        cli.run("render", "--draft", draft, "--out", work / "calm.png")
        calm = rgba(work / "calm.png")
        np.testing.assert_array_equal(calm[100, 261], [225, 191, 151, 255])
        np.testing.assert_array_equal(calm[100, 1023], baseline[100, 1023])
        # Exercise the package reader directly. A normal pack command rejects both documents.
        with ZipFile(package) as source:
            for file in ("missing-module.nibsvg", "cycle.nibsvg"):
                with ZipFile(work / file, "w") as broken:
                    for name in source.namelist():
                        if file == "missing-module.nibsvg" and name == "shaders/glass.wgsl":
                            continue
                        data = source.read(name)
                        if file == "cycle.nibsvg" and name == "scene.svg":
                            data = data.replace(b'ref="#day-coast"', b'ref="#east-glass"')
                            data = data.replace(b'ref="#night-coast"', b'ref="#west-glass"')
                        broken.writestr(name, data)
    return dict(package=str(package), names=names, rows=rows)


# Two painted bands read control layers eight pixels above them. No control is underneath
# either output band. A source edge at x=1024 must be visible to the preceding export tile.
SCENE = """<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibsvg:paint:2"
    data-nibsvg-version="2" width="1060" height="32">
  <defs>
    <nib:module id="module" src="shaders/channels.wgsl"/>
    <nib:program id="channels" kind="effect" module="#module" fn="channels" abi="2" radius="8">
      <nib:input name="scenery" label="景物"/>
      <nib:input name="tint" label="染色"/>
      <nib:input name="grain" label="颗粒"/>
      <nib:input name="fog" label="雾" required="false"/>
    </nib:program>
    <nib:effect id="mix" program="#channels"/>
    <nib:effectStack id="a"><nib:apply id="first" ref="#mix">
      <nib:bind name="grain" ref="#blue"/><nib:bind name="scenery" ref="#red"/>
      <nib:bind name="tint" ref="#green"/>
    </nib:apply></nib:effectStack>
    <nib:effectStack id="b"><nib:apply id="second" ref="#mix">
      <nib:bind name="fog" ref="#green"/><nib:bind name="grain" ref="#blue"/>
      <nib:bind name="tint" ref="#blue"/><nib:bind name="scenery" ref="#green"/>
    </nib:apply></nib:effectStack>
  </defs>
  <g id="red" fill="red" opacity=".5"><rect x="1024" width="36" height="8"/></g>
  <g id="green" fill="lime"><rect width="1060" height="8"/><rect y="16" width="1060" height="8"/></g>
  <g id="blue" fill="blue"><rect width="1060" height="8"/><rect y="16" width="1060" height="8"/></g>
  <g id="upper" nib:effects="#a"><rect y="8" width="1060" height="8"/></g>
  <g id="lower" nib:effects="#b"><rect y="24" width="1060" height="8"/></g>
</svg>"""
SHADER = """fn channels(s:NibSurface)->vec4f {
    let d = vec2f(4,-8);
    let c = nib_input_scenery(d);
    let t = nib_input_tint(d);
    let g = nib_input_grain(d);
    let f = nib_input_fog(d);
    let main = nib_sample(vec2f(0));
    return vec4f(c.r, t.g, g.b, c.a * main.a * (1.0 - 0.5 * f.a));
}
"""

CONTROL_INPUTS = {
    "upper@effect:first": [slot("scenery", "景物", "red"), slot("tint", "染色", "green"),
                           slot("grain", "颗粒", "blue"), slot("fog", "雾", None, False)],
    "lower@effect:second": [slot("scenery", "景物", "green"), slot("tint", "染色", "blue"),
                            slot("grain", "颗粒", "blue"), slot("fog", "雾", "green", False)],
}


def controls(work):
    draft = work / "controls"
    (draft / "shaders").mkdir(parents=True)
    (draft / "shaders/channels.wgsl").write_text(SHADER, encoding="utf-8")
    (draft / "scene.svg").write_text(SCENE, encoding="utf-8")
    return draft


class NamedInputs(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="nib-named-")
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.cli = InstalledSkill(self.work)

    def test_published_draft_and_package(self):
        draft = self.cli.draft(SAMPLE)
        package = published_package(self.cli, draft)
        reports = []
        swatches = {}
        for args in [("--draft", draft), (package,)]:
            check = json.loads(self.cli.run("check", *args, "--gpu", "--json"))
            self.assertTrue(check["ok"] and check["gpu"])
            report = json.loads(self.cli.run("inspect", *args, "--resources", "--json"))
            reports.append(report["bindings"])
            uses = {b["address"]: b for b in report["bindings"]}
            for address, inputs in WINDOW_INPUTS.items():
                self.assertEqual(uses[address]["inputs"], inputs, address)
                self.assertIsNone(uses[address]["source"])
                swatch = self.work / "swatch.png"
                self.cli.run("swatch", *args, "--at", address, "--out", swatch)
                pixels = rgba(swatch)
                self.assertEqual(pixels.shape, (64, 128, 4))
                self.assertTrue(pixels[:, :, 3].any(), address)
                if address in swatches:
                    np.testing.assert_array_equal(pixels, swatches[address])
                swatches[address] = pixels
        self.assertEqual(*reports)
        used = json.loads(self.cli.run("inspect", package, "--uses", "glass", "--json"))["bindings"]
        self.assertEqual({b["address"]: b["inputs"] for b in used}, WINDOW_INPUTS)
        rendered = self.cli.render("--draft", draft)
        draft.rename(draft.with_name("已移走的草稿"))
        np.testing.assert_array_equal(self.cli.render(package), rendered)

    def test_harbor_pixels_and_rebinding(self):
        draft = self.cli.draft(SAMPLE)
        package = published_package(self.cli, draft)
        full = self.cli.render(package)
        self.assertEqual(full.shape, (256, 1120, 4))

        def pixel(frame, x, y, rgb):
            np.testing.assert_allclose(frame[y, x], [*bytes.fromhex(rgb), 255], rtol=0, atol=1,
                                       err_msg=f"({x}, {y})")

        pixel(full, 261, 100, "b95441")
        pixel(full, 1023, 100, "d7795b")
        pixel(full, 1118, 100, "b9d6d4")
        np.testing.assert_array_equal(self.cli.render(package, "--region", 1016, 92, 24, 16),
                                      full[92:108, 1016:1040])
        for address, x, other in [(WEST, 261, 1023), (EAST, 1023, 261)]:
            off = self.cli.render(package, "--bypass", address)
            pixel(off, x, 100, "b9d6d4")
            np.testing.assert_array_equal(off[100, other], full[100, other])

        sea_off = self.cli.render(package, "--bypass", "harbor-tone@effect:sea-grade")
        hull_off = self.cli.render(package, "--bypass", "hull@effect:hull-grade")
        pixel(hull_off, 564, 171, "ddbc92")
        pixel(full, 564, 171, "dd8d49")
        pixel(sea_off, 564, 171, "dd8d49")
        for x, expected in [(480, "516546"), (720, "517668"), (800, "51878b")]:
            pixel(full, x, 200, expected)
            pixel(sea_off, x, 200, "51878b")

        file = draft / "scene.svg"
        original = file.read_text(encoding="utf-8")
        day = self.cli.render(package, "--layer", "day-coast")
        for old, new, x, color, other in [
            ('<nib:bind name="ripple" ref="#tide-map"/>', "", 261, "e1bf97", 1023),
            ('ref="#night-coast"', 'ref="#day-coast"', 1023, None, 261),
        ]:
            self.assertEqual(original.count(old), 1)
            file.write_text(original.replace(old, new), encoding="utf-8")
            changed = self.cli.render("--draft", draft)
            if color:
                pixel(changed, x, 100, color)
            else:
                np.testing.assert_array_equal(changed[100, x], day[100, x + 6])
                self.assertFalse(np.array_equal(changed[100, x], full[100, x]))
            np.testing.assert_array_equal(changed[100, other], full[100, other])

    def test_four_slots_per_use_and_tile_halo(self):
        draft = controls(self.work)
        package = self.work / "controls.nibsvg"
        self.cli.run("pack", "--draft", draft, "--out", package)
        uses = json.loads(self.cli.run("inspect", package, "--resources", "--json"))["bindings"]
        self.assertEqual({b["address"]: b["inputs"] for b in uses}, CONTROL_INPUTS)
        self.assertTrue(all(b["source"] is None for b in uses))
        full = self.cli.render(package)
        self.assertEqual(full.shape, (32, 1060, 4))
        # The full row is the oracle, including both sides of the 1024 seam and the
        # far right where sampling at +4 goes past the painted canvas.
        upper = np.zeros((1060, 4), dtype=np.uint8)
        upper[1020:1056] = [255, 255, 255, 128]
        lower = np.zeros_like(upper)
        lower[:1056] = [0, 0, 255, 128]
        np.testing.assert_allclose(full[12], upper, atol=1, rtol=0)
        np.testing.assert_allclose(full[28], lower, atol=1, rtol=0)
        for scale in (1, 2):
            image = full if scale == 1 else self.cli.render(package, "--scale", scale)
            region = self.cli.render(package, "--scale", scale, "--region", 1016, 6, 44, 24)
            np.testing.assert_array_equal(region, image[6*scale:30*scale, 1016*scale:])
        for address, y, other in [("upper@effect:first", 12, 28), ("lower@effect:second", 28, 12)]:
            off = self.cli.render(package, "--bypass", address)
            np.testing.assert_array_equal(off[y, 1022], [0, 0, 0, 255])
            np.testing.assert_array_equal(off[other], full[other])

    def test_named_inputs_on_masked_adjustment(self):
        draft = self.cli.draft(SAMPLE)
        scene_file = draft / "scene.svg"
        tree = ET.parse(scene_file)
        root = tree.getroot()
        window = root.find('*[@id="west-glass"]')
        position = list(root).index(window)
        root.remove(window)
        svg = "{http://www.w3.org/2000/svg}"
        mask = ET.SubElement(root.find(svg + "defs"), svg + "mask", {
            "id": "west-mask", "mask-type": "alpha", "maskUnits": "userSpaceOnUse",
            "x": "0", "y": "0", "width": "1120", "height": "256",
        })
        ET.SubElement(mask, svg + "rect", {"x": "240", "y": "90", "width": "24", "height": "22", "fill": "white"})
        adjust = ET.Element(NIB + "adjustmentLayer", {
            "id": "west-glass", NIB + "effects": "#west-stack", "mask": "url(#west-mask)",
        })
        root.insert(position, adjust)
        tree.write(scene_file, encoding="utf-8")
        enabled = self.cli.render("--draft", draft)
        bypass = self.cli.render("--draft", draft, "--bypass", WEST)
        np.testing.assert_array_equal(enabled[100, 261], [185, 84, 65, 255])
        np.testing.assert_array_equal(bypass[100, 261], [225, 191, 151, 255])
        np.testing.assert_array_equal(enabled[:, 264:], bypass[:, 264:])
        adjust.set("opacity", ".5")
        tree.write(scene_file, encoding="utf-8")
        partial = self.cli.render("--draft", draft)
        np.testing.assert_allclose(partial, (enabled.astype(float) + bypass) / 2, atol=1, rtol=0)

    def test_invalid_resources_and_cycles(self):
        draft = controls(self.work)
        package = self.work / "last-good.nibsvg"
        self.cli.run("pack", "--draft", draft, "--out", package)
        good = package.read_bytes()
        scenery = '<nib:bind name="scenery" ref="#red"/>'
        cases = [
            ("缺少必需输入", scenery, ""),
            ("未声明的绑定", scenery, scenery + '<nib:bind name="typo" ref="#red"/>'),
            ("重复绑定", scenery, scenery + scenery),
            ("缺失图层", scenery, scenery.replace("#red", "#unknown")),
            ("引用程序资源", scenery, scenery.replace("#red", "#module")),
            ("自引用", scenery, scenery.replace("#red", "#upper")),
            ("两个调用互相引用", scenery, scenery.replace("#red", "#lower")),
            ("第五个声明", "</nib:program>", '<nib:input name="extra" label="多余" required="false"/></nib:program>'),
            ("重复声明", '<nib:input name="fog"', '<nib:input name="tint"'),
            ("ABI 1 声明输入", 'abi="2"', 'abi="1"'),
            ("旧式来源混用", 'id="first" ref="#mix"', 'id="first" ref="#mix" source="#blue"'),
            ("作品格式错误", 'data-nibsvg-version="2"', 'data-nibsvg-version="1"'),
            ("缺少模块文件", "shaders/channels.wgsl", "shaders/missing.wgsl"),
        ]
        for label, old, new in cases:
            with self.subTest(case=label):
                self.assertEqual(SCENE.count(old), 1)
                xml = SCENE.replace(old, new)
                if label == "两个调用互相引用":
                    xml = xml.replace('name="scenery" ref="#green"', 'name="scenery" ref="#upper"')
                (draft / "scene.svg").write_text(xml, encoding="utf-8")
                error = json.loads(self.cli.run("check", "--draft", draft, "--json", invalid=True))
                self.assertEqual(error["code"], "ARTWORK_ERROR")
                self.assertTrue(error["message"].strip())
                if label in {"自引用", "两个调用互相引用"}:
                    self.assertRegex(error["message"], r"循环|cycle")
                self.cli.run("pack", "--draft", draft, "--out", package, invalid=True)
                self.assertEqual(package.read_bytes(), good)
        (draft / "scene.svg").write_text(SCENE, encoding="utf-8")
        shader = draft / "shaders/channels.wgsl"
        shader.write_text(SHADER.replace("nib_input_fog", "nib_input_undeclared"), encoding="utf-8")
        error = json.loads(self.cli.run("check", "--draft", draft, "--json", invalid=True))
        self.assertEqual(error["code"], "ARTWORK_ERROR")
        self.assertIn("channels.wgsl", error["message"])
        self.assertIn("undeclared", error["message"])

    def test_legacy_single_source(self):
        draft = self.cli.draft("shader-study")
        uses = json.loads(self.cli.run("inspect", "--draft", draft, "--resources", "--json"))["bindings"]
        legacy = next(b for b in uses if b["address"] == "wall@effect:bend-use")
        self.assertEqual(legacy["source"], "behind")
        self.assertEqual(legacy["inputs"], [])
        self.assertFalse(np.array_equal(self.cli.render("--draft", draft),
                                        self.cli.render("--draft", draft, "--bypass", legacy["address"])))


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] in {"--studio-fixture", "--studio-controls"}:
        print(json.dumps(make_studio_fixture(Path(sys.argv[2]), sys.argv[1] == "--studio-controls")))
    else:
        unittest.main()
