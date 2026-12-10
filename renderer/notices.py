"""Collect the notices shipped by the Rust dependencies used in the offline builds."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent
TARGETS = ("wasm32-unknown-unknown", "x86_64-pc-windows-gnu", "x86_64-apple-darwin",
           "aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "aarch64-unknown-linux-gnu")


def main():
    packages = {}
    for target in TARGETS:
        output = subprocess.check_output(["cargo","metadata","--locked","--format-version","1",
                                          "--filter-platform",target,"--manifest-path",str(ROOT/"gpu/Cargo.toml")])
        meta = json.loads(output)
        used = {node["id"] for node in meta["resolve"]["nodes"]}
        packages.update({p["id"]:p for p in meta["packages"] if p["id"] in used and p["source"]})
    groups = {}
    index = []
    for package in sorted(packages.values(),key=lambda p:(p["name"],p["version"])):
        folder = Path(package["manifest_path"]).parent
        label = f'{package["name"]} {package["version"]}'
        index.append(f'{label}  {package["license"] or ""}  {package["repository"] or ""}')
        paths = {path for pattern in ("LICENSE*","LICENCE*","COPYING*","NOTICE*") for path in folder.glob(pattern)}
        if package["license_file"]:
            paths.add(folder/package["license_file"])
        for path in sorted(paths):
            if path.is_file():
                notice = path.read_text(encoding="utf-8",errors="replace").strip()
                if notice:
                    groups.setdefault(notice,set()).add(label)
    sections = ["NibSVG rendering engine – third-party notices", "\n".join(index)]
    sections += [" / ".join(sorted(names)) + "\n\n" + text for text,names in groups.items()]
    (ROOT/"gpu/THIRD-PARTY.txt").write_text("\n\n".join(sections)+"\n",encoding="utf-8")


if __name__ == "__main__":
    main()
