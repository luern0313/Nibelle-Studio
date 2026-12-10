"""Build and stage the shared renderer into the two offline deliveries."""
import argparse
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
from tempfile import gettempdir
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "redraw-demo"
SKILL = ROOT / "nibsvg-anime-redraw"
MANIFEST = ROOT / "renderer/gpu/Cargo.toml"


def target_directory():
    info = subprocess.check_output(["cargo", "metadata", "--manifest-path", str(MANIFEST),
                                    "--no-deps", "--format-version", "1"], encoding="utf-8")
    return Path(json.loads(info)["target_directory"])


def cargo_host():
    version = subprocess.check_output(["cargo", "-vV"], encoding="utf-8")
    for line in version.splitlines():
        if line.startswith("host: "):
            return line.removeprefix("host: ")
    raise RuntimeError("无法从 cargo -vV 读取宿主目标")


def remapped_cargo_env(env, directory, target=None, *, kit=None, linker_flags=()):
    encoded = env.get("CARGO_ENCODED_RUSTFLAGS")
    if encoded is not None:
        flags = encoded.split("\x1f") if encoded else []
    else:
        target_flags = "CARGO_TARGET_" + target.upper().replace("-", "_") + "_RUSTFLAGS" if target else ""
        flags = env.get("RUSTFLAGS", env.get(target_flags, env.get("CARGO_BUILD_RUSTFLAGS", ""))).split()
    flags.extend(linker_flags)

    home = Path.home()
    roots = {
        home: "build-home",
        Path(gettempdir()).resolve(): "build-temp",
        Path(env.get("RUSTUP_HOME") or home / ".rustup").resolve(): "rustup",
        Path(env.get("CARGO_HOME") or home / ".cargo").resolve(): "cargo",
        ROOT: "nibsvg",
        directory.resolve(): "build-output",
    }
    if kit is not None:
        roots.setdefault(kit.resolve(), "toolchain")
    # Rust uses the last matching prefix. Place specific roots after their parents.
    for root in sorted(roots, key=lambda path: len(path.parts)):
        for spelling in sorted({str(root), root.as_posix()}):
            flags.append(f"--remap-path-prefix={spelling}={roots[root]}")
    return dict(env, CARGO_ENCODED_RUSTFLAGS="\x1f".join(flags))


def platform_name(target):
    if target:
        arch = target.split("-")[0]
        system = next((name for key, name in (("windows", "windows"), ("darwin", "macos"), ("linux", "linux"))
                       if key in target), None)
    else:
        arch = platform.machine().lower()
        system = {"Windows": "windows", "Darwin": "macos", "Linux": "linux"}.get(platform.system())
    arch = {"x86_64": "x64", "amd64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(arch)
    if not arch or not system:
        raise ValueError(f"不支持的目标 {target}")
    return f"{system}-{arch}"


def stage_native(binary, target):
    name = platform_name(target)
    filename = "nibsvg.exe" if name.startswith("windows") else "nibsvg"
    for base in (SKILL, DEMO / "cli"):
        dest = base / "bin" / name / filename
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(binary, dest)
        dest.chmod(0o755)


def stage_native_support():
    sources = {"__main__.py": DEMO / "nibsvg.py"}
    for name in ("__init__", "images", "comparison", "diagnosis"):
        sources[f"cli/{name}.py"] = DEMO / "cli" / (name + ".py")
    for name in ("elements", "ink", "review"):
        sources[f"quality/{name}.py"] = DEMO / "quality" / (name + ".py")
    target = SKILL / "runtime/nibsvg.pyz"
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "w", compression=ZIP_DEFLATED) as bundle:
        bundle.writestr(ZipInfo("quality/__init__.py"), "")
        for name, source in sources.items():
            bundle.writestr(ZipInfo(name), source.read_bytes(), compress_type=ZIP_DEFLATED)
    dest = DEMO / "cli/runtime"
    dest.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(target, dest / target.name)
    (SKILL / "bin/nibsvg").chmod(0o755)
    launchers = DEMO / "cli/bin"
    launchers.mkdir(parents=True, exist_ok=True)
    for name in ("nibsvg", "nibsvg.cmd"):
        shutil.copy2(SKILL / "bin" / name, launchers / name)

    notices = MANIFEST.with_name("THIRD-PARTY.txt").read_text(encoding="utf-8")
    for folder in (DEMO / "cli", SKILL / "runtime"):
        target = folder / "THIRD-PARTY.txt"
        if not target.is_file() or target.read_text(encoding="utf-8") != notices:
            target.write_text(notices, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", action="store_true")
    parser.add_argument("--native", action="store_true")
    parser.add_argument("--target", help="Rust target triple for the native executable")
    parser.add_argument("--binary", type=Path, help="Stage a previously built native executable")
    opts = parser.parse_args()
    if not (opts.web or opts.native or opts.binary):
        parser.error("请选择 --web、--native 或 --binary")
    if opts.binary:
        stage_native(opts.binary, opts.target)
    if opts.native or opts.web:
        directory = target_directory()
        cargo = ["cargo", "build", "--locked", "--release", "--manifest-path", str(MANIFEST)]
    if opts.native:
        targets = ["--target", opts.target] if opts.target else []
        subprocess.run(cargo + ["--bin", "nibsvg-gpu"] + targets, check=True,
                       env=remapped_cargo_env(os.environ, directory, opts.target or cargo_host()))
        name = "nibsvg-gpu" + (".exe" if platform_name(opts.target).startswith("windows") else "")
        stage_native(directory / (opts.target or "") / "release" / name, opts.target)
    if opts.native or opts.binary:
        stage_native_support()
    if opts.web:
        wasm_target = "wasm32-unknown-unknown"
        subprocess.run(cargo + ["--lib", "--target", wasm_target], check=True,
                       env=remapped_cargo_env(os.environ, directory, wasm_target))
        wasm_dir = DEMO / "studio/wasm"
        subprocess.run(["wasm-bindgen", "--target", "no-modules", "--no-typescript", "--out-name", "nibsvg",
                        "--out-dir", str(wasm_dir),
                        str(directory / wasm_target / "release/nibsvg_gpu.wasm")], check=True)
        subprocess.run([sys.executable, "-B", str(DEMO / "build_studio.py")], check=True)


if __name__ == "__main__":
    main()
