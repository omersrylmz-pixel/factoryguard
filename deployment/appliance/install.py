"""Install the managed Linux service from a verified, extracted package."""
from __future__ import annotations

from contextlib import closing
import platform
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time

from deployment.appliance.package import APPLIANCE, MANIFEST, VERSION_PATTERN, read_release

UNIT = "factoryguard-sensor.service"
ACCOUNT = "factoryguard"
UNIT_SOURCE = "deployment/systemd/" + UNIT
CONFIG = "/etc/factoryguard/sensor.json"
TOKEN = "/etc/factoryguard/sensor.token"
STATE = "/var/lib/factoryguard-sensor"
ACTIONS = {"install", "update", "rollback", "uninstall", "verify", "start", "stop", "status", "version"}
SERVICE_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/opt/zeek/bin"


class InstallError(RuntimeError):
    pass


class LinuxHost:
    @staticmethod
    def command(*args, check=True):
        return subprocess.run(args, check=check)

    @staticmethod
    def check_started():
        time.sleep(1)
        LinuxHost.command("systemctl", "is-active", "--quiet", UNIT)

    @staticmethod
    def account():
        import grp
        import pwd
        try:
            account = pwd.getpwnam(ACCOUNT)
        except KeyError:
            LinuxHost.command("useradd", "--system", "--user-group", "--no-create-home",
                              "--shell", "/usr/sbin/nologin", ACCOUNT)
            account = pwd.getpwnam(ACCOUNT)
        if account.pw_uid == 0 or account.pw_gid == 0 or not account.pw_shell.endswith(("/nologin", "/false")):
            raise InstallError("existing_account_not_dedicated")
        group = grp.getgrnam(ACCOUNT)
        if group.gr_gid != account.pw_gid:
            raise InstallError("existing_account_group_mismatch")
        return account.pw_uid, account.pw_gid

    @staticmethod
    def chown(path, uid, gid):
        os.chown(path, uid, gid)

    @staticmethod
    def protected(path, owner, writable_mask=0o022):
        info = path.lstat()
        if path.is_symlink() or info.st_uid != owner or info.st_mode & writable_mask:
            raise InstallError("unsafe_existing_ownership_or_permissions")


class Installer:
    def __init__(self, root: Path, package: Path, host):
        self.root = root
        self.package = package
        self.host = host
        self.base = self.at("/opt/factoryguard/sensor")
        self.unit = self.at("/etc/systemd/system/" + UNIT)
        self.state = self.at(STATE)
        self.config = self.at(CONFIG)
        self.token = self.at(TOKEN)

    def at(self, path):
        return self.root / path.lstrip("/")

    def installed_pointer(self, name):
        link = self.base / name
        if not link.exists() and not link.is_symlink():
            return None
        if not link.is_symlink():
            raise InstallError("invalid_release_pointer")
        relative = os.readlink(link).replace("\\", "/")
        if not re.fullmatch("releases/" + VERSION_PATTERN, relative) or not (self.base / relative).is_dir():
            raise InstallError("invalid_release_pointer")
        return relative

    def switch(self, name, target):
        with tempfile.TemporaryDirectory(prefix=".pointer-", dir=self.base) as scratch:
            candidate = Path(scratch) / "link"
            candidate.symlink_to(target, target_is_directory=True)
            os.replace(candidate, self.base / name)

    def systemctl(self, action, *, check=True):
        return self.host.command("systemctl", action, UNIT, check=check)

    def create(self, path, data, mode, uid, gid):
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise InstallError("unsafe_configuration_path")
        try:
            fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode)
        except FileExistsError:
            return
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        self.host.chown(path, uid, gid)
        path.chmod(mode)

    def check_compatibility(self, metadata):
        # Read the configured state when it is available. Never open it for writing.
        import json
        target = self.state / "checkpoints.sqlite3"
        if self.config.is_file():
            self.host.protected(self.config, 0, 0o027)
            raw = json.loads(self.config.read_text(encoding="utf-8"))
            if not isinstance(raw, dict) or raw.get("schema_version") != metadata["config_schema"]:
                raise InstallError("configuration_schema_incompatible_with_release")
            path = raw.get("checkpoint")
            if path is not None and (not isinstance(path, str) or not PurePosixPath(path).is_absolute()
                                     or ".." in PurePosixPath(path).parts):
                raise InstallError("invalid_checkpoint_path")
            if path:
                target = self.at(path)
        if target.is_symlink():
            raise InstallError("unsafe_checkpoint_path")
        if target.exists():
            with closing(sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True, timeout=3)) as db:
                if db.execute("PRAGMA user_version").fetchone()[0] > metadata["checkpoint_format"]:
                    raise InstallError("checkpoint_incompatible_with_release")

    def init_paths(self):
        uid, gid = self.host.account()
        for directory, mode, owner, group in (
            (self.base.parent, 0o755, 0, 0),
            (self.base, 0o755, 0, 0), (self.base / "releases", 0o755, 0, 0),
            (self.config.parent, 0o750, 0, gid), (self.state, 0o700, uid, gid),
            (self.at("/var/spool/factoryguard/pcap"), 0o750, 0, gid),
        ):
            if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
                raise InstallError("unsafe_install_directory")
            if not directory.exists():
                directory.mkdir(parents=True, mode=mode)
                self.host.chown(directory, owner, group)
                directory.chmod(mode)
            elif directory != self.at("/var/spool/factoryguard/pcap"):
                self.host.protected(directory, owner, 0o077 if directory == self.state else 0o022)
        self.create(self.config, (self.package / (APPLIANCE + "sensor.example.json")).read_bytes(), 0o640, 0, gid)
        self.create(self.token, b"", 0o600, 0, 0)
        self.host.protected(self.config, 0, 0o027)
        self.host.protected(self.token, 0, 0o077)

    def stage(self, release: Path, files):
        if release.is_symlink():
            raise InstallError("unsafe_release_directory")
        if release.exists():
            read_release(release, exact=False)
            if (release / MANIFEST).read_bytes() != (self.package / MANIFEST).read_bytes():
                raise InstallError("version_already_has_different_content")
            if not (release / ".venv/bin/python").is_file():
                raise InstallError("installed_release_missing_runtime")
            return
        with tempfile.TemporaryDirectory(prefix=".release-", dir=release.parent) as work:
            staged = Path(work) / release.name
            staged.mkdir()
            for name in (*files, MANIFEST):
                target = staged / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(self.package / name, target)
                target.chmod(0o755 if name.endswith("install-sensor-appliance.sh") else 0o644)
            read_release(staged)
            self.host.command(sys.executable, "-B", "-m", "venv", "--without-pip", str(staged / ".venv"))
            staged.rename(release)

    def verify_runtime(self, release):
        self.host.command(str(release / ".venv/bin/python"), "-B", "-c",
                          "import sqlite3,ssl; sqlite3.connect(':memory:').execute(\"SELECT json_valid('{}')\")")
        read_release(release, exact=False)

    def activate(self, target, old, *, update_unit):
        release = self.base / target
        metadata, _ = read_release(release, exact=False)
        self.check_compatibility(metadata)
        self.verify_runtime(release)
        if target == old and self.unit.is_file() and not self.unit.is_symlink():
            return
        if self.unit.is_symlink():
            raise InstallError("unsafe_unit_path")
        active = self.systemctl("is-active", check=False).returncode == 0
        old_unit = self.unit.read_bytes() if self.unit.exists() else None
        if active:
            self.systemctl("stop")
        try:
            self.check_compatibility(metadata)
            if update_unit:
                self.write_unit((release / UNIT_SOURCE).read_bytes())
            self.switch("current", target)
            self.host.command("systemctl", "daemon-reload")
            if active:
                self.systemctl("start")
                self.host.check_started()
            if old:
                self.switch("previous", old)
        except (OSError, ValueError, sqlite3.Error, subprocess.SubprocessError, InstallError):
            if old:
                self.switch("current", old)
            else:
                (self.base / "current").unlink(missing_ok=True)
            if old_unit is None:
                self.unit.unlink(missing_ok=True)
            else:
                self.write_unit(old_unit)
            self.host.command("systemctl", "daemon-reload", check=False)
            if active:
                self.systemctl("start", check=False)
            raise

    def write_unit(self, data):
        self.unit.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix=".unit-", dir=self.unit.parent) as work:
            staged = Path(work) / UNIT
            staged.write_bytes(data)
            staged.chmod(0o644)
            os.replace(staged, self.unit)

    def install(self, action):
        metadata, files = read_release(self.package)
        old = self.installed_pointer("current")
        if action == "update" and old is None:
            raise InstallError("managed_install_required")
        if (self.config.parent / "sensor.env").exists() and not (self.config.is_file() and self.token.is_file()):
            raise InstallError("legacy_environment_requires_manual_migration")
        target = "releases/" + metadata["version"]
        if old and tuple(map(int, target.split("/")[-1].split("."))) < tuple(map(int, old.split("/")[-1].split("."))):
            raise InstallError("use_rollback_for_older_release")
        self.check_compatibility(metadata)
        self.init_paths()
        self.stage(self.base / target, files)
        self.activate(target, old, update_unit=True)

    def rollback(self):
        current = self.installed_pointer("current")
        previous = self.installed_pointer("previous")
        if not current or not previous or previous == current:
            raise InstallError("previous_release_unavailable")
        self.activate(previous, current, update_unit=True)

    def uninstall(self):
        if not self.installed_pointer("current"):
            return
        self.systemctl("stop")
        # Disabling a never-enabled or manually masked unit is safe to retry.
        self.systemctl("disable", check=False)
        self.unit.unlink(missing_ok=True)
        self.host.command("systemctl", "daemon-reload")
        (self.base / "current").unlink(missing_ok=True)
        (self.base / "previous").unlink(missing_ok=True)
        for release in (self.base / "releases").iterdir():
            if re.fullmatch(VERSION_PATTERN, release.name) and release.is_dir() and not release.is_symlink():
                read_release(release, exact=False)
                shutil.rmtree(release)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv == ["--help"] or argv == ["-h"]:
        print("Actions: install | update | rollback | uninstall | verify | start | stop | status | version")
        print("Options: --dry-run | verify --json | verify --check-backend")
        return 0
    if not argv or argv[0] not in ACTIONS or any(arg not in {"--dry-run", "--check-backend", "--json"} for arg in argv[1:]):
        print("Unsupported installer arguments. See --help.", file=sys.stderr)
        return 2
    action, *options = argv
    if any(option in options for option in ("--json", "--check-backend")) and action != "verify":
        print("Output and network options are only available for verify.", file=sys.stderr)
        return 2
    package = Path(__file__).resolve().parents[2]
    installer = Installer(Path("/"), package, LinuxHost())
    try:
        if "--dry-run" in options:
            if action in ("install", "update"):
                metadata, _ = read_release(package)
                print(f"Verified release {metadata['version']}.")
            print(f"Dry run: {action} the managed sensor. Configuration and state are retained.")
            return 0
        if action == "version":
            active = installer.installed_pointer("current")
            print(read_release(installer.base / active, exact=False)[0]["version"] if active else read_release(package)[0]["version"])
            return 0
        if sys.version_info[:2] < (3, 10) or sys.platform != "linux" or os.geteuid() != 0:
            raise InstallError("root_linux_python_3_10_required")
        os_release = platform.freedesktop_os_release()
        if os_release.get("ID") != "ubuntu" or os_release.get("VERSION_ID") not in ("22.04", "24.04"):
            raise InstallError("unsupported_operating_system")
        if not Path("/run/systemd/system").is_dir():
            raise InstallError("systemd_manager_unavailable")
        if action in ("install", "update"):
            installer.install(action)
            print("Release installed and runtime verified. Set credentials, then run verify before starting the service.")
        elif action in ("rollback", "uninstall"):
            getattr(installer, action)()
        elif action == "verify":
            result = installer.host.command(
                "systemd-run", "--wait", "--pipe", "--quiet", "--collect", "--uid=factoryguard", "--gid=factoryguard",
                f"--setenv=PATH={SERVICE_PATH}", "--property=UMask=0077",
                "--property=NoNewPrivileges=true", "--property=ProtectSystem=strict", "--property=ProtectHome=true",
                "--property=StateDirectory=factoryguard-sensor", "--property=StateDirectoryMode=0700",
                f"--property=LoadCredential=sensor-token:{TOKEN}", "--working-directory=/opt/factoryguard/sensor/current",
                "/opt/factoryguard/sensor/current/.venv/bin/python", "-B", "-m", "sensor.cli", "doctor",
                *[option for option in options if option != "--dry-run"], check=False,
            )
            return result.returncode
        else:
            return installer.systemctl(action, check=False).returncode
    except InstallError as exc:
        print(f"Sensor setup stopped ({exc}).", file=sys.stderr)
        return 2
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, subprocess.SubprocessError):
        print("Sensor setup failed. Check package integrity, runtime, state and systemd.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
