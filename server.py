#!/usr/bin/env python3
"""Local media player server.

Serves the static player UI plus a small media-library API for sharing selected
computer folders with phones on the same network.
"""

from __future__ import annotations

import json
import mimetypes
import os
import re
import socket
import subprocess
import sys
import time
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
from pathlib import Path, PurePosixPath
from urllib.parse import parse_qs, unquote, urlparse


ROOT_DIR = Path(__file__).resolve().parent
CONFIG_PATH = ROOT_DIR / "server-libraries.json"
MAX_JSON_BYTES = 1024 * 1024
MAX_LYRICS_BYTES = 1024 * 1024
RESOLVE_SAMPLE_LIMIT = 24
RESOLVE_CANDIDATE_LIMIT = 200
LAN_CACHE_TTL_SECONDS = 30

AUDIO_EXTENSIONS = {
    "aac",
    "aiff",
    "alac",
    "flac",
    "m4a",
    "mp3",
    "oga",
    "ogg",
    "opus",
    "wav",
    "webm",
}
VIDEO_EXTENSIONS = {
    "avi",
    "m4v",
    "mkv",
    "mov",
    "mp4",
    "mpeg",
    "mpg",
    "ogv",
    "webm",
}
LYRIC_EXTENSIONS = ("lrc", "txt")
SKIPPED_DIRECTORIES = {
    ".git",
    ".hg",
    ".svn",
    ".DS_Store",
    "node_modules",
}
SEARCH_SKIPPED_DIRECTORIES = SKIPPED_DIRECTORIES | {
    "Applications",
    "Library",
    "Pictures",
    "Public",
    "System",
    "Virtual Machines.localized",
    "venv",
    ".venv",
}

lan_address_cache: dict[str, object] = {"expires": 0.0, "addresses": []}


class AmbiguousDirectoryError(Exception):
    """Raised when automatic directory matching finds multiple plausible roots."""


def now_ms() -> int:
    return int(time.time() * 1000)


def load_config() -> dict:
    if not CONFIG_PATH.exists():
        return {"directories": []}

    try:
        with CONFIG_PATH.open("r", encoding="utf-8") as file:
            data = json.load(file)
    except (OSError, json.JSONDecodeError):
        return {"directories": []}

    if not isinstance(data, dict):
        return {"directories": []}
    if not isinstance(data.get("directories"), list):
        data["directories"] = []
    return data


def save_config(data: dict) -> None:
    tmp_path = CONFIG_PATH.with_suffix(".tmp")
    with tmp_path.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
        file.write("\n")
    tmp_path.replace(CONFIG_PATH)


def is_relative_to(path: Path, parent: Path) -> bool:
    try:
        path.relative_to(parent)
        return True
    except ValueError:
        return False


def is_local_address(host: str) -> bool:
    try:
        address = ip_address(host)
    except ValueError:
        return False
    if address.is_loopback:
        return True
    mapped = getattr(address, "ipv4_mapped", None)
    if mapped and mapped.is_loopback:
        return True
    return False


def is_private_ipv4(value: str) -> bool:
    try:
        address = ip_address(value)
    except ValueError:
        return False
    return (
        address.version == 4
        and address.is_private
        and not address.is_loopback
        and not address.is_link_local
    )


def sorted_lan_addresses(addresses: set[str]) -> list[str]:
    return sorted(
        addresses,
        key=lambda value: (
            0 if value.startswith("192.168.") else 1,
            0 if value.startswith("10.") else 1,
            tuple(int(part) for part in value.split(".")),
        ),
    )


def collect_lan_addresses() -> list[str]:
    now = time.monotonic()
    cached_addresses = lan_address_cache.get("addresses")
    if now < float(lan_address_cache.get("expires") or 0) and isinstance(cached_addresses, list):
        return list(cached_addresses)

    addresses: set[str] = set()

    def add(value: str) -> None:
        value = value.strip()
        if is_private_ipv4(value):
            addresses.add(value)

    for target in (("192.168.255.255", 9), ("8.8.8.8", 80)):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
                probe.connect(target)
                add(probe.getsockname()[0])
        except OSError:
            pass

    try:
        for value in socket.gethostbyname_ex(socket.gethostname())[2]:
            add(value)
    except OSError:
        pass

    if sys.platform == "darwin":
        for interface in ("en0", "en1", "en2", "bridge100"):
            try:
                completed = subprocess.run(
                    ["ipconfig", "getifaddr", interface],
                    capture_output=True,
                    text=True,
                    timeout=1,
                )
            except (OSError, subprocess.TimeoutExpired):
                continue
            if completed.returncode == 0:
                add(completed.stdout)

    result = sorted_lan_addresses(addresses)
    lan_address_cache["expires"] = now + LAN_CACHE_TTL_SECONDS
    lan_address_cache["addresses"] = result
    return result


def server_access_payload(port: int) -> dict:
    addresses = collect_lan_addresses()
    lan_address = addresses[0] if addresses else ""
    return {
        "lanAddress": lan_address,
        "lanAddresses": addresses,
        "lanUrl": f"http://{lan_address}:{port}" if lan_address else "",
        "serverPort": port,
    }


def normalize_record(record: dict) -> dict:
    record.setdefault("id", uuid.uuid4().hex)
    record.setdefault("name", Path(str(record.get("path") or "")).name or "媒体目录")
    record.setdefault("shared", True)
    record.setdefault("mediaCount", 0)
    record.setdefault("lastOpened", now_ms())
    return record


def public_record(record: dict, can_manage: bool) -> dict:
    item = {
        "id": record["id"],
        "name": record.get("name") or "媒体目录",
        "mediaCount": int(record.get("mediaCount") or 0),
        "lastOpened": int(record.get("lastOpened") or 0),
        "shared": bool(record.get("shared", True)),
        "canManage": can_manage,
        "canWriteLyrics": True,
    }
    if can_manage:
        item["path"] = record.get("path", "")
    return item


def clean_filename(name: str) -> str:
    return re.sub(r"\s+", " ", name).strip() or "媒体目录"


def upsert_directory_record(records: list[dict], raw_path: str, name: str = "", shared: bool = True) -> dict:
    path = Path(raw_path).expanduser().resolve()
    if not path.is_dir():
        raise ValueError("目录不存在或不可读取")

    resolved = path.as_posix()
    existing = None
    for record in records:
        record_path = record.get("path")
        if not record_path:
            continue
        try:
            if Path(record_path).expanduser().resolve().as_posix() == resolved:
                existing = record
                break
        except OSError:
            continue

    media_count = len(scan_media(path))
    record = existing or {"id": uuid.uuid4().hex}
    record.update(
        {
            "name": clean_filename(name or path.name or resolved),
            "path": resolved,
            "shared": bool(shared),
            "mediaCount": media_count,
            "lastOpened": now_ms(),
        }
    )
    if existing is None:
        records.append(record)
    return record


def applescript_text(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def choose_directory_with_system_picker(name: str = "") -> str:
    if sys.platform != "darwin":
        raise NotImplementedError("当前系统不支持自动弹出目录选择器")

    prompt = "选择要加入播放器的电脑目录"
    if name:
        prompt = f"选择“{name}”对应的电脑目录"
    script = f"POSIX path of (choose folder with prompt {applescript_text(prompt)})"

    try:
        completed = subprocess.run(
            ["osascript", "-e", script],
            capture_output=True,
            text=True,
            timeout=120,
        )
    except subprocess.TimeoutExpired as error:
        raise TimeoutError("目录选择超时") from error

    if completed.returncode != 0:
        message = (completed.stderr or completed.stdout or "").strip()
        if "User canceled" in message or completed.returncode == 1:
            raise ValueError("已取消选择目录")
        raise RuntimeError(message or "目录选择失败")

    path = completed.stdout.strip()
    if not path:
        raise ValueError("未选择目录")
    return path


def get_record(config: dict, record_id: str) -> dict | None:
    for record in config.get("directories", []):
        normalize_record(record)
        if record.get("id") == record_id:
            return record
    return None


def safe_directory_path(record: dict) -> Path | None:
    raw_path = record.get("path")
    if not raw_path:
        return None
    try:
        path = Path(raw_path).expanduser().resolve()
    except OSError:
        return None
    if not path.is_dir():
        return None
    return path


def safe_child_path(root: Path, relative_path: str) -> Path | None:
    normalized = PurePosixPath(unquote(relative_path or ""))
    if normalized.is_absolute() or not normalized.parts:
        return None
    if any(part in {"", ".", ".."} for part in normalized.parts):
        return None

    candidate = root.joinpath(*normalized.parts)
    try:
        resolved = candidate.resolve()
    except OSError:
        return None

    if not is_relative_to(resolved, root):
        return None
    return resolved


def scan_media(root: Path) -> list[dict]:
    items: list[dict] = []
    root = root.resolve()

    for current, dirnames, filenames in os.walk(root):
        dirnames[:] = [
            dirname
            for dirname in dirnames
            if dirname not in SKIPPED_DIRECTORIES and not dirname.startswith(".")
        ]
        current_path = Path(current)

        for filename in filenames:
            extension = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
            if extension not in AUDIO_EXTENSIONS and extension not in VIDEO_EXTENSIONS:
                continue

            path = current_path / filename
            try:
                resolved = path.resolve()
                stat = path.stat()
            except OSError:
                continue
            if not resolved.is_file() or not is_relative_to(resolved, root):
                continue

            relative_path = resolved.relative_to(root).as_posix()
            folder = str(Path(relative_path).parent).replace("\\", "/")
            if folder == ".":
                folder = ""

            items.append(
                {
                    "baseName": path.stem,
                    "extension": extension,
                    "folderPath": folder,
                    "lastModified": int(stat.st_mtime * 1000),
                    "name": filename,
                    "path": relative_path,
                    "size": stat.st_size,
                    "type": "audio" if extension in AUDIO_EXTENSIONS else "video",
                }
            )

    items.sort(key=lambda item: item["path"].lower())
    return items


def normalize_resolve_samples(raw_samples: object) -> list[dict]:
    if not isinstance(raw_samples, list):
        return []

    samples: list[dict] = []
    for raw_sample in raw_samples[:RESOLVE_SAMPLE_LIMIT]:
        if isinstance(raw_sample, dict):
            raw_path = str(raw_sample.get("path") or "")
            raw_size = raw_sample.get("size")
        else:
            raw_path = str(raw_sample or "")
            raw_size = None

        normalized_path = raw_path.strip().replace("\\", "/")
        pure_path = PurePosixPath(unquote(normalized_path))
        if pure_path.is_absolute() or not pure_path.parts:
            continue
        if any(part in {"", ".", ".."} for part in pure_path.parts):
            continue

        sample = {"path": PurePosixPath(*pure_path.parts).as_posix()}
        try:
            size = int(raw_size)
            if size >= 0:
                sample["size"] = size
        except (TypeError, ValueError):
            pass
        samples.append(sample)

    return samples


def resolve_search_roots() -> list[Path]:
    home = Path.home()
    candidates = [
        ROOT_DIR,
        ROOT_DIR.parent,
        home / "Music",
        home / "Movies",
        home / "Downloads",
        home / "Desktop",
        home / "Documents",
        home / "projects",
        home / "Projects",
        home,
    ]

    volumes = Path("/Volumes")
    if volumes.is_dir():
        try:
            candidates.extend(path for path in volumes.iterdir() if path.is_dir())
        except OSError:
            pass

    roots: list[Path] = []
    seen: set[str] = set()
    for candidate in candidates:
        try:
            path = candidate.expanduser().resolve()
        except OSError:
            continue
        key = path.as_posix()
        if not path.is_dir() or key in seen:
            continue
        roots.append(path)
        seen.add(key)
    return roots


def mdfind_query_text(value: str) -> str:
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def iter_mdfind_candidate_directories(name: str, roots: list[Path]):
    if sys.platform != "darwin":
        return

    query = (
        f"kMDItemFSName == {mdfind_query_text(name)} "
        '&& kMDItemContentType == "public.folder"'
    )
    for root in roots:
        try:
            completed = subprocess.run(
                ["mdfind", "-onlyin", root.as_posix(), query],
                capture_output=True,
                text=True,
                timeout=8,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if completed.returncode != 0:
            continue

        for line in completed.stdout.splitlines():
            path = Path(line.strip())
            if path.name == name:
                yield path


def iter_walk_candidate_directories(name: str, roots: list[Path]):
    visited = 0
    for root in roots:
        for current, dirnames, _filenames in os.walk(root, onerror=lambda _error: None):
            visited += 1
            if visited > 60000:
                return

            dirnames[:] = [
                dirname
                for dirname in dirnames
                if dirname not in SEARCH_SKIPPED_DIRECTORIES and not dirname.startswith(".")
            ]

            current_path = Path(current)
            if current_path.name == name:
                yield current_path


def sample_paths_match(root: Path, samples: list[dict]) -> bool:
    if not samples:
        return True

    for sample in samples:
        path = safe_child_path(root, sample.get("path", ""))
        if path is None or not path.is_file():
            return False
        if "size" in sample:
            try:
                if path.stat().st_size != int(sample["size"]):
                    return False
            except OSError:
                return False
    return True


def media_count_for_candidate(root: Path) -> int:
    try:
        return len(scan_media(root))
    except OSError:
        return -1


def resolve_directory_path(name: str, media_count: int, samples: list[dict]) -> Path:
    raw_name = str(name or "").strip()
    if not raw_name:
        raise ValueError("缺少目录名称")
    clean_name = clean_filename(raw_name)

    roots = resolve_search_roots()
    candidates: list[Path] = []
    seen: set[str] = set()

    for iterator in (
        iter_mdfind_candidate_directories(clean_name, roots),
        iter_walk_candidate_directories(clean_name, roots),
    ):
        for candidate in iterator:
            try:
                resolved = candidate.expanduser().resolve()
                stat = resolved.stat()
            except OSError:
                continue
            key = f"{stat.st_dev}:{stat.st_ino}"
            if key in seen or not resolved.is_dir() or resolved.name != clean_name:
                continue
            seen.add(key)
            if not sample_paths_match(resolved, samples):
                continue
            candidates.append(resolved)
            if len(candidates) >= RESOLVE_CANDIDATE_LIMIT:
                break
        if len(candidates) >= RESOLVE_CANDIDATE_LIMIT:
            break

    if not candidates:
        raise FileNotFoundError("未能自动定位该目录")

    if media_count > 0:
        exact_count_candidates = [
            candidate
            for candidate in candidates
            if media_count_for_candidate(candidate) == media_count
        ]
        if len(exact_count_candidates) == 1:
            return exact_count_candidates[0]
        if exact_count_candidates:
            candidates = exact_count_candidates

    if len(candidates) == 1:
        return candidates[0]

    raise AmbiguousDirectoryError("找到了多个同名目录，无法确定要共享哪一个")


def find_lyrics_path(media_path: Path) -> Path | None:
    for extension in LYRIC_EXTENSIONS:
        candidate = media_path.with_suffix(f".{extension}")
        if candidate.is_file():
            return candidate
    return None


class MediaRequestHandler(SimpleHTTPRequestHandler):
    server_version = "LocalMediaPlayer/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    @property
    def can_manage(self) -> bool:
        return is_local_address(self.client_address[0])

    def do_GET(self) -> None:
        if self.path.startswith("/api/"):
            self.handle_api("GET")
            return
        super().do_GET()

    def do_HEAD(self) -> None:
        if self.path.startswith("/api/"):
            self.handle_api("HEAD")
            return
        super().do_HEAD()

    def do_POST(self) -> None:
        self.handle_api("POST")

    def do_PATCH(self) -> None:
        self.handle_api("PATCH")

    def do_PUT(self) -> None:
        self.handle_api("PUT")

    def do_DELETE(self) -> None:
        self.handle_api("DELETE")

    def log_message(self, format: str, *args) -> None:
        sys.stderr.write("%s - - [%s] %s\n" % (self.address_string(), self.log_date_time_string(), format % args))

    def end_headers(self) -> None:
        path = urlparse(self.path).path
        if path in {"", "/", "/index.html", "/app.js", "/styles.css"}:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def handle_api(self, method: str) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        parts = [part for part in path.split("/") if part]
        query = parse_qs(parsed.query)

        try:
            if path == "/api/health" and method in {"GET", "HEAD"}:
                self.send_json(
                    HTTPStatus.OK,
                    {
                        "ok": True,
                        "serverMode": True,
                        "canManage": self.can_manage,
                        **server_access_payload(self.server.server_port),
                    },
                    head_only=method == "HEAD",
                )
                return

            if path == "/api/pick-directory":
                self.handle_pick_directory(method)
                return

            if path == "/api/server-directories":
                self.handle_directories_collection(method)
                return

            if path == "/api/server-directories/resolve":
                self.handle_directory_resolve(method)
                return

            if len(parts) >= 3 and parts[:2] == ["api", "server-directories"]:
                record_id = parts[2]
                action = parts[3] if len(parts) >= 4 else ""

                if not action:
                    self.handle_directory_item(method, record_id)
                    return
                if action == "media" and method in {"GET", "HEAD"}:
                    self.handle_directory_media(record_id, head_only=method == "HEAD")
                    return
                if action == "file" and method in {"GET", "HEAD"}:
                    media_path = query.get("path", [""])[0]
                    self.handle_media_file(record_id, media_path, head_only=method == "HEAD")
                    return
                if action == "lyrics":
                    media_path = query.get("path", [""])[0]
                    self.handle_lyrics(method, record_id, media_path)
                    return

            self.send_json(HTTPStatus.NOT_FOUND, {"error": "接口不存在"})
        except ValueError as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except PermissionError as error:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": str(error) or "没有权限"})
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error) or "资源不存在"})
        except Exception as error:  # noqa: BLE001 - keep API failures readable in the UI.
            print(f"API error: {error}", file=sys.stderr)
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "服务器处理失败"})

    def handle_directories_collection(self, method: str) -> None:
        config = load_config()
        records = [normalize_record(record) for record in config.get("directories", [])]

        if method == "GET":
            visible_records = [
                record for record in records if self.can_manage or bool(record.get("shared", True))
            ]
            visible_records.sort(key=lambda record: int(record.get("lastOpened") or 0), reverse=True)
            self.send_json(
                HTTPStatus.OK,
                {
                    "directories": [
                        public_record(record, self.can_manage) for record in visible_records
                    ],
                    "canManage": self.can_manage,
                    **server_access_payload(self.server.server_port),
                },
            )
            return

        if method == "POST":
            self.require_manage()
            payload = self.read_json()
            raw_path = str(payload.get("path") or "").strip()
            if not raw_path:
                raise ValueError("请输入电脑目录路径")

            record = upsert_directory_record(
                records,
                raw_path,
                name=str(payload.get("name") or ""),
                shared=bool(payload.get("shared", True)),
            )
            config["directories"] = records
            save_config(config)
            self.send_json(HTTPStatus.CREATED, {"directory": public_record(record, True)})
            return

        self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})

    def handle_directory_resolve(self, method: str) -> None:
        if method != "POST":
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return

        self.require_manage()
        payload = self.read_json()
        raw_name = str(payload.get("name") or "").strip()
        if not raw_name:
            raise ValueError("缺少目录名称")
        name = clean_filename(raw_name)
        samples = normalize_resolve_samples(payload.get("samples"))
        shared = bool(payload.get("shared", True))
        try:
            media_count = int(payload.get("mediaCount") or 0)
        except (TypeError, ValueError):
            media_count = 0

        try:
            path = resolve_directory_path(name, media_count, samples)
        except AmbiguousDirectoryError as error:
            self.send_json(HTTPStatus.CONFLICT, {"error": str(error)})
            return
        except FileNotFoundError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": str(error)})
            return

        config = load_config()
        records = [normalize_record(record) for record in config.get("directories", [])]
        record = upsert_directory_record(records, path.as_posix(), name=name, shared=shared)
        config["directories"] = records
        save_config(config)
        self.send_json(HTTPStatus.CREATED, {"directory": public_record(record, True)})

    def handle_pick_directory(self, method: str) -> None:
        if method != "POST":
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return

        self.require_manage()
        payload = self.read_json()
        name = clean_filename(str(payload.get("name") or ""))
        shared = bool(payload.get("shared", True))

        try:
            path = choose_directory_with_system_picker(name)
        except NotImplementedError as error:
            self.send_json(HTTPStatus.NOT_IMPLEMENTED, {"error": str(error)})
            return
        except TimeoutError as error:
            self.send_json(HTTPStatus.REQUEST_TIMEOUT, {"error": str(error)})
            return
        except RuntimeError as error:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(error)})
            return

        config = load_config()
        records = [normalize_record(record) for record in config.get("directories", [])]
        record = upsert_directory_record(records, path, name=name, shared=shared)
        config["directories"] = records
        save_config(config)
        self.send_json(HTTPStatus.CREATED, {"directory": public_record(record, True)})

    def handle_directory_item(self, method: str, record_id: str) -> None:
        config = load_config()
        record = get_record(config, record_id)
        if record is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "目录不存在"})
            return

        if method == "GET":
            self.require_access(record)
            self.send_json(HTTPStatus.OK, {"directory": public_record(record, self.can_manage)})
            return

        if method == "PATCH":
            self.require_manage()
            payload = self.read_json()
            if "shared" in payload:
                record["shared"] = bool(payload["shared"])
            if "name" in payload:
                record["name"] = clean_filename(payload["name"])
            record["lastOpened"] = now_ms()
            save_config(config)
            self.send_json(HTTPStatus.OK, {"directory": public_record(record, True)})
            return

        if method == "DELETE":
            self.require_manage()
            config["directories"] = [
                item for item in config.get("directories", []) if item.get("id") != record_id
            ]
            save_config(config)
            self.send_json(HTTPStatus.OK, {"ok": True})
            return

        self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})

    def handle_directory_media(self, record_id: str, head_only: bool = False) -> None:
        config = load_config()
        record = get_record(config, record_id)
        if record is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "目录不存在"}, head_only=head_only)
            return
        self.require_access(record)

        root = safe_directory_path(record)
        if root is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "目录不可读取"}, head_only=head_only)
            return

        items = scan_media(root)
        record["mediaCount"] = len(items)
        record["lastOpened"] = now_ms()
        save_config(config)
        self.send_json(
            HTTPStatus.OK,
            {
                "directory": public_record(record, self.can_manage),
                "mediaItems": items,
            },
            head_only=head_only,
        )

    def handle_media_file(self, record_id: str, media_path: str, head_only: bool = False) -> None:
        record, root = self.get_accessible_root(record_id)
        del record
        path = safe_child_path(root, media_path)
        if path is None or not path.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "file not found")
            return

        extension = path.suffix.lower().lstrip(".")
        if extension not in AUDIO_EXTENSIONS and extension not in VIDEO_EXTENSIONS:
            self.send_error(HTTPStatus.FORBIDDEN, "unsupported media type")
            return

        self.stream_file(path, head_only=head_only)

    def handle_lyrics(self, method: str, record_id: str, media_path: str) -> None:
        record, root = self.get_accessible_root(record_id)
        del record
        media = safe_child_path(root, media_path)
        if media is None or not media.is_file():
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "媒体不存在"})
            return

        if method == "GET":
            lyrics = find_lyrics_path(media)
            if lyrics is None:
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return
            self.send_bytes(
                HTTPStatus.OK,
                lyrics.read_bytes(),
                content_type="text/plain; charset=utf-8",
            )
            return

        if method in {"PUT", "POST"}:
            raw = self.read_body(MAX_LYRICS_BYTES)
            content_type = self.headers.get("Content-Type", "")
            if "application/json" in content_type:
                payload = json.loads(raw.decode("utf-8") or "{}")
                lyrics = str(payload.get("lyrics") or "")
            else:
                lyrics = raw.decode("utf-8")
            lyrics = lyrics.strip()
            if not lyrics:
                raise ValueError("歌词内容为空")

            target = media.with_suffix(".lrc")
            target.write_text(lyrics + "\n", encoding="utf-8")
            self.send_json(HTTPStatus.OK, {"ok": True, "path": target.name})
            return

        self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})

    def get_accessible_root(self, record_id: str) -> tuple[dict, Path]:
        config = load_config()
        record = get_record(config, record_id)
        if record is None:
            raise FileNotFoundError("目录不存在")
        self.require_access(record)
        root = safe_directory_path(record)
        if root is None:
            raise FileNotFoundError("目录不可读取")
        return record, root

    def require_access(self, record: dict) -> None:
        if not self.can_manage and not bool(record.get("shared", True)):
            raise PermissionError("该目录未共享")

    def require_manage(self) -> None:
        if not self.can_manage:
            raise PermissionError("只能在服务器本机管理共享目录")

    def read_body(self, max_bytes: int = MAX_JSON_BYTES) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        if length > max_bytes:
            raise ValueError("请求内容过大")
        return self.rfile.read(length)

    def read_json(self) -> dict:
        raw = self.read_body(MAX_JSON_BYTES)
        if not raw:
            return {}
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("JSON 内容必须是对象")
        return payload

    def send_json(self, status: int, payload: dict, head_only: bool = False) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_bytes(
            status,
            data,
            content_type="application/json; charset=utf-8",
            head_only=head_only,
        )

    def send_bytes(
        self,
        status: int,
        data: bytes,
        content_type: str = "application/octet-stream",
        head_only: bool = False,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def stream_file(self, path: Path, head_only: bool = False) -> None:
        size = path.stat().st_size
        start = 0
        end = size - 1
        status = HTTPStatus.OK
        range_header = self.headers.get("Range")

        if range_header:
            match = re.match(r"bytes=(\d*)-(\d*)$", range_header.strip())
            if not match:
                self.send_error(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                return
            raw_start, raw_end = match.groups()
            if raw_start:
                start = int(raw_start)
                end = int(raw_end) if raw_end else size - 1
            elif raw_end:
                suffix = int(raw_end)
                start = max(size - suffix, 0)
                end = size - 1
            if start >= size or end < start:
                self.send_error(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                return
            end = min(end, size - 1)
            status = HTTPStatus.PARTIAL_CONTENT

        content_length = end - start + 1 if size else 0
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"

        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(content_length))
        if status == HTTPStatus.PARTIAL_CONTENT:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()

        if head_only:
            return
        with path.open("rb") as file:
            file.seek(start)
            remaining = content_length
            while remaining > 0:
                chunk = file.read(min(1024 * 256, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)


def main() -> None:
    port = int(os.environ.get("PORT", "4173"))
    host = os.environ.get("HOST", "0.0.0.0")
    server = ThreadingHTTPServer((host, port), MediaRequestHandler)
    print(f"Local Media Player server running at http://localhost:{port}")
    lan_url = server_access_payload(port).get("lanUrl")
    if lan_url:
        print(f"LAN access URL: {lan_url}")
    else:
        print("Use the computer's LAN IP with the same port on mobile devices.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")


if __name__ == "__main__":
    main()
