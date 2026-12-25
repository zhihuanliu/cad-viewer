"""Load the plugin's read-only Python modules under an isolated interpreter."""
from hashlib import file_digest
import json
from pathlib import Path
import runpy
import sys


def prepare():
    runtime = Path(__file__).resolve().parent
    lock = json.loads((runtime / "lock.json").read_text("utf8"))
    archive = runtime / "modules.zip"
    with archive.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != lock["sha256"]:
            raise RuntimeError("CAD runtime integrity check failed")
    if sys.version_info[:2] != (3, 12):
        raise RuntimeError("CAD requires Python 3.12")
    if sys.platform == "linux" and sys.executable == "/usr/local/bin/python3":
        from importlib.metadata import version
        for name, expected in lock["host"].items():
            if version(name) != expected:
                raise RuntimeError(f"Flash Host requires {name}=={expected}")
    sys.path.insert(0, str(archive))
    return runtime.parent, lock


if __name__ == "__main__":
    root, lock = prepare()
    skill = sys.argv.pop(1)
    entry = lock["entries"][skill]
    scripts = root / "skills" / skill / "scripts"
    sys.path.insert(1, str(scripts))
    runpy.run_path(str(scripts / (entry + ".py")), run_name="__main__")
