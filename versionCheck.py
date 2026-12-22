#!/usr/bin/env python3
"""The fork has its own release version; upstream docs are not version sources."""
import json
import re
from pathlib import Path

package = json.loads(Path("main/package.json").read_text())
lock = json.loads(Path("main/package-lock.json").read_text())
version = package["version"]
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
    raise SystemExit("Expected a stable semantic version")
if version != lock["version"] or version != lock["packages"][""]["version"]:
    raise SystemExit("Version mismatch between package.json and package-lock.json")
print(f"Modernized version {version}: consistent")
