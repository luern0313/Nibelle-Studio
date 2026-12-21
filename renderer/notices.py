"""Generate native CLI notices by default, or the renderer's Web notices with --web."""
import argparse
import json
from pathlib import Path
import subprocess

from build import CLI_NOTICES, MANIFEST
from release_version import sync_versions


def collect(targets, *, cargo="cargo", env=None):
    packages = {}
    for target in targets:
        output = subprocess.check_output([cargo, "metadata", "--locked", "--format-version", "1",
                                          "--filter-platform", target, "--manifest-path", MANIFEST],
                                         env=env)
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
    sections = ["\n".join(index)]
    sections += [" / ".join(sorted(names)) + "\n\n" + text for text,names in groups.items()]
    return sections


def write_notices(dest, sections):
    body = "\n\n".join(sections)
    text = "\n".join(line.rstrip() for line in body.splitlines()) + "\n"
    if not dest.exists() or dest.read_text(encoding="utf-8") != text:
        dest.write_text(text, encoding="utf-8")


def write_native(targets, *, cargo="cargo", env=None):
    sections = ["Nibelle CLI – third-party notices", *collect(targets, cargo=cargo, env=env)]
    analysis = MANIFEST.parent / "src/analysis"
    sections.extend((analysis / name).read_text(encoding="utf-8").strip()
                    for name in ("FONT-LICENSES.txt", "NOTICE-ink.txt"))
    write_notices(CLI_NOTICES, sections)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", action="store_true", help="仅更新 Web 渲染器的依赖声明")
    args = parser.parse_args()
    sync_versions()
    if args.web:
        dest = MANIFEST.with_name("THIRD-PARTY.txt")
        sections = ["Nibelle Engine – third-party notices", *collect(["wasm32-unknown-unknown"])]
        write_notices(dest, sections)
    else:
        from build_native import TARGETS
        write_native(TARGETS)


if __name__ == "__main__":
    main()
