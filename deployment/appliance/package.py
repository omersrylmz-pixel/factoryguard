"""Build and verify a deterministic offline FactoryGuard sensor archive."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import runpy
import tarfile

MANIFEST = "SHA256SUMS"
RELEASE = "release.json"
VERSION_PATTERN = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
APPLIANCE = "deployment/appliance/"
LAUNCHER = APPLIANCE + "install-sensor-appliance.sh"
REQUIRED = {
    RELEASE, "sensor/__init__.py", "sensor/cli.py", "sensor/config.py", "sensor/doctor.py",
    "sensor/requirements-runtime.txt", LAUNCHER, APPLIANCE + "install.py", APPLIANCE + "package.py",
    APPLIANCE + "sensor.example.json", "deployment/systemd/factoryguard-sensor.service",
    "docs/SENSOR_QUICKSTART.md", "docs/SENSOR_TROUBLESHOOTING.md", "docs/TASK_07E3A_SENSOR_INSTALLATION.md",
    "docs/TASK_07E3B_SENSOR_ENROLLMENT.md",
}
RUNTIME = re.compile(r"sensor/(?:(?:exporter|normalizer|parsers)/)?(?:__init__|[a-z][a-z0-9_]*)\.py")
SHA_LINE = re.compile(r"([a-f0-9]{64})  ([a-zA-Z0-9_./-]+)")


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _allowed(name):
    return name in REQUIRED or RUNTIME.fullmatch(name) is not None


def read_release(directory: Path, *, exact=True) -> tuple[dict, list[str]]:
    manifest = directory / MANIFEST
    if manifest.is_symlink() or not manifest.is_file():
        raise ValueError("missing_manifest")
    names = []
    for line in manifest.read_text(encoding="ascii").splitlines():
        match = SHA_LINE.fullmatch(line)
        if not match:
            raise ValueError("invalid_manifest")
        expected, name = match.groups()
        relative = PurePosixPath(name)
        if not _allowed(name) or relative.as_posix() != name or name in names:
            raise ValueError("invalid_manifest_path")
        path = directory / name
        if (any((directory / parent).is_symlink() for parent in (*relative.parents, relative))
                or not path.is_file() or digest(path.read_bytes()) != expected):
            raise ValueError("manifest_checksum_mismatch")
        names.append(name)
    if not REQUIRED.issubset(names) or exact and set(names) | {MANIFEST} != {
        file.relative_to(directory).as_posix() for file in directory.rglob("*") if file.is_file() or file.is_symlink()
    }:
        raise ValueError("package_contents_mismatch")
    metadata = json.loads((directory / RELEASE).read_text(encoding="utf-8"))
    if (not isinstance(metadata, dict) or metadata.get("schema_version") != 1
            or not re.fullmatch(VERSION_PATTERN, str(metadata.get("version", "")))
            or type(metadata.get("config_schema")) is not int or metadata["config_schema"] < 1
            or type(metadata.get("checkpoint_format")) is not int or metadata["checkpoint_format"] < 1):
        raise ValueError("invalid_release_metadata")
    return metadata, names


def build(root: Path, output: Path) -> Path:
    constants = runpy.run_path(str(root / "sensor/__init__.py"))
    version = constants["SENSOR_VERSION"]
    if not re.fullmatch(VERSION_PATTERN, version):
        raise ValueError("invalid_release_version")
    inputs = set(REQUIRED - {RELEASE})
    for path in (root / "sensor").rglob("*.py"):
        name = path.relative_to(root).as_posix()
        if RUNTIME.fullmatch(name):
            inputs.add(name)
    payload = {}
    for name in inputs:
        relative = PurePosixPath(name)
        if any((root / parent).is_symlink() for parent in (*relative.parents, relative)):
            raise ValueError("package_source_symlink")
        payload[name] = (root / name).read_bytes().replace(b"\r\n", b"\n")
    payload[RELEASE] = (json.dumps({"schema_version": 1, "config_schema": 1, "version": version,
                                   "checkpoint_format": constants["CHECKPOINT_FORMAT"]}, sort_keys=True) + "\n").encode()
    payload[MANIFEST] = "".join(f"{digest(data)}  {name}\n" for name, data in sorted(payload.items())).encode("ascii")
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"factoryguard-sensor-{version}.tar.gz"
    with archive.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=0) as zipped, tarfile.open(fileobj=zipped, mode="w") as tar:
        for name, data in sorted(payload.items()):
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            entry.mode = 0o755 if name == LAUNCHER else 0o644
            tar.addfile(entry, io.BytesIO(data))
    archive.with_name(archive.name + ".sha256").write_bytes(f"{digest(archive.read_bytes())}  {archive.name}\n".encode("ascii"))
    return archive


def main():
    parser = argparse.ArgumentParser()
    command = parser.add_subparsers(dest="action", required=True)
    builder = command.add_parser("build")
    builder.add_argument("--out", type=Path, required=True)
    verifier = command.add_parser("verify")
    verifier.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.action == "build":
            print(build(Path(__file__).resolve().parents[2], args.out))
        else:
            metadata, _ = read_release(args.directory)
            print(f"FactoryGuard sensor {metadata['version']} · manifest verified")
    except (OSError, ValueError, KeyError, TypeError):
        parser.exit(2, "Sensor package build or manifest verification failed.\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
