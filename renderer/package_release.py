"""将独立的 Nibelle Skill 及五个平台的原生 CLI 装入一个 ZIP。"""
import argparse
from hashlib import sha256
import os
from pathlib import Path
import stat
import struct
import subprocess
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile, ZipInfo

from build import ROOT, SKILL, native_build_id, platform_name
from build_native import HOST, TARGETS, build_all, tool_options, verify_binary
from release_version import print_release_info, release_commit, stamp_skill, sync_skill


# Skill 目录也可能留有旧运行时或本地试稿。按文件列出，缺少任何一件都失败。
SKILL_FILES = (
    "SKILL.md", "LICENSE", "THIRD-PARTY.txt", "agents/openai.yaml", "scripts/fringe-drift.ps1",
    "references/brushes.md", "references/brushwork.md", "references/redraw.md",
    "references/review-loop.md", "references/shader-workflow.md",
    "assets/fringe-drift-review.png", "assets/fringe-study.svg",
    "assets/named-input-study/scene.svg", "assets/named-input-study/shaders/glass.wgsl",
    "assets/named-input-study/shaders/tone.wgsl", "assets/shader-study/scene.svg",
    "assets/shader-study/assets/tip.png", "assets/shader-study/shaders/candies.wgsl",
    "assets/shader-study/shaders/ink.wgsl", "bin/nibelle", "bin/nibelle.cmd",
)


def manifest(bin_dir):
    for name in SKILL_FILES:
        yield f"nibelle/{name}", SKILL / name, None
    for target in TARGETS:
        filename = "nibelle.exe" if target == HOST else "nibelle"
        name = f"{platform_name(target)}/{filename}"
        yield f"nibelle/bin/{name}", bin_dir / name, target


def release_path(version, out, out_dir):
    name = f"Nibelle-Skill-v{version}.zip"
    if out is None:
        return out_dir / name
    if out.suffix.lower() != ".zip":
        raise ValueError("--out 必须指定 .zip 文件")
    if out.name.lower().startswith("nibelle-skill-v") and out.name != name:
        raise ValueError(f"发布文件名与当前版本不符，请改用 {name} 或用 --out-dir 指定目录")
    return out


def package(out, bin_dir, version, commit):
    out.parent.mkdir(parents=True, exist_ok=True)
    private = {s.encode("utf-8") for root in (ROOT, Path.home())
               for s in (str(root) + os.sep, root.as_posix() + "/")}
    expected = {}
    build_id = native_build_id()
    with NamedTemporaryFile(dir=out.parent, delete=False) as f:
        temp = Path(f.name)
    try:
        with ZipFile(temp, "w") as archive:
            for name, source, target in manifest(bin_dir):
                if not source.is_file() or source.resolve() != source or not source.stat().st_size:
                    raise ValueError(f"需要非空的常规文件：{source}")
                data = source.read_bytes()
                if name == "nibelle/SKILL.md":
                    data = stamp_skill(data, commit)
                if any(prefix in data for prefix in private):
                    raise ValueError(f"文件包含本地路径：{name}")
                script = name in {"nibelle/bin/nibelle", "nibelle/scripts/fringe-drift.ps1"}
                if script:
                    data = data.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
                if target:
                    if b"nibelle.pyz" in data or b"analysis.zip" in data:
                        raise ValueError(f"程序仍依赖旧评估运行时：{source}")
                    digest = verify_binary(source, target, build_id=build_id, data=data)
                else:
                    digest = sha256(data).hexdigest()
                info = ZipInfo(name)
                info.create_system = 3
                executable = script or (target and target != HOST)
                mode = stat.S_IFREG | (0o755 if executable else 0o644)
                info.external_attr = mode << 16
                archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
                expected[name] = (mode, digest)

        # 逐项解压会同时核验 CRC。校验权限和内容后再替换，失败时保留旧包。
        with ZipFile(temp) as archive:
            if archive.namelist() != list(expected):
                raise ValueError("ZIP 文件清单不一致")
            for info in archive.infolist():
                entry = (info.external_attr >> 16, sha256(archive.read(info)).hexdigest())
                if info.create_system != 3 or entry != expected[info.filename]:
                    raise ValueError(f"ZIP 校验失败：{info.filename}")
        if native_build_id() != build_id or release_commit(temporary=temp.resolve()) != commit:
            raise ValueError("打包期间源码或提交发生变化，请重新打包")
        checksum = sha256(temp.read_bytes()).hexdigest()
        temp.replace(out)
        print_release_info(version)
        print(f"Commit: {commit}")
        print(f"{checksum}  {out}")
    finally:
        temp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--out-dir", type=Path, default=Path("."), help="自动按版本命名，默认输出到当前目录")
    output.add_argument("--out", type=Path, help="指定完整 ZIP 路径")
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument("--build", action="store_true", help="先编译、核验和同步五个平台的 CLI")
    selection.add_argument("--bin-dir", type=Path, default=SKILL / "bin",
                           help="只打包已有程序，默认 nibelle/bin")
    tool_options(parser)
    args = parser.parse_args()
    if (args.setup or args.sdk) and not args.build:
        parser.error("--setup 和 --sdk 需要 --build")
    try:
        version = sync_skill(check=True)
        out = release_path(version, args.out, args.out_dir)
        commit = release_commit()
        if args.build:
            build_all(args.kit, sdk=args.sdk, setup=args.setup, stage=True)
            if release_commit() != commit:
                raise ValueError("构建期间提交发生变化，请重新打包")
        package(out, args.bin_dir.resolve(), version, commit)
    except (OSError, ValueError, BadZipFile, struct.error, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
