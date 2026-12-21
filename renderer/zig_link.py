"""在 Windows 上适配 Rust 交给 Zig 和 Darwin LLD 的链接参数。由 build_native.py 调用。"""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory


def link_macos(args):
    # rustc 为 Darwin 逐行给参数加双引号。LLD 按 POSIX 规则解读反斜杠，
    # 仅在响应文件中转换路径分隔符，保留 rustc 传入的 -flavor darwin 和签名参数。
    with TemporaryDirectory() as tmp:
        for index, arg in enumerate(args):
            if arg.startswith("@"):
                response = Path(tmp) / f"{index}.rsp"
                content = Path(arg[1:]).read_text(encoding="utf-8")
                response.write_text(content.replace("\\", "/"), encoding="utf-8")
                args[index] = "@" + str(response)
        return subprocess.run([os.environ["NIBELLE_LLD"], *args]).returncode


def link_linux(target, args):
    inputs = []
    for arg in args:
        if arg.startswith("@"):
            # rustc 的 GNU 响应文件使用 UTF-8，并转义反斜杠、引号和空格。
            inputs.extend(shlex.split(Path(arg[1:]).read_text(encoding="utf-8")))
        else:
            inputs.append(arg)
    out = Path(inputs[inputs.index("-o") + 1]).resolve().parent
    # Zig 会再次把这些参数展开给 LLD。用同目录文件名避开 Windows 的命令行长度限制。
    cortex_fix = "-Wl,--fix-cortex-a53-843419"
    replay = cortex_fix in inputs
    lines = []
    for arg in inputs:
        if arg == cortex_fix:
            continue
        path = Path(arg)
        if path.is_absolute():
            arg = path.name if path.parent == out else path.as_posix()
        lines.append('"' + arg.replace("\\", "/").replace('"', '\\"') + '"')
    with TemporaryDirectory() as tmp:
        response = Path(tmp) / "zig.rsp"
        response.write_text("\n".join(lines), encoding="utf-8")
        zig = os.environ["NIBELLE_ZIG"]
        env = os.environ.copy()
        if replay:
            # Zig 0.14 的 cc 驱动拒收 A53 勘误参数，其配套的 ELF LLD 支持此参数。
            # 复用 LLD 自己记录的输入、glibc 及启动文件，交给同一 LLD 补上勘误修复。
            archive = Path(tmp) / "link.tar"
            env["LLD_REPRODUCE"] = str(archive)
        result = subprocess.run([zig, "cc", "-target", target, "@" + str(response)], cwd=out, env=env)
        if result.returncode or not replay:
            return result.returncode
        with tarfile.open(archive) as tar:
            tar.extractall(tmp, filter="data")
        recorded = Path(tmp) / "link"
        subprocess.run([zig, "ld.lld", "@response.txt", "--fix-cortex-a53-843419", "-o", "fixed"],
                       cwd=recorded, check=True)
        shutil.copyfile(recorded / "fixed", inputs[inputs.index("-o") + 1])
        return 0


if __name__ == "__main__":
    target, *args = sys.argv[1:]
    sys.exit(link_macos(args) if target.endswith("-macos") else link_linux(target, args))
