"""从 Cargo.toml 同步 Nibelle 发布版本，不编译或发布。"""
import argparse
import json
from pathlib import Path
import re
import tomllib


ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "renderer/gpu/Cargo.toml"


def project_version():
    version = tomllib.loads(MANIFEST.read_text(encoding="utf-8"))["package"]["version"]
    number = r"(?:0|[1-9][0-9]*)"
    suffix = r"[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*"
    match = re.fullmatch(rf"{number}\.{number}\.{number}(?:-({suffix}))?(?:\+{suffix})?", version)
    if not match or any(re.fullmatch(r"0[0-9]+", part) for part in (match[1] or "").split(".")):
        raise ValueError(f"Cargo.toml 中的发布版本无效：{version}")
    return version


def print_release_info(version):
    print(f"Git tag: v{version}\nGitHub Release: Nibelle v{version}")


def replace_value(text, pattern, version, filename):
    # 只改指定字段，保留其余内容及原换行。结构变化时避免写错其他同名字段。
    matches = list(re.finditer(pattern, text, re.MULTILINE))
    if len(matches) != 1:
        raise ValueError(f"{filename} 中应有且仅有一个 Nibelle 版本字段")
    start, end = matches[0].span(1)
    return text[:start] + version + text[end:]


def sync_versions(*, check=False):
    version = project_version()
    updates = {}
    fields = {
        "renderer/gpu/Cargo.lock": r'^\[\[package\]\]\r?\nname = "nibelle-engine"\r?\nversion = "([^"]+)"',
        "app/studio/index.html": r'<p id="studioVersion">v([^<]+)</p>',
        "nibelle/SKILL.md": r'^metadata:\r?\n(?:  [^\r\n]+\r?\n)*?  version: "([^"]+)"',
    }
    for name, pattern in fields.items():
        path = ROOT / name
        text = path.read_bytes().decode("utf-8")
        if name == "nibelle/SKILL.md":
            header = re.match(r"\A---\r?\n.*?\r?\n---(?:\r?\n|\Z)", text, re.DOTALL)
            if not header:
                raise ValueError("SKILL.md 缺少 YAML 文件头")
            new = replace_value(header[0], pattern, version, name) + text[header.end():]
        else:
            new = replace_value(text, pattern, version, name)
        if new != text:
            updates[path] = new

    for name in ("app/package.json", "app/package-lock.json"):
        path = ROOT / name
        raw = path.read_bytes()
        package = json.loads(raw)
        roots = [package]
        if name.endswith("-lock.json"):
            roots.append(package["packages"][""])
        if any(item.get("version") != version for item in roots):
            for item in roots:
                item["version"] = version
            newline = "\r\n" if b"\r\n" in raw else "\n"
            updates[path] = (json.dumps(package, ensure_ascii=False, indent=2) + "\n").replace("\n", newline)

    if check and updates:
        names = ", ".join(path.relative_to(ROOT).as_posix() for path in updates)
        raise ValueError(f"以下文件与 v{version} 不一致：{names}。请运行 python -B renderer/release_version.py")
    for path, text in updates.items():
        path.write_bytes(text.encode("utf-8"))
    return version


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="只检查版本是否一致，不修改文件")
    args = parser.parse_args()
    try:
        version = sync_versions(check=args.check)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print_release_info(version)


if __name__ == "__main__":
    main()
