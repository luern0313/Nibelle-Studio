"""在 Windows 的独立 GNU 工具链中预热或构建五个平台的原生 CLI。

python -B renderer/build_native.py prepare        离线预热并运行 Windows 探针
python -B renderer/build_native.py build          构建到 %TEMP%/nibelle-engine-dev/native-release/target
python -B renderer/build_native.py build --stage  发布时构建、校验并更新两处 bin
"""
import argparse
from contextlib import ExitStack
import hashlib
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile

from build import APP, SKILL, platform_name, remapped_cargo_env, stage_native_support


GPU = Path(__file__).resolve().parent / "gpu"
HOST = "x86_64-pc-windows-gnu"
TARGETS = (
    HOST,
    "x86_64-unknown-linux-gnu",
    "x86_64-apple-darwin", "aarch64-apple-darwin",
    "aarch64-unknown-linux-gnu",
)
PROBE = """fn main() {
    let instance = wgpu::Instance::default();
    for adapter in instance.enumerate_adapters(wgpu::Backends::all()) {
        let info = adapter.get_info();
        println!("{:?} {:?} {}", info.backend, info.device_type, info.name);
    }
}
"""


def write_if_changed(path, data):
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)


def warm_manifest(work):
    # 与正式程序共用锁文件、依赖和 release profile。用独立的 bin 名保存探针。
    project = work / "probe"
    bins = project / "src/bin"
    bins.mkdir(parents=True, exist_ok=True)
    manifest = (GPU / "Cargo.toml").read_text(encoding="utf-8")
    manifest = manifest.replace("[lib]\n", '[lib]\nname = "nibelle_probe_lib"\n', 1)
    write_if_changed(project / "Cargo.toml", manifest.encode("utf-8"))
    write_if_changed(project / "Cargo.lock", (GPU / "Cargo.lock").read_bytes())
    write_if_changed(project / "src/lib.rs", b"")
    write_if_changed(bins / "nibelle-link-probe.rs", PROBE.encode("utf-8"))
    return project / "Cargo.toml"


def seed_registry(kit, cargo_home):
    # 复用 sparse index 和原始 .crate。Cargo 重新校验、解包到本次构建独用的 src。
    for name in ("index", "cache"):
        source = kit / "cargo-home/registry" / name
        dest = cargo_home / "registry" / name
        for file in source.rglob("*"):
            if file.is_file():
                out = dest / file.relative_to(source)
                if not out.exists() or out.stat().st_size != file.stat().st_size:
                    out.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(file, out)


def target_env(base, kit, toolchain, work, target):
    env = base.copy()
    prefix = "CARGO_TARGET_" + target.upper().replace("-", "_")
    linker_flags = ()
    if "linux" in target:
        arch = target.split("-")[0]
        linker = work / f"{arch}-linux.cmd"
        command = f'@"%NIBELLE_PYTHON%" -B "%NIBELLE_ZIG_LINK%" {arch}-linux-gnu.2.28 %*\r\n'
        write_if_changed(linker, command.encode("ascii"))
        env[prefix + "_LINKER"] = str(linker)
        env["NIBELLE_PYTHON"] = sys.executable
        env["NIBELLE_ZIG_LINK"] = str(Path(__file__).with_name("zig_link.py").resolve())
        env["NIBELLE_ZIG"] = str(kit / "zig-tools/ziglang/zig.exe")
        env["ZIG_GLOBAL_CACHE_DIR"] = str(work / "zig-cache")
        env["ZIG_LOCAL_CACHE_DIR"] = str(work / "zig-local")
    elif "darwin" in target:
        env["SDKROOT"] = (kit / "MacOSX12.3.sdk").as_posix()
        env["NIBSDK_LLD"] = str(toolchain / "lib/rustlib" / HOST / "bin/rust-lld.exe")
        env[prefix + "_LINKER"] = str(kit / "darwin-link.exe")
        linker_flags = ("-Clinker-flavor=ld64.lld", "-Clink-arg=-adhoc_codesign")
    return remapped_cargo_env(env, Path(env["CARGO_TARGET_DIR"]), target, kit=kit, linker_flags=linker_flags)


def signed_macho(data):
    """核验本工具链 ld64.lld 的 ad hoc CodeDirectory 和逐页 SHA-256。"""
    offset = 32
    for _ in range(struct.unpack_from("<I", data, 16)[0]):
        cmd, size = struct.unpack_from("<II", data, offset)
        if cmd == 0x1D:  # LC_CODE_SIGNATURE
            start, length = struct.unpack_from("<II", data, offset + 8)
            sig = memoryview(data)[start:start + length]
            if len(sig) != length or struct.unpack_from(">III", sig) != (0xFADE0CC0, length, 1):
                return False
            slot, relative = struct.unpack_from(">II", sig, 12)
            cd = sig[relative:]
            magic, cd_size, _, flags, hashes, _, _, pages, limit = struct.unpack_from(">9I", cd)
            hash_size, hash_type, _, shift = struct.unpack_from("4B", cd, 36)
            page = 1 << shift
            if (slot != 0 or magic != 0xFADE0C02 or len(cd) != cd_size or not flags & 2
                    or (hash_size, hash_type) != (32, 2) or limit != start
                    or pages != (limit + page - 1) // page or hashes + pages * 32 > cd_size):
                return False
            for idx in range(pages):
                block = data[idx * page:min((idx + 1) * page, limit)]
                if hashlib.sha256(block).digest() != cd[hashes + idx * 32:hashes + (idx + 1) * 32]:
                    return False
            return True
        offset += size
    return False


def verify_binary(file, target):
    data = file.read_bytes()
    arm = target.startswith("aarch64")
    if "windows" in target:
        pe = struct.unpack_from("<I", data, 0x3C)[0]
        valid = (data[:2] == b"MZ" and data[pe:pe + 6] == b"PE\0\0\x64\x86"
                 and struct.unpack_from("<H", data, pe + 24)[0] == 0x20B)
    elif "linux" in target:
        valid = (data[:6] == b"\x7fELF\x02\x01"
                 and struct.unpack_from("<H", data, 18)[0] == (183 if arm else 62))
    else:
        magic, cpu, _, kind = struct.unpack_from("<IIII", data)
        valid = magic == 0xFEEDFACF and cpu == (0x100000C if arm else 0x1000007) and kind == 2 and signed_macho(data)
    if not valid:
        raise ValueError(f"{target} 架构、格式或签名段异常：{file}")
    digest = hashlib.sha256(data).hexdigest()
    print(f"{target}  {digest}  {file}", flush=True)
    return digest


def stage_binaries(candidates, directories):
    pending = []
    installed = []
    with ExitStack() as temps:
        for target, source, digest in candidates:
            filename = "nibelle.exe" if target == HOST else "nibelle"
            for base in directories:
                dest = base / platform_name(target) / filename
                dest.parent.mkdir(parents=True, exist_ok=True)
                folder = Path(temps.enter_context(tempfile.TemporaryDirectory(dir=dest.parent)))
                staged = folder / filename
                shutil.copyfile(source, staged)
                staged.chmod(0o755)
                if hashlib.sha256(staged.read_bytes()).hexdigest() != digest:
                    raise ValueError(f"暂存副本 SHA-256 不匹配：{dest}")
                previous = None
                if dest.exists():
                    previous = folder / "previous"
                    shutil.copy2(dest, previous)
                pending.append((staged, dest, previous))
        try:
            for staged, dest, previous in pending:
                staged.replace(dest)
                installed.append((dest, previous))
        except BaseException:
            for dest, previous in reversed(installed):
                if previous is None:
                    dest.unlink()
                else:
                    previous.replace(dest)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["prepare", "build"], help="prepare 编译独立 wgpu 探针，build 编译 CLI 到私有缓存")
    parser.add_argument("--kit", type=Path, default=Path(tempfile.gettempdir()) / "nibelle-engine-dev")
    parser.add_argument("--stage", action="store_true", help="将全部已校验的正式程序同步到 skill 和 CLI 的 bin")
    args = parser.parse_args()
    if args.stage and args.action != "build":
        parser.error("--stage 仅用于 build")
    kit = args.kit.resolve()
    work = kit / "native-release"
    work.mkdir(parents=True, exist_ok=True)
    toolchain = kit / "rustup-home/toolchains" / f"stable-{HOST}"
    cargo = toolchain / "bin/cargo.exe"
    cargo_home = work / "cargo-home"
    target_dir = work / "target"
    env = dict(os.environ, CARGO_HOME=str(cargo_home), CARGO_TARGET_DIR=str(target_dir),
               RUSTC=str(toolchain / "bin/rustc.exe"), RUSTUP_HOME=str(kit / "rustup-home"),
               PATH=os.pathsep.join(map(str, (toolchain / "bin", kit / "ucrt64/bin", os.environ["PATH"]))))
    prepare = args.action == "prepare"
    if prepare:
        seed_registry(kit, cargo_home)
    manifest = warm_manifest(work) if prepare else GPU / "Cargo.toml"
    binary = "nibelle-link-probe" if prepare else "nibelle-engine"
    candidates = []
    for target in TARGETS:
        print(f"构建 {target} / {binary}", flush=True)
        subprocess.run([cargo, "build", "--frozen", "--release", "--manifest-path", manifest,
                        "--bin", binary, "--target", target],
                       env=target_env(env, kit, toolchain, work, target), cwd=work, check=True)
        file = target_dir / target / "release" / (binary + (".exe" if target == HOST else ""))
        candidates.append((target, file, verify_binary(file, target)))
        if target == HOST:
            subprocess.run([file, *([] if prepare else ["capabilities", "--json"])], cwd=work, check=True)
    if args.stage:
        stage_native_support()
        stage_binaries(candidates, (SKILL / "bin", APP / "cli/bin"))


if __name__ == "__main__":
    main()
