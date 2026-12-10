"""Rebuild the optional-per-command, offline payloads pinned in runtime-lock.json."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile
from tempfile import TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
DEST = ROOT.parent / "nibsvg-anime-redraw/runtime"


def sha256(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def fetch(entry, folder):
    file = folder / entry["name"]
    if file.exists() and sha256(file) == entry["sha256"]:
        return file
    with urlopen(entry["url"], timeout=180) as response, file.open("wb") as out:
        shutil.copyfileobj(response, out)
    if sha256(file) != entry["sha256"]:
        raise ValueError(f"下载校验失败 {file.name}")
    return file


def entry(name, mode):
    p = PurePosixPath(name)
    if p.is_absolute() or ".." in p.parts or "\\" in name:
        raise ValueError(f"无效归档路径 {name}")
    info = ZipInfo(str(p))
    info.create_system = 3
    info.external_attr = (0o100000 | (mode & 0o777)) << 16
    info.compress_type = ZIP_DEFLATED
    return info


def analysis(output, python, wheels, system):
    site = "python/Lib/site-packages/" if system == "windows-x64" else "python/lib/python3.11/site-packages/"
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=3) as bundle:
        with tarfile.open(python, "r:gz") as package:
            for item in package.getmembers():
                if not (item.isfile() or item.islnk() or item.issym()):
                    continue
                # Wheels below provide the application dependencies. An installer,
                # headers, static libraries and interpreter aliases are unnecessary.
                if ("/site-packages/" in item.name or item.name.startswith(("python/include/","python/share/man/"))
                    or item.name.endswith((".a",".lib",".pdb",".pyc")) or "/__pycache__/" in item.name):
                    continue
                if item.issym() and not ("/lib/" in item.name and ".so" in item.name):
                    continue
                source = package.extractfile(item)
                if source is None:
                    continue
                with source, bundle.open(entry(item.name,item.mode), "w") as out:
                    shutil.copyfileobj(source, out)
        for wheel in wheels:
            with ZipFile(wheel) as package:
                for item in package.infolist():
                    if item.is_dir() or item.filename.endswith(".pyc"):
                        continue
                    path = PurePosixPath(item.filename)
                    if path.parts[0].endswith(".data"):
                        if path.parts[1] not in ("purelib","platlib"):
                            continue
                        path = PurePosixPath(*path.parts[2:])
                    with package.open(item) as source, bundle.open(entry(site+str(path),0o644),"w") as out:
                        shutil.copyfileobj(source,out)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("platforms", nargs="*")
    parser.add_argument("--cache", type=Path, help="Use an existing download cache")
    args = parser.parse_args()
    lock = json.loads((ROOT/"runtime-lock.json").read_text(encoding="utf-8"))
    with TemporaryDirectory(prefix="nibsvg-build-") as work:
        for key in args.platforms or lock:
            spec = lock[key]
            cache = (args.cache or Path(work)) / key
            cache.mkdir(parents=True,exist_ok=True)
            dest = DEST / key
            dest.mkdir(parents=True,exist_ok=True)
            python = fetch(spec["python"],cache)
            library = cache / "wheels"
            library.mkdir(exist_ok=True)
            wheels = [fetch(dep,library) for dep in spec["wheels"]]
            stage = dest/"analysis.zip.tmp"
            try:
                analysis(stage,python,wheels,key)
                stage.replace(dest/"analysis.zip")
            finally:
                stage.unlink(missing_ok=True)
            print(f"{key}  {(dest/'analysis.zip').stat().st_size//1048576} MiB Python",flush=True)


if __name__=="__main__":
    main()
