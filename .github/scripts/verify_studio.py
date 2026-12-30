"""Verify Studio in place and optionally stage a commit-stamped Pages copy."""
import argparse
import json
import re
import shutil
import sys
from base64 import b64encode
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from subprocess import CalledProcessError
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit


sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "renderer"))
from release_version import ROOT, STUDIO, release_commit, sync_studio

COMMIT_MARKER = "<!-- studioCommit -->"


class StudioPage(HTMLParser):
    def __init__(self):
        super().__init__()
        self.assets = set()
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


def verify():
    version = sync_studio(check=True)
    html = (STUDIO / "index.html").read_bytes().decode("utf-8")
    if html.count(COMMIT_MARKER) != 1:
        raise SystemExit(f"Expected exactly one {COMMIT_MARKER} in index.html")
    if re.search(r"__[A-Z_]+__", html):
        raise SystemExit("Unresolved placeholder in index.html")
    page = StudioPage()
    page.feed(html)
    page.close()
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
    print(f"Verified Studio v{version}: {len(files)} files, {len(page.catalog)} examples")
    return files, html


def stage(out):
    if out.resolve().is_relative_to(STUDIO.resolve()) or out.exists() or out.is_symlink():
        raise ValueError("--out must be a new directory outside app/studio")
    commit = release_commit()
    files, html = verify()
    link = (f'<dt>Commit</dt><dd><a href="https://github.com/luern0313/Nibelle-Studio/commit/{commit}" '
            f'target="_blank" rel="noopener noreferrer"><span>{commit[:7]}<i data-icon="external"></i></span></a></dd>')
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out.parent) as temp:
        site = Path(temp) / "studio"
        for name, source in files.items():
            dest = site / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            if name == "index.html":
                dest.write_bytes(html.replace(COMMIT_MARKER, link).encode("utf-8"))
            else:
                shutil.copyfile(source, dest)
        if release_commit(temporary=site.resolve()) != commit:
            raise ValueError("Git commit changed while staging Studio")
        site.rename(out)
    print(f"Staged Studio at {commit} in {out}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="Stage a Pages release in a new directory")
    args = parser.parse_args()
    try:
        if args.out is None:
            verify()
        else:
            stage(args.out)
    except (OSError, ValueError, CalledProcessError) as exc:
        parser.error(str(exc))
