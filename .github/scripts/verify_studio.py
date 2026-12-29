"""Check the static Pages directory without generating or modifying it."""
import json
import re
from base64 import b64encode
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[2]
STUDIO = ROOT / "app/studio"


class StudioPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = set()
        self.version = ""
        self.catalog = []
        self.element_id = None

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.element_id = attrs.get("id")
        ref = attrs.get("src") or attrs.get("href")
        if not ref or ref.startswith("#"):
            return
        url = urlsplit(ref)
        if tag == "a" and url.scheme == "https":
            return
        path = PurePosixPath(unquote(url.path))
        if url.scheme or url.netloc or path.is_absolute() or ".." in path.parts:
            raise SystemExit(f"Asset outside Studio: {ref}")
        self.assets.add(str(path))

    def handle_endtag(self, tag):
        self.element_id = None

    def handle_data(self, data):
        if self.element_id == "exampleCatalog":
            self.catalog = json.loads(data)
        elif self.element_id == "studioVersion":
            self.version = data.strip()


def verify():
    html = (STUDIO / "index.html").read_text(encoding="utf-8")
    if re.search(r"__[A-Z_]+__", html):
        raise SystemExit("Unresolved placeholder in index.html")
    page = StudioPage()
    page.feed(html)
    page.close()
    package = json.loads((ROOT / "app/package.json").read_text(encoding="utf-8"))
    if page.version != "v" + package["version"]:
        raise SystemExit("Studio version differs from app/package.json")
    if not page.catalog:
        raise SystemExit("Missing example catalog in index.html")

    # Only the engine and example assets are requested dynamically.
    wasm = "wasm/nibelle_bg.wasm"
    expected = page.assets | {"index.html", wasm, wasm + ".js"}
    for entry in page.catalog:
        expected.update(f"examples/{entry['title']}.{ext}" for ext in ("js", "webp"))
        if entry.get("reference"):
            expected.add(f"examples/{entry['title']}.reference.js")
    files = {file.relative_to(STUDIO).as_posix(): file for file in STUDIO.rglob("*") if file.is_file()}
    if expected != files.keys():
        raise SystemExit(f"Missing: {sorted(expected - files.keys())}\nUnreferenced: {sorted(files.keys() - expected)}")
    for name, file in files.items():
        if file.is_symlink() or not file.stat().st_size:
            raise SystemExit(f"Expected a non-empty regular file: {name}")

    binary = b64encode(files[wasm].read_bytes())
    if files[wasm + ".js"].read_bytes().strip() != b'document.currentScript.wasm = "' + binary + b'";':
        raise SystemExit("Offline WASM differs from the online binary")
    for original in (ROOT / "LICENSE", ROOT / "renderer/gpu/THIRD-PARTY.txt"):
        if (STUDIO / original.name).read_bytes() != original.read_bytes():
            raise SystemExit(f"Studio copy differs from {original.name}")
    print(f"Verified Studio {page.version}: {len(files)} files, {len(page.catalog)} examples")


if __name__ == "__main__":
    verify()
