"""同步或检查 Skill、Studio、Engine 各自的版本，不编译或发布。"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import tomllib


ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "renderer/gpu/Cargo.toml"
STUDIO = ROOT / "app/studio"
SKILL_MD = ROOT / "nibelle/SKILL.md"


def valid_version(version, source):
    number = r"(?:0|[1-9][0-9]*)"
    suffix = r"[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*"
    match = isinstance(version, str) and re.fullmatch(
        rf"{number}\.{number}\.{number}(?:-({suffix}))?(?:\+{suffix})?", version
    )
    if not match or any(re.fullmatch(r"0[0-9]+", part) for part in (match[1] or "").split(".")):
        raise ValueError(f"{source} 中的版本无效：{version}")
    return version


def engine_version():
    manifest = tomllib.loads(MANIFEST.read_text(encoding="utf-8"))
    return valid_version(manifest["package"].get("version"), "Cargo.toml")


def release_commit(*, temporary=None):
    """只有发布产物需要 Git。忽略本次在仓库内写入的临时产物。"""
    paths = ["."]
    if temporary and temporary.is_relative_to(ROOT):
        paths.append(":(exclude,literal)" + temporary.relative_to(ROOT).as_posix())
    dirty = subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=normal", "--", *paths],
                                    cwd=ROOT)
    if dirty:
        raise ValueError("工作区有未提交的改动，无法标注发布提交。请先用 git status 检查。")
    return subprocess.check_output(["git", "rev-parse", "--verify", "HEAD"], cwd=ROOT, text=True).strip()


def print_release_info(version):
    print(f"Git tag: skill-v{version}\nGitHub Release: Nibelle Skill v{version}")


def field(text, pattern, name):
    matches = list(re.finditer(pattern, text, re.MULTILINE))
    if len(matches) != 1:
        raise ValueError(f"{name} 应有且仅有一个匹配字段")
    return matches[0]


def replace_value(text, pattern, version, name):
    start, end = field(text, pattern, name).span(1)
    return text[:start] + version + text[end:]


def sync_file(path, original, updated, check):
    if original == updated:
        return
    if check:
        name = path.relative_to(ROOT).as_posix()
        raise ValueError(f"{name} 版本未同步，请运行 python -B renderer/release_version.py")
    path.write_bytes(updated.encode("utf-8"))


def sync_engine(*, check=False):
    version = engine_version()
    path = MANIFEST.with_name("Cargo.lock")
    text = path.read_bytes().decode("utf-8")
    pattern = r'^\[\[package\]\]\r?\nname = "nibelle-engine"\r?\nversion = "([^"]+)"'
    updated = replace_value(text, pattern, version, "Cargo.lock 中的 nibelle-engine")
    sync_file(path, text, updated, check)
    return version


def skill_metadata(text):
    # 只读文件头中 metadata 的直接子项，正文里的 YAML 示例不参与版本管理。
    header = re.match(r"\A---\r?\n.*?\r?\n---(?:\r?\n|\Z)", text, re.DOTALL)
    if not header:
        raise ValueError("SKILL.md 缺少 YAML 文件头")
    metadata = field(header[0], r"^metadata:\r?\n(?:  [^\r\n]+\r?\n)+", "SKILL.md metadata")
    if re.search(r"^  commit:", metadata[0], re.MULTILINE):
        raise ValueError("SKILL.md 的 commit 仅在打包时写入")
    return metadata


def sync_skill(*, check=False):
    engine = sync_engine(check=check)
    text = SKILL_MD.read_bytes().decode("utf-8")
    metadata = skill_metadata(text)
    version = field(metadata[0], r'^  version: "([^"]+)"\r?$', "metadata.version")[1]
    valid_version(version, "SKILL.md")
    updated = replace_value(metadata[0], r'^  engine_version: "([^"]+)"\r?$', engine, "metadata.engine_version")
    sync_file(SKILL_MD, text, text[:metadata.start()] + updated + text[metadata.end():], check)
    return version


def stamp_skill(data, commit):
    text = data.decode("utf-8")
    end = skill_metadata(text).end()
    newline = "\r\n" if text.startswith("---\r\n") else "\n"
    return (text[:end] + f'  commit: "{commit}"' + newline + text[end:]).encode("utf-8")


def web_engine_version():
    # 网页可能仍在使用上一次构建的引擎，不能用当前 Cargo 版本给旧 WASM 改号。
    wasm = STUDIO / "wasm"
    with (wasm / "nibelle.js").open(encoding="utf-8") as f:
        stamp = re.fullmatch(r"// Nibelle Engine v(\S+) wasm-sha256:([a-f0-9]{64})", f.readline().strip())
    if not stamp or stamp[2] != sha256((wasm / "nibelle_bg.wasm").read_bytes()).hexdigest():
        raise ValueError("Web 引擎版本标识缺失或与 WASM 不匹配，请运行 python -B renderer/build.py --web")
    return valid_version(stamp[1], "Web 引擎")


def sync_studio(*, check=False):
    package = json.loads((ROOT / "app/package.json").read_bytes())
    version = valid_version(package.get("version"), "app/package.json")
    engine = web_engine_version()
    path = STUDIO / "index.html"
    html = path.read_bytes().decode("utf-8")
    updated = replace_value(html, r'<span id="studioVersion">v([^<]+)</span>', version, "studioVersion")
    updated = replace_value(updated, r'<span id="engineVersion">v([^<]+)</span>', engine, "engineVersion")
    sync_file(path, html, updated, check)

    path = ROOT / "app/package-lock.json"
    raw = path.read_bytes().decode("utf-8")
    lock = json.loads(raw)
    roots = [lock, lock["packages"][""]]
    if any(item.get("version") != version for item in roots):
        for item in roots:
            item["version"] = version
        newline = "\r\n" if "\r\n" in raw else "\n"
        updated = (json.dumps(lock, ensure_ascii=False, indent=2) + "\n").replace("\n", newline)
        sync_file(path, raw, updated, check)
    return version, engine


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只检查版本是否一致，不修改文件")
    args = parser.parse_args()
    try:
        skill = sync_skill(check=args.check)
        studio, _ = sync_studio(check=args.check)
        print(f"Skill v{skill} / Studio v{studio} / Engine v{engine_version()}")
        print_release_info(skill)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
