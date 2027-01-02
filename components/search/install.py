#!/usr/bin/env python3
import argparse
import hashlib
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.request import Request, urlopen
try:
    import fcntl
except ImportError:
    fcntl = None

COMPONENT = Path(__file__).resolve().parent
sys.path.insert(0, str(COMPONENT))
from process_utils import process_alive, process_command
KIMI_HOME = Path(os.environ.get("KIMI_CODE_HOME", Path.home() / ".kimi-code"))
DATA_DIR = KIMI_HOME / "kcm/search/data"
RUNTIME_DIR = KIMI_HOME / "kcm/search/runtime"
STATE = DATA_DIR / "service.json"
SUPERVISOR_STATE = DATA_DIR / "supervisor.json"
LEGACY_DATA_DIR = COMPONENT.parents[1] / "working/search-index"
LOADER_SRC = "/kcm-search/loader.js"
CONFIG_TOML = KIMI_HOME / "config.toml"
HOOK_BEGIN = "# kcm-search:begin"
HOOK_END = "# kcm-search:end"


def component_version():
    try:
        data = json.loads((COMPONENT / "component.json").read_text(encoding="utf-8"))
        version = data.get("version")
        return version if isinstance(version, str) else ""
    except (OSError, ValueError):
        return ""


def atomic_write(path, content, mode=None):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.tmp-{os.getpid()}")
    temporary.write_text(content, encoding="utf-8")
    temporary.chmod(mode if mode is not None else (0o600 if path.name == "config.js" else 0o644))
    os.replace(temporary, path)


def stop_from_state(path, expected_script):
    if not path.exists():
        return
    try:
        state = json.loads(path.read_text(encoding="utf-8"))
        pid = int(state["pid"])
        command = process_command(pid)
        if str(expected_script) in command:
            os.kill(pid, signal.SIGTERM)
            for _ in range(20):
                if not process_command(pid):
                    break
                time.sleep(0.1)
            if str(expected_script) in process_command(pid):
                os.kill(pid, signal.SIGKILL)
    except (ValueError, KeyError, ProcessLookupError):
        pass
    path.unlink(missing_ok=True)


def stop_services():
    stop_from_state(SUPERVISOR_STATE, RUNTIME_DIR / "supervisor.py")
    stop_from_state(STATE, RUNTIME_DIR / "service.py")
    stop_from_state(LEGACY_DATA_DIR / "supervisor.json", COMPONENT / "supervisor.py")
    stop_from_state(LEGACY_DATA_DIR / "service.json", COMPONENT / "service.py")


def migrate_legacy_data():
    DATA_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    DATA_DIR.chmod(0o700)
    if LEGACY_DATA_DIR.exists():
        LEGACY_DATA_DIR.chmod(0o700)
        for file in LEGACY_DATA_DIR.iterdir():
            if file.is_file() and not file.is_symlink():
                file.chmod(0o600)
    legacy_db = LEGACY_DATA_DIR / "sessions.sqlite3"
    target_db = DATA_DIR / "sessions.sqlite3"
    if legacy_db.exists() and legacy_db != target_db and not target_db.exists():
        source = sqlite3.connect(f"file:{legacy_db}?mode=ro", uri=True)
        target = sqlite3.connect(target_db)
        try:
            source.backup(target)
        finally:
            target.close()
            source.close()
        target_db.chmod(0o600)
    legacy_token = LEGACY_DATA_DIR / "service.token"
    target_token = DATA_DIR / "service.token"
    if legacy_token.exists() and legacy_token != target_token and not target_token.exists():
        shutil.copyfile(legacy_token, target_token)
        target_token.chmod(0o600)


def copy_runtime():
    RUNTIME_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
    RUNTIME_DIR.chmod(0o700)
    for name in ("service.py", "supervisor.py", "search_sessions_probe.py", "process_utils.py", "ensure.py"):
        target = RUNTIME_DIR / name
        temporary = RUNTIME_DIR / f".{name}.tmp-{os.getpid()}"
        shutil.copyfile(COMPONENT / name, temporary)
        temporary.chmod(0o600)
        os.replace(temporary, target)


def client_pid():
    instances = KIMI_HOME / "server/instances"
    if not instances.exists():
        return None
    candidates = []
    for file in instances.glob("*.json"):
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
            pid = int(data.get("pid"))
            heartbeat = float(data.get("heartbeat_at", 0))
            if data.get("product") != "kimi-code-desktop" or time.time() - heartbeat > 300:
                continue
            if "Kimi Code" not in process_command(pid):
                continue
            candidates.append((heartbeat, pid))
        except (OSError, ValueError, TypeError):
            continue
    return max(candidates)[1] if candidates else None


def request_json(url, token, timeout=3):
    request = Request(url, headers={"X-Search-Token": token})
    with urlopen(request, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8"))


def read_control_state():
    try:
        state = json.loads(SUPERVISOR_STATE.read_text(encoding="utf-8"))
        if state.get("origin") and state.get("token"):
            return state
    except (OSError, ValueError):
        pass
    return None


def ensure_service():
    state = read_control_state()
    if state and str(RUNTIME_DIR / "supervisor.py") not in process_command(state.get("pid", 0)):
        state = None
    if not state:
        pid = client_pid()
        if not pid:
            raise RuntimeError("未找到运行中的 Kimi Code 客户端")
        subprocess.Popen([
            sys.executable, str(RUNTIME_DIR / "supervisor.py"),
            "--client-pid", str(pid), "--data-dir", str(DATA_DIR), "--sessions", str(KIMI_HOME / "sessions"),
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(50):
            state = read_control_state()
            if state:
                break
            time.sleep(0.1)
    if not state:
        raise RuntimeError("搜索守护进程启动超时")
    result = request_json(state["origin"] + "/wake", state["token"], timeout=15)
    if not result.get("ok"):
        raise RuntimeError(result.get("error") or "搜索服务启动失败")
    return {"origin": result["origin"], "token": result["token"], "controlOrigin": state["origin"]}


def strip_search_tags(html):
    return re.sub(r"\s*<script\b[^>]*\bsrc=([\"'])/kcm-search/(?:config\.js|loader\.js)(?:\?[^\"']*)?\1[^>]*></script>", "", html)


def hook_block():
    if sys.platform.startswith("win"):
        command = '"{}" "{}"'.format(sys.executable, str(RUNTIME_DIR / "ensure.py"))
    else:
        command = f"{shlex.quote(sys.executable)} {shlex.quote(str(RUNTIME_DIR / 'ensure.py'))}"
    return (
        f"\n{HOOK_BEGIN}\n"
        "[[hooks]]\n"
        "event = \"SessionStart\"\n"
        f"command = {json.dumps(command, ensure_ascii=False)}\n"
        "timeout = 30\n"
        f"{HOOK_END}\n"
    )


_HOOK_LOCK_TIMEOUT = 10.0


def _lock_pid(lock_dir):
    try:
        pid = int((lock_dir / "pid").read_text(encoding="utf-8").strip())
        return pid if pid > 0 else 0
    except (OSError, ValueError):
        return 0


@contextmanager
def _legacy_hooks_lock(lock_dir):
    started = time.monotonic()
    owned = False
    while not owned:
        try:
            os.mkdir(lock_dir)
            (lock_dir / "pid").write_text(str(os.getpid()), encoding="utf-8")
            owned = True
        except FileExistsError:
            pid = _lock_pid(lock_dir)
            try:
                age = time.time() - lock_dir.stat().st_mtime
            except OSError:
                age = 0
            held = process_alive(pid) if pid else age < 5.0
            if not held:
                stale = lock_dir.with_name(f"{lock_dir.name}.stale-{os.getpid()}-{secrets.token_hex(4)}")
                try:
                    os.rename(lock_dir, stale)
                    shutil.rmtree(stale, ignore_errors=True)
                except OSError:
                    pass
                continue
            if time.monotonic() - started >= _HOOK_LOCK_TIMEOUT:
                raise RuntimeError("config.toml hook 写入锁获取超时")
            time.sleep(0.05)
    try:
        yield
    finally:
        if _lock_pid(lock_dir) in (0, os.getpid()):
            shutil.rmtree(lock_dir, ignore_errors=True)


@contextmanager
def _config_hooks_lock():
    lock_dir = CONFIG_TOML.parent / "kcm" / "config-hooks.lock"
    lock_dir.parent.mkdir(parents=True, exist_ok=True)
    if fcntl is None:
        with _legacy_hooks_lock(lock_dir):
            yield
        return
    lock_file = Path(str(lock_dir) + ".flock")
    fd = os.open(str(lock_file), os.O_CREAT | os.O_RDWR, 0o600)
    try:
        started = time.monotonic()
        while True:
            got_flock = False
            while time.monotonic() - started < _HOOK_LOCK_TIMEOUT:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    got_flock = True
                    break
                except OSError:
                    time.sleep(0.05)
            if not got_flock:
                raise RuntimeError("config.toml hook 写入锁获取超时")
            try:
                pid = _lock_pid(lock_dir)
                try:
                    age = time.time() - lock_dir.stat().st_mtime
                except OSError:
                    age = 0
                legacy_held = process_alive(pid) if pid else (age < 5.0 and lock_dir.exists())
                if not legacy_held:
                    if lock_dir.exists():
                        shutil.rmtree(lock_dir, ignore_errors=True)
                    os.makedirs(lock_dir, exist_ok=True)
                    (lock_dir / "pid").write_text(str(os.getpid()), encoding="utf-8")
                    break
            except Exception:
                fcntl.flock(fd, fcntl.LOCK_UN)
                raise
            fcntl.flock(fd, fcntl.LOCK_UN)
            time.sleep(0.05)
        try:
            yield
        finally:
            if _lock_pid(lock_dir) in (0, os.getpid()):
                shutil.rmtree(lock_dir, ignore_errors=True)
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
    finally:
        os.close(fd)


def _write_config_atomic(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    mode = stat.S_IMODE(path.stat().st_mode) if path.exists() else 0o600
    temporary = path.with_name(f".{path.name}.tmp-{os.getpid()}")
    try:
        temporary.write_text(content, encoding="utf-8")
        temporary.chmod(mode)
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


def _hook_body():
    return hook_block().lstrip("\n")


def ensure_hook():
    try:
        with _config_hooks_lock():
            content = CONFIG_TOML.read_text(encoding="utf-8") if CONFIG_TOML.is_file() else ""
            if HOOK_BEGIN in content:
                return
            separator = "" if (not content or content.endswith("\n")) else "\n"
            _write_config_atomic(CONFIG_TOML, content + separator + _hook_body())
    except (OSError, RuntimeError):
        pass


def remove_hook():
    try:
        with _config_hooks_lock():
            if not CONFIG_TOML.is_file():
                return
            content = CONFIG_TOML.read_text(encoding="utf-8")
            if HOOK_BEGIN not in content:
                return
            stripped = re.sub(
                re.escape(HOOK_BEGIN) + r"\n.*?" + re.escape(HOOK_END) + r"\n?",
                "",
                content,
                flags=re.DOTALL,
            )
            if stripped != content:
                _write_config_atomic(CONFIG_TOML, stripped)
    except (OSError, RuntimeError):
        pass


def install(dist, quiet=False):
    index = dist / "index.html"
    if not index.exists():
        raise RuntimeError(f"未找到 {index}")
    html = index.read_text(encoding="utf-8")
    if "</head>" not in html:
        raise RuntimeError("index.html 缺少 </head>")

    stop_services()
    migrate_legacy_data()
    copy_runtime()
    state = ensure_service()

    backup = dist / "index.html.bak-kcs"
    if not backup.exists():
        shutil.copy2(index, backup)
    payload = dist / "kcm-search"
    payload.mkdir(parents=True, exist_ok=True)
    loader_target = payload / "loader.js"
    shutil.copy2(COMPONENT / "frontend/loader.js", loader_target)
    config = {
        "origin": state["origin"],
        "controlOrigin": state["controlOrigin"],
        "token": state["token"],
    }
    config_body = json.dumps(config)
    version = hashlib.sha256(loader_target.read_bytes() + config_body.encode("utf-8")).hexdigest()[:8]
    atomic_write(payload / "config.js", "window.__KCS_CONFIG = " + json.dumps({**config, "version": version}) + ";\n")
    component = component_version()
    if component:
        atomic_write(payload / "VERSION", component + "\n")
    tags = f'      <script src="/kcm-search/config.js?v={version}"></script>\n      <script src="{LOADER_SRC}?v={version}"></script>'
    atomic_write(index, strip_search_tags(html).replace("</head>", tags + "</head>", 1))
    ensure_hook()
    if not quiet:
        print(f"已安装全文搜索组件（{version}），备份：{backup}")
        print(f"运行目录：{RUNTIME_DIR}；数据目录：{DATA_DIR}（更新与卸载均保留数据）")


def uninstall(dist, quiet=False):
    index = dist / "index.html"
    backup = dist / "index.html.bak-kcs"
    if index.exists():
        current = index.read_text(encoding="utf-8")
        stripped = strip_search_tags(current)
        next_html = stripped
        if backup.exists():
            backup_html = backup.read_text(encoding="utf-8")
            if stripped.replace("\r\n", "\n") == strip_search_tags(backup_html).replace("\r\n", "\n"):
                next_html = backup_html
        if next_html != current:
            atomic_write(index, next_html)
    backup.unlink(missing_ok=True)
    shutil.rmtree(dist / "kcm-search", ignore_errors=True)
    stop_services()
    shutil.rmtree(RUNTIME_DIR, ignore_errors=True)
    remove_hook()
    if not quiet:
        print("已卸载全文搜索组件并停止本地服务；索引、令牌和筛选设置已保留")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", type=Path, default=Path("/Applications/Kimi Code.app"))
    parser.add_argument("--uninstall", action="store_true")
    args = parser.parse_args()
    dist = args.app / "Contents/Resources/desktop-dist"
    if args.uninstall:
        uninstall(dist)
    else:
        install(dist)


if __name__ == "__main__":
    main()
