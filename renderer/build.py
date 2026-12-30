"""Build and stage the shared renderer for the CLI, Skill and Studio."""
import argparse
from base64 import b64encode
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
from tempfile import gettempdir, TemporaryDirectory

from release_version import MANIFEST, ROOT, engine_version, sync_engine, sync_skill, sync_studio

APP = ROOT / "app"
SKILL = ROOT / "nibelle"
CLI_NOTICES = APP / "cli/THIRD-PARTY.txt"


def native_build_id():
    """Identify compiled inputs, independently of Git, the OS and the checkout path."""
    gpu = MANIFEST.parent
    inputs = [MANIFEST, gpu / "Cargo.lock", gpu.parent / "shared/brushes-v1.json"]
    inputs.extend(p for p in (gpu / "src").rglob("*")
                  if p.suffix in {".rs", ".wgsl", ".ttf"} and p != gpu / "src/web.rs")
    digest = hashlib.sha256()
    for path in sorted(inputs, key=lambda p: p.as_posix()):
        data = path.read_bytes()
        if path.suffix != ".ttf":
            data = data.replace(b"\r\n", b"\n")
        digest.update(path.relative_to(ROOT).as_posix().encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(data).digest())
    return f"{engine_version()} (nibelle-source-sha256:{digest.hexdigest()})"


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
        ROOT: "nibelle",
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
    filename = "nibelle.exe" if name.startswith("windows") else "nibelle"
    for base in (SKILL, APP / "cli"):
        dest = base / "bin" / name / filename
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(binary, dest)
        dest.chmod(0o755)


def stage_native_support():
    (SKILL / "bin/nibelle").chmod(0o755)
    launchers = APP / "cli/bin"
    launchers.mkdir(parents=True, exist_ok=True)
    for name in ("nibelle", "nibelle.cmd"):
        shutil.copy2(SKILL / "bin" / name, launchers / name)

    shutil.copyfile(CLI_NOTICES, SKILL / CLI_NOTICES.name)
    shutil.copyfile(ROOT / "LICENSE", SKILL / "LICENSE")


def stage_web(bindgen: Path, version):
    """Publish both WebGPU loading paths from the same wasm-bindgen output."""
    studio = APP / "studio"
    wasm = studio / "wasm"
    wasm.mkdir(exist_ok=True)
    source = (bindgen / "nibelle.js").read_text(encoding="utf-8")
    binary = (bindgen / "nibelle_bg.wasm").read_bytes()
    # The classic wasm-bindgen output must run inside each new GPU service.
    (wasm / "nibelle.js").write_text(
        f"// Nibelle Engine v{version} wasm-sha256:{hashlib.sha256(binary).hexdigest()}\n"
        "function createNibelleBindings() {\n" + source + "\nreturn wasm_bindgen;\n}\n",
        encoding="utf-8", newline="\n",
    )
    (wasm / "nibelle_bg.wasm").write_bytes(binary)
    encoded = b64encode(binary).decode("ascii")
    (wasm / "nibelle_bg.wasm.js").write_text(
        f'document.currentScript.wasm = "{encoded}";\n', encoding="utf-8", newline="\n",
    )
    shutil.copyfile(ROOT / "LICENSE", studio / "LICENSE")
    shutil.copyfile(MANIFEST.with_name("THIRD-PARTY.txt"), studio / "THIRD-PARTY.txt")
    sync_studio()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--web", action="store_true")
    parser.add_argument("--native", action="store_true")
    parser.add_argument("--target", help="Rust target triple for the native executable")
    parser.add_argument("--binary", type=Path, help="Stage a previously built native executable")
    opts = parser.parse_args()
    if not (opts.web or opts.native or opts.binary):
        parser.error("请选择 --web、--native 或 --binary")
    if opts.native or opts.binary:
        sync_skill()
    if opts.binary:
        stage_native(opts.binary, opts.target)
    if opts.native or opts.web:
        directory = target_directory()
        cargo = ["cargo", "build", "--locked", "--release", "--manifest-path", str(MANIFEST)]
    if opts.native:
        targets = ["--target", opts.target] if opts.target else []
        env = remapped_cargo_env(os.environ, directory, opts.target or cargo_host())
        env["NIBELLE_BUILD_ID"] = native_build_id()
        subprocess.run(cargo + ["--bin", "nibelle-engine"] + targets, check=True,
                       env=env)
        name = "nibelle-engine" + (".exe" if platform_name(opts.target).startswith("windows") else "")
        stage_native(directory / (opts.target or "") / "release" / name, opts.target)
    if opts.native or opts.binary:
        stage_native_support()
    if opts.web:
        version = sync_engine()
        wasm_target = "wasm32-unknown-unknown"
        subprocess.run(cargo + ["--lib", "--target", wasm_target], check=True,
                       env=remapped_cargo_env(os.environ, directory, wasm_target))
        with TemporaryDirectory(prefix="nibelle-bindgen-") as bindgen:
            subprocess.run(["wasm-bindgen", "--target", "no-modules", "--no-typescript", "--out-name", "nibelle",
                            "--out-dir", bindgen, str(directory / wasm_target / "release/nibelle_engine.wasm")],
                           check=True)
            stage_web(Path(bindgen), version)


if __name__ == "__main__":
    main()
