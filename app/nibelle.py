"""Compatibility entry point for scripts that used python app/nibelle.py."""
import os
from pathlib import Path
import subprocess
import sys


if __name__ == "__main__":
    launchers = Path(__file__).resolve().parent / "cli/bin"
    program = launchers / ("windows-x64/nibelle.exe" if os.name == "nt" else "nibelle")
    try:
        sys.exit(subprocess.run([program, *sys.argv[1:]]).returncode)
    except FileNotFoundError:
        sys.exit(f"未找到 {program}，请先构建 Nibelle CLI。")
