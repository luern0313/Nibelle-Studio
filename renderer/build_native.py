"""在 Windows 的独立 GNU 工具链中预热或构建五个平台的原生 CLI。

python -B renderer/build_native.py prepare --setup --sdk <路径>  首次下载工具和依赖并预热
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

from build import APP, SKILL, native_build_id, platform_name, remapped_cargo_env, stage_native_support
from notices import write_native
from release_version import sync_versions


GPU = Path(__file__).resolve().parent / "gpu"
HOST = "x86_64-pc-windows-gnu"
ZIG_VERSION = "0.14.1"
ZIG_AS = "cc -c -target x86_64-windows-gnu"
HOST_IMPORTS = ("advapi32", "ole32", "oleaut32")
TARGETS = (
    HOST,
    "x86_64-unknown-linux-gnu",
    "x86_64-apple-darwin", "aarch64-apple-darwin",
    "aarch64-unknown-linux-gnu",
)
PROBE = """fn main() {
    // 实际链接静态字库，避免只编译了 C 文件却遗漏目标平台的符号问题。
    unsafe {
        let mut library = std::ptr::null_mut();
        assert_eq!(freetype_sys::FT_Init_FreeType(&mut library), 0);
        assert_eq!(freetype_sys::FT_Done_FreeType(library), 0);
    }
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
                if not out.exists():
                    out.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(file, out)


def prepare_host_imports(env, kit, work):
    # cc-rs 的 find-msvc-tools 在 Windows 宿主上链接这三项。精简 GNU 工具链缺少导入库，
    # 用 Zig 自带的 MinGW 定义生成，供构建脚本使用，无须安装 SDK 或复制系统 DLL。
    mingw = kit / "zig-tools/ziglang/lib/libc/mingw"
    zig = kit / "zig-tools/ziglang/zig.exe"
    dlltool = Path(env["NIBELLE_DLLTOOL"])
    imports = work / "gnu-imports"
    imports.mkdir(exist_ok=True)
    includes = mingw / "def-include"
    newest = max(p.stat().st_mtime_ns for p in (zig, dlltool, *includes.glob("*.def.in")))
    for name in HOST_IMPORTS:
        source = mingw / f"lib-common/{name}.def.in"
        library = imports / f"lib{name}.a"
        if library.exists() and library.stat().st_mtime_ns >= max(newest, source.stat().st_mtime_ns):
            continue
        with tempfile.TemporaryDirectory(dir=imports) as tmp:
            definition = f"{name}.def"
            subprocess.run([zig, "cc", "-target", "x86_64-windows-gnu", "-x", "c", "-E", "-P",
                            "-DDEF_X64", "-I", includes, source, "-o", definition],
                           cwd=tmp, env=env, check=True)
            subprocess.run([dlltool, "-m", "i386:x86-64", "-d", definition, "-l", library.name,
                            "-S", zig, "-f", ZIG_AS],
                           cwd=tmp, env=env, check=True)
            (Path(tmp) / library.name).replace(library)
    env["LIBRARY_PATH"] = os.pathsep.join(filter(None, (str(imports), env.get("LIBRARY_PATH"))))


def target_env(base, kit, toolchain, work, target):
    env = base.copy()
    env["NIBELLE_ZIG"] = str(kit / "zig-tools/ziglang/zig.exe")
    if "darwin" not in target:
        env.pop("SDKROOT", None)
    prefix = "CARGO_TARGET_" + target.upper().replace("-", "_")
    linker_flags = ()
    arch = target.split("-")[0]
    # cc-rs 默认向 Clang 追加 Rust 目标三元组，Zig 要求使用自己的目标名称。
    # 仅为本次构建明确指定优化和目标参数，Rust 的最终链接器仍按平台选择。
    cflags = "-O2 -ffunction-sections -fdata-sections -g0 -fPIC"
    if target == HOST:
        c_target = "x86_64-windows-gnu"
        # 与 Rust GNU 的 msvcrt 一致，避免 Zig 的 UCRT 头引入 __intrinsic_setjmpex。
        cflags += " -D__MSVCRT_VERSION__=0x0700 -U_UCRT"
        # 与 Rust GNU 链接器配套的 dlltool 负责导入库，Zig 提供汇编器。
        dlltool = work / "gnu-dlltool.cmd"
        write_if_changed(dlltool, f'@"%NIBELLE_DLLTOOL%" %* -S "%NIBELLE_ZIG%" -f "{ZIG_AS}"\r\n'.encode("ascii"))
        linker_flags = (f"-Cdlltool={dlltool}",)
    elif "linux" in target:
        c_target = f"{arch}-linux-gnu.2.28"
        linker = work / f"{arch}-linux.cmd"
    else:
        c_target = f"{arch}-macos"
        linker = work / f"{arch}-macos.cmd"
        env["SDKROOT"] = Path(env["SDKROOT"]).as_posix()
        env["NIBELLE_LLD"] = str(toolchain / "lib/rustlib" / HOST / "bin/rust-lld.exe")
        linker_flags = ("-Clinker-flavor=ld64.lld", "-Clink-arg=-adhoc_codesign")
    if target != HOST:
        command = f'@"%NIBELLE_PYTHON%" -B "%NIBELLE_ZIG_LINK%" {c_target} %*\r\n'
        write_if_changed(linker, command.encode("ascii"))
        env[prefix + "_LINKER"] = str(linker)
        env["NIBELLE_PYTHON"] = sys.executable
        env["NIBELLE_ZIG_LINK"] = str(Path(__file__).with_name("zig_link.py").resolve())
    env.update(CC=f"zig cc -target {c_target}", AR="zig ar", CFLAGS=cflags, CRATE_CC_NO_DEFAULTS="1")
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


def verify_binary(file, target, *, build_id=None, data=None):
    if data is None:
        data = file.read_bytes()
    if build_id is not None and build_id.encode("ascii") not in data:
        raise ValueError(f"{target} 缺少当前源码的构建标识，请用 --build 重新构建五个平台：{file}")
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


def tool_options(parser):
    parser.add_argument("--kit", type=Path, default=os.environ.get("NIBELLE_KIT") or
                        Path(tempfile.gettempdir()) / "nibelle-engine-dev", help="独立工具目录，默认读取 NIBELLE_KIT")
    parser.add_argument("--sdk", type=Path, help="macOS SDK 路径，也可通过 SDKROOT 或工具目录中的 MacOSX*.sdk 指定")
    parser.add_argument("--setup", action="store_true",
                        help="联网在 --kit 中准备 Rust GNU、Zig 和锁定的依赖，需要 rustup 和 pip")


def macos_sdk(kit, sdk):
    if not sdk and os.environ.get("SDKROOT"):
        sdk = Path(os.environ["SDKROOT"])
    if not sdk:
        choices = sorted(p for p in kit.glob("MacOSX*.sdk") if p.is_dir())
        if len(choices) != 1:
            raise ValueError("请用 --sdk 指定从 Xcode 取得的 macOS SDK，或在 --kit 下放置一份 MacOSX*.sdk")
        sdk = choices[0]
    for name in ("usr/lib/libSystem.tbd", "usr/lib/libobjc.tbd", "usr/lib/libiconv.tbd"):
        if not (sdk / name).is_file():
            raise ValueError(f"macOS SDK 缺少 {name}，请检查 --sdk {sdk}")
    for name in ("Metal", "Foundation", "CoreFoundation", "QuartzCore", "CoreGraphics"):
        framework = sdk / "System/Library/Frameworks" / f"{name}.framework"
        if not any(framework.rglob(f"{name}.tbd")):
            raise ValueError(f"macOS SDK 缺少 {name}.framework 的链接文件，请检查 --sdk {sdk}")
    return sdk.resolve()


def setup_tools(kit, env, cargo):
    # rustup 和 pip 只写入本次构建的私有目录，不修改开发机默认工具链。
    rustup = shutil.which("rustup") or kit / "bootstrap/rustup.exe"
    if not Path(rustup).is_file():
        raise ValueError("请先准备 rustup，或将 rustup.exe 放到 --kit 下的 bootstrap 目录")
    subprocess.run([rustup, "toolchain", "install", f"stable-{HOST}", "--profile", "minimal",
                    "--target", ",".join(TARGETS[1:]), "--force-non-host", "--no-self-update"],
                   env=env, check=True)
    subprocess.run([sys.executable, "-m", "pip", "install", "--disable-pip-version-check",
                    "--no-deps", "--only-binary=:all:", "--no-compile", "--upgrade",
                    "--target", kit / "zig-tools", f"ziglang=={ZIG_VERSION}"], check=True)
    subprocess.run([cargo, "fetch", "--locked", "--manifest-path", GPU / "Cargo.toml"], env=env, check=True)


def check_tools(kit, toolchain, dlltool):
    zig = kit / "zig-tools/ziglang/zig.exe"
    required = [toolchain / "bin/rustc.exe", toolchain / "bin/cargo.exe",
                toolchain / "lib/rustlib" / HOST / "bin/rust-lld.exe", dlltool, zig,
                dlltool.parent / "x86_64-w64-mingw32-gcc.exe", dlltool.parent / "ld.exe"]
    required.extend(zig.parent / f"lib/libc/mingw/lib-common/{name}.def.in" for name in HOST_IMPORTS)
    missing = [str(p) for p in required if not p.is_file()]
    missing.extend(t for t in TARGETS if not any((toolchain / "lib/rustlib" / t / "lib").glob("libstd-*.rlib")))
    if missing:
        raise ValueError("工具链缺少 " + "、".join(missing) + "，请检查 --kit 或使用 --setup")
    version = subprocess.check_output([zig, "version"], text=True).strip()
    if version != ZIG_VERSION:
        raise ValueError(f"需要 Zig {ZIG_VERSION}，当前为 {version}，可用 --setup 准备")


def build_all(kit, *, sdk=None, setup=False, prepare=False, stage=False):
    if os.name != "nt":
        raise ValueError("五平台交叉构建需要 Windows x64 构建机")
    kit = kit.resolve()
    sdk = macos_sdk(kit, sdk)
    sync_versions()
    work = kit / "native-release"
    work.mkdir(parents=True, exist_ok=True)
    toolchain = kit / "rustup-home/toolchains" / f"stable-{HOST}"
    cargo = toolchain / "bin/cargo.exe"
    cargo_home = work / "cargo-home"
    target_dir = work / "target"
    env = dict(os.environ, CARGO_HOME=str(cargo_home), CARGO_TARGET_DIR=str(target_dir),
               RUSTC=str(toolchain / "bin/rustc.exe"), RUSTUP_HOME=str(kit / "rustup-home"),
               ZIG_GLOBAL_CACHE_DIR=str(work / "zig-cache"), ZIG_LOCAL_CACHE_DIR=str(work / "zig-local"),
               PATH=os.pathsep.join(map(str, (toolchain / "bin", kit / "zig-tools/ziglang", os.environ["PATH"]))))
    env.setdefault("CARGO_BUILD_BUILD_DIR", str(work / "build-nibelle"))
    if setup:
        setup_tools(kit, env, cargo)
    dlltool = toolchain / "lib/rustlib" / HOST / "bin/self-contained/dlltool.exe"
    check_tools(kit, toolchain, dlltool)
    env["NIBELLE_DLLTOOL"] = str(dlltool)
    env["SDKROOT"] = str(sdk)
    prepare_host_imports(env, kit, work)
    if prepare and not setup:
        seed_registry(kit, cargo_home)
    build_id = None if prepare else native_build_id()
    if build_id:
        env["NIBELLE_BUILD_ID"] = build_id
    manifest = warm_manifest(work) if prepare else GPU / "Cargo.toml"
    binary = "nibelle-link-probe" if prepare else "nibelle-engine"
    candidates = []
    for target in TARGETS:
        print(f"构建 {target} / {binary}", flush=True)
        subprocess.run([cargo, "build", "--frozen", "--release", "--manifest-path", manifest,
                        "--bin", binary, "--target", target],
                       env=target_env(env, kit, toolchain, work, target), cwd=work, check=True)
        file = target_dir / target / "release" / (binary + (".exe" if target == HOST else ""))
        candidates.append((target, file, verify_binary(file, target, build_id=build_id)))
        if target == HOST:
            subprocess.run([file, *([] if prepare else ["capabilities", "--json"])], cwd=work, check=True)
    if build_id and build_id != native_build_id():
        raise ValueError("构建期间源码已变化，请重新构建")
    if stage:
        write_native(TARGETS, cargo=cargo, env=dict(env, CARGO_NET_OFFLINE="true"))
        stage_native_support()
        stage_binaries(candidates, (SKILL / "bin", APP / "cli/bin"))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", choices=["prepare", "build"], help="prepare 编译独立 wgpu 探针，build 编译 CLI 到私有缓存")
    tool_options(parser)
    parser.add_argument("--stage", action="store_true", help="将全部已校验的正式程序同步到 skill 和 CLI 的 bin")
    args = parser.parse_args()
    if args.stage and args.action != "build":
        parser.error("--stage 仅用于 build")
    try:
        build_all(args.kit, sdk=args.sdk, setup=args.setup, prepare=args.action == "prepare", stage=args.stage)
    except (OSError, ValueError, subprocess.CalledProcessError, struct.error) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
