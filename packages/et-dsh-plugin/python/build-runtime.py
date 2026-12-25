"""Assemble only audited Python sources. No pip, wheels or native code at runtime."""
from base64 import urlsafe_b64encode
from hashlib import sha256
from importlib.metadata import distribution
import json
from pathlib import Path
from shutil import copyfile
import sys
from zipfile import ZipFile, ZipInfo

if sys.version_info[:2] != (3, 12):
    raise RuntimeError("Build with Python 3.12")
root = Path(__file__).resolve().parents[1]
target = root / "dist/package/runtime"
target.mkdir(parents=True, exist_ok=True)
manifest = json.loads((root / "package.json").read_text("utf8"))
lock = json.loads((root / "python/runtime.json").read_text("utf8"))
native = {p["name"]: p["version"] for p in manifest["wanwu"]["runtimeRequirements"]
          if p["kind"] == "python"}
portable = lock["portable"]
if native.keys() & portable.keys():
    raise ValueError("Duplicate Python dependency")
pins = {f"{k}=={v}" for k, v in (native | portable).items()}
used = set()
for skill in (root / "skills").iterdir():
    if not skill.is_dir():
        continue
    requirements = skill / "requirements.txt"
    scripts = skill / "scripts"
    if not scripts.exists() and not requirements.exists():
        continue
    name = skill.name
    entry = lock["entries"].get(name)
    if not entry or not entry.isidentifier() or not (scripts / (entry + ".py")).is_file():
        raise ValueError(f"{name}: register a fixed Python entry in python/runtime.json")
    if any(p.is_symlink() or p.suffix != ".py" or not p.is_file()
           for p in scripts.iterdir() if p.name != "__pycache__"):
        raise ValueError(f"{name}: unsupported script resources")
    dependencies = {s.strip() for s in requirements.read_text("utf8").splitlines() if s.strip()}
    if not dependencies <= pins:
        raise ValueError(f"{name}: missing or mismatched runtime pins {dependencies - pins}")
    used.update(dependencies)
if used != pins or set(lock["entries"]) != {p.parent.name for p in (root / "skills").glob("*/requirements.txt")}:
    raise ValueError("Skill inventory or requirements differ from runtime lock")

archive = target / "modules.zip"
with ZipFile(archive, "w") as bundle:
    for name, version in portable.items():
        dist = distribution(name)
        if dist.version != version:
            raise ValueError(f"Expected {name}=={version}")
        licensed = False
        for path in sorted(dist.files or [], key=str):
            license_file = "/licenses/LICENSE" in str(path)
            if not license_file and path.suffix != ".py":
                continue
            if path.is_absolute() or ".." in path.parts:
                raise ValueError(str(path))
            data = path.read_binary()
            digest = urlsafe_b64encode(sha256(data).digest()).rstrip(b"=").decode()
            if not path.hash or path.hash.mode != "sha256" or path.hash.value != digest:
                raise ValueError(f"Distribution RECORD mismatch for {path}")
            licensed |= license_file
            bundle.writestr(ZipInfo(str(path)), data)
        if not licensed:
            raise ValueError(f"Missing license for {name}")
lock.update(sha256=sha256(archive.read_bytes()).hexdigest(), host=native)
(target / "lock.json").write_text(json.dumps(lock, indent=2) + "\n", "utf8")
copyfile(root / "python/launch.py", target / "launch.py")
