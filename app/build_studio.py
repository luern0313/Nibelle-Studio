"""Bundle the offline Studio from its source files."""
import json
from pathlib import Path
from base64 import b64encode
from html import escape
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parent
UI = ROOT / "studio"
PANEL = UI / "layer-panel"
BRUSHES = UI / "brush-panel"
CANVAS = UI / "canvas-tools"
PLAYBACK = UI / "playback"
ENGINE = ROOT.parent / "renderer"


def build():
    page = (UI/"shell.html").read_text(encoding="utf-8")
    package = json.loads((ROOT/"package.json").read_text(encoding="utf-8"))
    page = page.replace("__STUDIO_VERSION__", escape(package["version"]))
    engine = (UI/"scene-model.js").read_text(encoding="utf-8")
    notices=(ENGINE/"gpu/THIRD-PARTY.txt").read_text(encoding="utf-8")
    # Preserve trailing spaces in the license text without emitting trailing HTML whitespace.
    notices_html = escape(notices).replace(" \n", "&#32;\n")
    page=page.replace("</body>",'<template id="thirdPartyNotices">'+notices_html+"</template></body>")
    page = page.replace("/*__RENDERER__*/", engine)
    wasm = UI / "wasm"
    page = page.replace("/*__GPU_BINDINGS__*/", (wasm/"nibelle.js").read_text(encoding="utf-8"))
    page = page.replace("/*__GPU_WORKER__*/", (UI/"gpu-worker.js").read_text(encoding="utf-8"))
    page = page.replace("__GPU_WASM__", b64encode((wasm/"nibelle_bg.wasm").read_bytes()).decode("ascii"))
    page = page.replace("/*__GPU_STUDIO__*/", (UI/"gpu.js").read_text(encoding="utf-8"))
    page = page.replace("/*__CAMERA__*/", "\n".join((UI/name).read_text(encoding="utf-8")
                                                  for name in ("camera-cache.js", "camera-tiles.js", "camera-view.js")))
    for marker, (folder, files) in {
        "PANEL_STYLE": (PANEL, ("panel.css", "tree.css")),
        "PANEL_SCRIPT": (PANEL, ("ui.js", "model.js", "shader-card.js", "tree.js")),
        "BRUSH_STYLE": (BRUSHES, ("panel.css",)),
        "BRUSH_PANEL": (BRUSHES, ("model.js", "samples.js", "panel.js")),
        "CANVAS_STYLE": (CANVAS, ("tools.css",)),
        "CANVAS_TOOLS": (CANVAS, ("geometry.js", "stroke-hit.js", "hit-test.js", "overlay.js", "tools.js")),
        "PLAYBACK_STYLE": (PLAYBACK, ("playback.css",)),
        "PLAYBACK": (PLAYBACK, ("timeline.js", "camera.js", "player.js", "view.js")),
    }.items():
        page = page.replace("/*__" + marker + "__*/", "\n".join((folder / f).read_text(encoding="utf-8") for f in files))
    for marker, filename in {
        "STYLE": "studio.css",
        "ABOUT": "about.js",
        "LAYER_MODEL": "layer-model.js",
        "LAYER_STACK": "layer-stack.js",
        "LAYER_THUMBNAILS": "layer-thumbnails.js",
        "LAYERS": "layers.js",
        "WORKSPACE": "workspace-storage.js",
        "EXAMPLE_CATALOG": "examples/catalog.json",
        "EXAMPLES": "examples.js",
        "APP": "app.js",
    }.items():
        page = page.replace("/*__" + marker + "__*/", (UI / filename).read_text(encoding="utf-8"))
    output=ROOT/"studio.html"
    with NamedTemporaryFile("w", dir=ROOT, encoding="utf-8", delete=False) as stream:
        staged=Path(stream.name)
        try:
            stream.write(page)
        except BaseException:
            stream.close()
            staged.unlink(missing_ok=True)
            raise
    try:
        staged.replace(output)
    finally:
        staged.unlink(missing_ok=True)
    return output

if __name__=="__main__":
    print(build().name)
