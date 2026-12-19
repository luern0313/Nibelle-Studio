"""为 Windows 上的 Rust GNU / Zig 链接缩短 LTO 对象路径。由 build_native.py 调用。"""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tarfile
from tempfile import TemporaryDirectory


def main():
    target, *args = sys.argv[1:]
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
    sys.exit(main())
