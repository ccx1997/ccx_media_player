#!/usr/bin/env python3
"""Local media player server.

Serves the static player UI plus a small media-library API for sharing selected
computer folders with phones on the same network.
"""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from queue import Queue
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
from pathlib import Path, PurePosixPath
from urllib.parse import parse_qs, unquote, urlparse
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT_DIR = Path(__file__).resolve().parent
CONFIG_PATH = ROOT_DIR / "server-libraries.json"
AUDIOBOOK_CONFIG_PATH = ROOT_DIR / "audiobook-libraries.json"
AUDIOBOOK_CACHE_DIR = ROOT_DIR / ".audiobook-cache"
MAX_JSON_BYTES = 1024 * 1024
MAX_LYRICS_BYTES = 1024 * 1024
MAX_TTS_TEXT_BYTES = 2 * 1024 * 1024
RESOLVE_SAMPLE_LIMIT = 24
RESOLVE_CANDIDATE_LIMIT = 200
LAN_CACHE_TTL_SECONDS = 30
LYRICS_PROVIDER_TIMEOUT_SECONDS = 8
LYRICS_PROVIDER_SEARCH_LIMIT = 10
LYRICS_PROVIDER_SONG_LIMIT = 8
LYRICS_PROVIDER_CANDIDATE_LIMIT = 18
NETEASE_SEARCH_URL = "https://music.163.com/api/search/get/web"
NETEASE_LYRIC_URL = "https://music.163.com/api/song/lyric"
NETEASE_HEADERS = {
    "Accept": "application/json,text/plain,*/*",
    "Referer": "https://music.163.com/",
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    ),
}
KUGOU_SEARCH_URL = "http://mobilecdn.kugou.com/api/v3/search/song"
KUGOU_LYRIC_SEARCH_URL = "http://lyrics.kugou.com/search"
KUGOU_LYRIC_DOWNLOAD_URL = "http://lyrics.kugou.com/download"
KUGOU_HEADERS = {
    "Accept": "application/json,text/plain,*/*",
    "Referer": "https://www.kugou.com/",
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
    ),
}
CJK_VARIANT_PAIRS = (
    ("张", "張"), ("国", "國"), ("荣", "榮"), ("风", "風"),
    ("爱", "愛"), ("会", "會"), ("为", "為"), ("乐", "樂"),
    ("后", "後"), ("过", "過"), ("还", "還"), ("这", "這"),
    ("里", "裡"), ("梦", "夢"), ("时", "時"), ("间", "間"),
    ("点", "點"), ("无", "無"), ("飞", "飛"), ("听", "聽"),
    ("说", "說"), ("刘", "劉"), ("陈", "陳"), ("邓", "鄧"),
    ("赵", "趙"), ("吴", "吳"), ("黄", "黃"), ("杨", "楊"),
    ("萧", "蕭"), ("罗", "羅"), ("谭", "譚"), ("郑", "鄭"),
    ("叶", "葉"), ("许", "許"), ("关", "關"), ("孙", "孫"),
    ("马", "馬"), ("龙", "龍"), ("华", "華"), ("杰", "傑"),
    ("伦", "倫"), ("凤", "鳳"), ("兰", "蘭"),
)
SIMPLIFIED_TO_TRADITIONAL = dict(CJK_VARIANT_PAIRS)
TRADITIONAL_TO_SIMPLIFIED = {traditional: simplified for simplified, traditional in CJK_VARIANT_PAIRS}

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
AUDIOBOOK_EXTENSIONS = {".md", ".markdown", ".txt"}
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


def load_audiobook_config() -> dict:
    if not AUDIOBOOK_CONFIG_PATH.exists():
        return {"books": []}
    try:
        with AUDIOBOOK_CONFIG_PATH.open("r", encoding="utf-8") as file:
            data = json.load(file)
    except (OSError, json.JSONDecodeError):
        return {"books": []}
    if not isinstance(data, dict) or not isinstance(data.get("books"), list):
        return {"books": []}
    return data


def save_audiobook_config(data: dict) -> None:
    tmp_path = AUDIOBOOK_CONFIG_PATH.with_suffix(".tmp")
    with tmp_path.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
        file.write("\n")
    tmp_path.replace(AUDIOBOOK_CONFIG_PATH)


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


def chinese_number(value: str) -> int:
    digits = {"零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
    if value.isdigit():
        return int(value)
    if value == "十":
        return 10
    if "十" in value:
        left, right = value.split("十", 1)
        return (digits.get(left, 1) * 10) + digits.get(right, 0)
    result = 0
    for character in value:
        result = (result * 10) + digits.get(character, 0)
    return result


def audiobook_variant_key(path: Path) -> tuple[str, int]:
    stem = path.stem
    suffixes = (
        ("-第一修订稿", 2),
        ("-修订稿", 2),
        ("-初稿", 1),
    )
    for suffix, priority in suffixes:
        if stem.endswith(suffix):
            return stem[: -len(suffix)], priority
    return stem, 3


def audiobook_sort_key(path: Path, root: Path) -> tuple:
    relative = path.relative_to(root)
    part_text = relative.parts[0] if len(relative.parts) > 1 else ""
    part_match = re.search(r"第([零一二三四五六七八九十\d]+)部", part_text)
    chapter_match = re.search(r"第(\d+)章", path.stem)
    return (
        chinese_number(part_match.group(1)) if part_match else 999,
        int(chapter_match.group(1)) if chapter_match else 9999,
        relative.as_posix().casefold(),
    )


def read_audiobook_source(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8").lstrip("\ufeff")
    except UnicodeDecodeError:
        return path.read_text(encoding="utf-8", errors="replace").lstrip("\ufeff")


def audiobook_chapter_title(path: Path, text: str) -> str:
    for line in text.splitlines()[:20]:
        match = re.match(r"^\s*#{1,3}\s+(.+?)\s*$", line)
        if match:
            return re.sub(r"[*_`]", "", match.group(1)).strip()
    key, _priority = audiobook_variant_key(path)
    return re.sub(r"^(第\d+章)[-_\s]*", r"\1 ", key).strip()


def markdown_text_paragraphs(text: str) -> list[str]:
    text = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
    text = re.sub(r"!\[([^\]]*)]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)]\([^)]*\)", r"\1", text)
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s{0,3}>\s?", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*[-*+]\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*\d+[.)]\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"[*_`~]", "", text)
    text = re.sub(r"^\s*[-=_]{3,}\s*$", "", text, flags=re.MULTILINE)
    paragraphs = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    return [paragraph for paragraph in paragraphs if paragraph]


def clean_markdown_for_display(text: str) -> str:
    return "\n".join(markdown_text_paragraphs(text)).strip()


def clean_markdown_for_tts(text: str) -> str:
    spoken_paragraphs = []
    for paragraph in markdown_text_paragraphs(text):
        if not re.search(r"[。！？!?；;：:…][”’）》】]*$", paragraph):
            paragraph += "。"
        spoken_paragraphs.append(paragraph)
    return "\n\n".join(spoken_paragraphs).strip()


def scan_audiobook_chapters(root: Path) -> list[dict]:
    chosen: dict[tuple[str, str], tuple[int, Path]] = {}
    for current, dirnames, filenames in os.walk(root):
        dirnames[:] = [
            name for name in dirnames if name not in SKIPPED_DIRECTORIES and not name.startswith(".")
        ]
        current_path = Path(current)
        for filename in filenames:
            path = current_path / filename
            if path.suffix.lower() not in AUDIOBOOK_EXTENSIONS or filename.startswith("."):
                continue
            canonical_name, priority = audiobook_variant_key(path)
            folder = path.parent.relative_to(root).as_posix()
            key = (folder.casefold(), canonical_name.casefold())
            previous = chosen.get(key)
            if previous is None or priority > previous[0]:
                chosen[key] = (priority, path)

    chapters: list[dict] = []
    for _priority, path in chosen.values():
        try:
            resolved = path.resolve()
            stat = resolved.stat()
            text = read_audiobook_source(resolved)
        except OSError:
            continue
        relative = resolved.relative_to(root).as_posix()
        display_text = clean_markdown_for_display(text)
        clean_text = clean_markdown_for_tts(text)
        chapter_id = hashlib.sha1(relative.encode("utf-8")).hexdigest()[:16]
        content_hash = hashlib.sha256(clean_text.encode("utf-8")).hexdigest()[:16]
        folder = resolved.parent.relative_to(root).as_posix()
        chapters.append(
            {
                "id": chapter_id,
                "title": audiobook_chapter_title(resolved, text),
                "part": "" if folder == "." else folder,
                "path": relative,
                "characterCount": len(display_text),
                "lastModified": int(stat.st_mtime * 1000),
                "contentHash": content_hash,
                "_sourcePath": resolved,
                "_text": display_text,
                "_ttsText": clean_text,
            }
        )
    chapters.sort(key=lambda chapter: audiobook_sort_key(chapter["_sourcePath"], root))
    return chapters


def normalize_audiobook_record(record: dict) -> dict:
    record.setdefault("id", uuid.uuid4().hex)
    record.setdefault("title", Path(str(record.get("path") or "")).name or "有声书")
    record.setdefault("shared", True)
    record.setdefault("lastOpened", now_ms())
    return record


def safe_audiobook_root(record: dict) -> Path | None:
    raw_path = str(record.get("path") or "")
    if not raw_path:
        return None
    try:
        path = Path(raw_path).expanduser().resolve()
    except OSError:
        return None
    return path if path.is_dir() else None


def public_audiobook_record(record: dict, can_manage: bool) -> dict:
    root = safe_audiobook_root(record)
    chapter_count = len(scan_audiobook_chapters(root)) if root else 0
    item = {
        "id": record["id"],
        "title": record.get("title") or "有声书",
        "chapterCount": chapter_count,
        "shared": bool(record.get("shared", True)),
        "lastOpened": int(record.get("lastOpened") or 0),
        "canManage": can_manage,
    }
    if can_manage:
        item["path"] = record.get("path", "")
    return item


def upsert_audiobook_record(records: list[dict], raw_path: str, title: str = "", shared: bool = True) -> dict:
    root = Path(raw_path).expanduser().resolve()
    if not root.is_dir():
        raise ValueError("小说目录不存在或不可读取")
    if not scan_audiobook_chapters(root):
        raise ValueError("目录中没有可导入的 Markdown 或文本章节")
    existing = next(
        (
            record
            for record in records
            if Path(str(record.get("path") or "")).expanduser().resolve() == root
        ),
        None,
    )
    record = existing or {"id": uuid.uuid4().hex}
    record.update(
        {
            "title": clean_filename(title or root.name or "有声书"),
            "path": root.as_posix(),
            "shared": bool(shared),
            "lastOpened": now_ms(),
        }
    )
    if existing is None:
        records.append(record)
    return record


def public_chapter(chapter: dict) -> dict:
    return {key: value for key, value in chapter.items() if not key.startswith("_")}


def edge_tts_command() -> list[str] | None:
    executable = shutil.which("edge-tts")
    if executable:
        return [executable]
    if importlib.util.find_spec("edge_tts") is not None:
        return [sys.executable, "-m", "edge_tts"]
    return None


def tts_capabilities() -> dict:
    engines: list[dict] = []
    default_engine = ""
    default_voice = ""
    if sys.platform == "darwin" and shutil.which("say"):
        voices: list[dict] = []
        try:
            completed = subprocess.run(
                ["say", "-v", "?"],
                capture_output=True,
                text=True,
                timeout=5,
                check=False,
            )
            for line in completed.stdout.splitlines():
                match = re.match(r"^(\S+)\s+(zh_(?:CN|TW|HK))\s+#\s*(.*)$", line.strip())
                if match:
                    voices.append(
                        {
                            "id": match.group(1),
                            "name": f"{match.group(1)} ({match.group(2).replace('_', '-')})",
                            "locale": match.group(2).replace("_", "-"),
                        }
                    )
        except (OSError, subprocess.TimeoutExpired):
            voices = []
        if not voices:
            voices = [{"id": "Tingting", "name": "Tingting (zh-CN)", "locale": "zh-CN"}]
        default_voice = next((voice["id"] for voice in voices if voice["id"] == "Tingting"), voices[0]["id"])
        default_engine = "macos"
        engines.append({"id": "macos", "name": "macOS 离线语音", "available": True, "voices": voices})

    edge_available = edge_tts_command() is not None
    engines.append(
        {
            "id": "edge",
            "name": "Edge TTS",
            "available": edge_available,
            "requiresNetwork": True,
            "voices": [
                {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓（女声）", "locale": "zh-CN"},
                {"id": "zh-CN-YunxiNeural", "name": "云希（男声）", "locale": "zh-CN"},
                {"id": "zh-CN-YunjianNeural", "name": "云健（男声）", "locale": "zh-CN"},
            ],
        }
    )
    if edge_available:
        default_engine = "edge"
        default_voice = "zh-CN-XiaoxiaoNeural"
    return {
        "engines": engines,
        "defaultEngine": default_engine,
        "defaultVoice": default_voice,
        "defaultRate": 1.0,
    }


def truncate_utf8(value: str, max_bytes: int) -> str:
    while len(value.encode("utf-8")) > max_bytes:
        value = value[:-1]
    return value.rstrip(" ._-")


def audiobook_cache_source_stem(chapter: dict) -> str:
    source_path = PurePosixPath(str(chapter.get("path") or chapter.get("title") or "chapter"))
    source_without_extension = source_path.with_suffix("").as_posix()
    source_stem = source_without_extension.replace("/", "__").replace("\x00", "")
    return truncate_utf8(source_stem, 150) or "chapter"


def audiobook_cache_voice_name(voice: str) -> str:
    short_name = re.sub(r"^[a-z]{2}-[A-Z]{2}-", "", voice)
    short_name = re.sub(r"Neural$", "", short_name)
    return re.sub(r"[^A-Za-z0-9_-]+", "-", short_name).strip("-") or "voice"


def audiobook_cache_path(book_id: str, chapter: dict, engine: str, voice: str, rate: float) -> Path:
    if engine == "edge":
        extension = ".mp3"
    else:
        extension = ".m4a" if shutil.which("ffmpeg") else ".wav"
    source_stem = audiobook_cache_source_stem(chapter)
    voice_name = audiobook_cache_voice_name(voice)
    variant = f"{engine}-{voice_name}-{rate:.2f}x"
    filename = (
        f"{source_stem}__{variant}__{chapter['contentHash']}-{chapter['id']}{extension}"
    )
    return AUDIOBOOK_CACHE_DIR / book_id / filename


def synthesize_audiobook_chapter(
    book_id: str,
    chapter: dict,
    engine: str,
    voice: str,
    rate: float,
    force: bool = False,
) -> Path:
    capabilities = tts_capabilities()
    engine_info = next((item for item in capabilities["engines"] if item["id"] == engine), None)
    if not engine_info or not engine_info.get("available"):
        if engine == "edge":
            raise ValueError("edge-tts 尚未安装；可先使用 macOS 离线语音")
        raise ValueError("所选 TTS 引擎不可用")
    valid_voices = {item["id"] for item in engine_info.get("voices", [])}
    if voice not in valid_voices:
        raise ValueError("所选语音不可用")

    target = audiobook_cache_path(book_id, chapter, engine, voice, rate)
    if target.is_file() and target.stat().st_size > 0 and not force:
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    text = chapter["_ttsText"]
    if len(text.encode("utf-8")) > MAX_TTS_TEXT_BYTES:
        raise ValueError("章节文本过长，暂时无法合成")

    with tempfile.TemporaryDirectory(prefix="player-tts-", dir="/private/tmp") as temp_dir:
        temp_root = Path(temp_dir)
        text_path = temp_root / "chapter.txt"
        text_path.write_text(text, encoding="utf-8")
        temporary_target = temp_root / target.name
        if engine == "edge":
            rate_percent = round((rate - 1) * 100)
            command = edge_tts_command()
            if command is None:
                raise ValueError("edge-tts 尚未安装")
            completed = subprocess.run(
                command + [
                    "--file",
                    text_path.as_posix(),
                    "--voice",
                    voice,
                    f"--rate={rate_percent:+d}%",
                    "--write-media",
                    temporary_target.as_posix(),
                ],
                capture_output=True,
                text=True,
                timeout=900,
                check=False,
            )
        else:
            if shutil.which("ffmpeg"):
                aiff_path = temp_root / "chapter.aiff"
                say_result = subprocess.run(
                    [
                        "say",
                        "-v",
                        voice,
                        "-r",
                        str(round(180 * rate)),
                        "-f",
                        text_path.as_posix(),
                        "-o",
                        aiff_path.as_posix(),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=900,
                    check=False,
                )
                if say_result.returncode != 0:
                    raise RuntimeError(say_result.stderr.strip() or "macOS 语音合成失败")
                completed = subprocess.run(
                    [
                        shutil.which("ffmpeg") or "ffmpeg",
                        "-y",
                        "-loglevel",
                        "error",
                        "-i",
                        aiff_path.as_posix(),
                        "-c:a",
                        "aac",
                        "-b:a",
                        "96k",
                        temporary_target.as_posix(),
                    ],
                    capture_output=True,
                    text=True,
                    timeout=300,
                    check=False,
                )
            else:
                completed = subprocess.run(
                    [
                        "say",
                        "-v",
                        voice,
                        "-r",
                        str(round(180 * rate)),
                        "-f",
                        text_path.as_posix(),
                        "-o",
                        temporary_target.as_posix(),
                        "--file-format=WAVE",
                        "--data-format=LEI16@22050",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=900,
                    check=False,
                )
        if completed.returncode != 0 or not temporary_target.is_file():
            raise RuntimeError(completed.stderr.strip() or "语音合成失败")
        temporary_target.replace(target)
    return target


def readable_tts_error(error: RuntimeError) -> str:
    message = re.sub(r"\s+", " ", str(error or "")).strip()
    lowered = message.casefold()
    if "argument --rate" in lowered:
        return "Edge TTS 语速参数无效"
    if any(
        marker in lowered
        for marker in (
            "cannot connect",
            "clientconnect",
            "clientconnector",
            "getaddrinfo",
            "timed out",
            "timeout",
        )
    ):
        return "无法连接 Edge TTS，请检查网络后重试，或切换到 macOS 离线语音"
    if "no audio was received" in lowered:
        return "Edge TTS 没有返回音频，请稍后重试"
    if message:
        return f"语音合成失败：{message[:180]}"
    return "语音合成失败，请稍后重试"


class TtsSynthesisQueue:
    """Runs TTS work serially without tying up an HTTP request."""

    def __init__(self) -> None:
        self._pending: Queue[str] = Queue()
        self._lock = threading.RLock()
        self._jobs: dict[str, dict] = {}
        self._active_by_target: dict[str, str] = {}
        self._worker: threading.Thread | None = None

    def enqueue(
        self,
        book_id: str,
        chapter: dict,
        engine: str,
        voice: str,
        rate: float,
        force: bool = False,
    ) -> dict:
        target = audiobook_cache_path(book_id, chapter, engine, voice, rate)
        target_key = target.as_posix()
        with self._lock:
            if target.is_file() and target.stat().st_size > 0 and not force:
                return {
                    "status": "ready",
                    "cached": True,
                    "filename": target.name,
                    "queuePosition": 0,
                }

            existing_id = self._active_by_target.get(target_key)
            if existing_id:
                return self._public_job(self._jobs[existing_id])

            job_id = uuid.uuid4().hex
            job = {
                "id": job_id,
                "bookId": book_id,
                "chapterId": chapter["id"],
                "chapter": chapter,
                "engine": engine,
                "voice": voice,
                "rate": rate,
                "force": force,
                "target": target,
                "status": "queued",
                "cached": False,
                "error": "",
                "createdAt": time.time(),
            }
            self._jobs[job_id] = job
            self._active_by_target[target_key] = job_id
            self._pending.put(job_id)
            self._ensure_worker()
            return self._public_job(job)

    def get(self, job_id: str, book_id: str, chapter_id: str) -> dict | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job["bookId"] != book_id or job["chapterId"] != chapter_id:
                return None
            return self._public_job(job)

    def _ensure_worker(self) -> None:
        if self._worker and self._worker.is_alive():
            return
        self._worker = threading.Thread(
            target=self._run,
            name="player-tts-queue",
            daemon=True,
        )
        self._worker.start()

    def _run(self) -> None:
        while True:
            job_id = self._pending.get()
            with self._lock:
                job = self._jobs.get(job_id)
                if not job:
                    self._pending.task_done()
                    continue
                job["status"] = "running"
                job["startedAt"] = time.time()
            try:
                target = synthesize_audiobook_chapter(
                    job["bookId"],
                    job["chapter"],
                    job["engine"],
                    job["voice"],
                    job["rate"],
                    force=job["force"],
                )
            except ValueError as error:
                self._finish_job(job, "failed", error=str(error))
            except RuntimeError as error:
                self._finish_job(job, "failed", error=readable_tts_error(error))
            except Exception as error:  # noqa: BLE001 - keep background failures visible.
                print(f"TTS queue error: {error}", file=sys.stderr)
                self._finish_job(job, "failed", error="语音合成失败，请稍后重试")
            else:
                self._finish_job(job, "ready", filename=target.name)
            finally:
                self._pending.task_done()

    def _finish_job(
        self,
        job: dict,
        status: str,
        filename: str = "",
        error: str = "",
    ) -> None:
        with self._lock:
            job["status"] = status
            job["filename"] = filename
            job["error"] = error
            job["finishedAt"] = time.time()
            self._active_by_target.pop(job["target"].as_posix(), None)
            self._trim_finished_jobs()

    def _trim_finished_jobs(self) -> None:
        finished = sorted(
            (
                job
                for job in self._jobs.values()
                if job["status"] in {"ready", "failed"}
            ),
            key=lambda job: job.get("finishedAt", 0),
        )
        for job in finished[:-200]:
            self._jobs.pop(job["id"], None)

    def _public_job(self, job: dict) -> dict:
        position = 0
        if job["status"] == "queued":
            running_count = sum(
                1 for item in self._jobs.values() if item["status"] == "running"
            )
            queued = sorted(
                (
                    item
                    for item in self._jobs.values()
                    if item["status"] == "queued"
                ),
                key=lambda item: item["createdAt"],
            )
            queued_position = next(
                (index for index, item in enumerate(queued, start=1) if item["id"] == job["id"]),
                1,
            )
            position = running_count + queued_position
        return {
            "jobId": job["id"],
            "status": job["status"],
            "cached": bool(job.get("cached")),
            "filename": job.get("filename", ""),
            "error": job.get("error", ""),
            "queuePosition": position,
        }


tts_synthesis_queue = TtsSynthesisQueue()


def normalize_lyric_text(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "").strip())


def convert_cjk_text(value: str, mapping: dict[str, str]) -> str:
    return "".join(mapping.get(character, character) for character in value)


def unique_lyric_texts(values: list[str]) -> list[str]:
    result: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = normalize_lyric_text(value)
        key = convert_cjk_text(text, TRADITIONAL_TO_SIMPLIFIED).casefold()
        if not text or not key or key in seen:
            continue
        seen.add(key)
        result.append(text)
    return result


def lyric_text_variants(value: object, simplified_first: bool = True) -> list[str]:
    text = normalize_lyric_text(value)
    if not text:
        return []
    simplified = convert_cjk_text(text, TRADITIONAL_TO_SIMPLIFIED)
    traditional = convert_cjk_text(text, SIMPLIFIED_TO_TRADITIONAL)
    values = [simplified, text, traditional] if simplified_first else [traditional, text, simplified]
    return unique_lyric_texts(values)


def normalize_lyric_hints(raw_hints: object) -> list[str]:
    if not isinstance(raw_hints, list):
        return []
    return unique_lyric_texts([str(value or "") for value in raw_hints])


def build_mainland_lyric_queries(payload: dict) -> list[str]:
    title = normalize_lyric_text(payload.get("title"))
    artist = normalize_lyric_text(payload.get("artist"))
    hints = normalize_lyric_hints(payload.get("hints"))
    raw_queries = payload.get("queries") if isinstance(payload.get("queries"), list) else []
    queries: list[str] = []

    def add(value: object) -> None:
        for variant in lyric_text_variants(value, simplified_first=True):
            queries.append(variant)

    if artist and title:
        add(f"{artist} {title}")

    for hint in hints:
        if title and convert_cjk_text(hint, TRADITIONAL_TO_SIMPLIFIED) != convert_cjk_text(
            title,
            TRADITIONAL_TO_SIMPLIFIED,
        ):
            add(f"{hint} {title}")

    for query in raw_queries:
        add(query)

    if title:
        add(title)

    return unique_lyric_texts(queries)[:LYRICS_PROVIDER_SEARCH_LIMIT]


def request_json(url: str, params: dict, headers: dict[str, str] | None = None) -> dict | None:
    request_url = f"{url}?{urlencode(params)}"
    request = Request(request_url, headers=headers or NETEASE_HEADERS)
    try:
        with urlopen(request, timeout=LYRICS_PROVIDER_TIMEOUT_SECONDS) as response:
            data = response.read(MAX_JSON_BYTES)
    except OSError:
        return None

    try:
        payload = json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None

    return payload if isinstance(payload, dict) else None


def search_netease_songs(query: str) -> list[dict]:
    payload = request_json(
        NETEASE_SEARCH_URL,
        {
            "s": query,
            "type": 1,
            "limit": LYRICS_PROVIDER_SEARCH_LIMIT,
            "offset": 0,
        },
        NETEASE_HEADERS,
    )
    if not payload or payload.get("code") not in {None, 200}:
        return []
    songs = payload.get("result", {}).get("songs", [])
    return songs if isinstance(songs, list) else []


def fetch_netease_lyrics(song_id: object) -> str:
    if not song_id:
        return ""
    payload = request_json(
        NETEASE_LYRIC_URL,
        {
            "id": song_id,
            "lv": 1,
            "kv": 1,
            "tv": -1,
        },
        NETEASE_HEADERS,
    )
    if not payload or payload.get("code") not in {None, 200}:
        return ""
    lrc = payload.get("lrc", {})
    lyric = lrc.get("lyric", "") if isinstance(lrc, dict) else ""
    return str(lyric or "").strip()


def netease_artist_names(song: dict) -> list[str]:
    for key in ("artists", "ar"):
        artists = song.get(key)
        if isinstance(artists, list):
            names = [
                normalize_lyric_text(artist.get("name"))
                for artist in artists
                if isinstance(artist, dict) and normalize_lyric_text(artist.get("name"))
            ]
            if names:
                return names
    artist = song.get("artist")
    if isinstance(artist, dict):
        name = normalize_lyric_text(artist.get("name"))
        if name:
            return [name]
    return []


def netease_album_name(song: dict) -> str:
    for key in ("album", "al"):
        album = song.get(key)
        if isinstance(album, dict):
            name = normalize_lyric_text(album.get("name"))
            if name:
                return name
    return ""


def netease_duration_seconds(song: dict) -> float | None:
    duration = song.get("duration", song.get("dt"))
    try:
        value = float(duration)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return round(value / 1000, 3) if value > 1000 else round(value, 3)


def build_netease_candidate(song: dict, lyrics: str) -> dict | None:
    song_id = song.get("id")
    title = normalize_lyric_text(song.get("name"))
    if not song_id or not title or not lyrics:
        return None

    has_timestamps = bool(re.search(r"\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?]", lyrics))
    candidate = {
        "id": f"netease:{song_id}",
        "provider": "netease",
        "sourceName": "网易云音乐",
        "trackName": title,
        "name": title,
        "artistName": " / ".join(netease_artist_names(song)),
        "albumName": netease_album_name(song),
        "duration": netease_duration_seconds(song),
        "plainLyrics": "" if has_timestamps else lyrics,
        "syncedLyrics": lyrics if has_timestamps else "",
        "instrumental": False,
        "script": "zh-Hans",
        "sourcePriority": 6,
    }
    return candidate


def search_kugou_songs(query: str) -> list[dict]:
    payload = request_json(
        KUGOU_SEARCH_URL,
        {
            "format": "json",
            "keyword": query,
            "page": 1,
            "pagesize": LYRICS_PROVIDER_SEARCH_LIMIT,
            "showtype": 1,
        },
        KUGOU_HEADERS,
    )
    if not payload or payload.get("status") not in {1, "1"}:
        return []
    data = payload.get("data", {})
    songs = data.get("info", []) if isinstance(data, dict) else []
    return songs if isinstance(songs, list) else []


def kugou_song_hash(song: dict) -> str:
    for key in ("hash", "HASH", "file_hash"):
        value = normalize_lyric_text(song.get(key))
        if value:
            return value
    return ""


def kugou_song_title(song: dict) -> str:
    for key in ("songname", "song_name", "filename"):
        value = normalize_lyric_text(song.get(key))
        if value:
            return value
    return ""


def kugou_artist_name(song: dict) -> str:
    for key in ("singername", "singer_name", "singer"):
        value = normalize_lyric_text(song.get(key))
        if value:
            return value
    return ""


def kugou_album_name(song: dict) -> str:
    for key in ("album_name", "albumname", "album"):
        value = normalize_lyric_text(song.get(key))
        if value:
            return value
    return ""


def kugou_duration_seconds(value: object) -> float | None:
    try:
        duration = float(value)
    except (TypeError, ValueError):
        return None
    if duration <= 0:
        return None
    return round(duration / 1000, 3) if duration > 1000 else round(duration, 3)


def search_kugou_lyric_candidates(song: dict) -> list[dict]:
    song_hash = kugou_song_hash(song)
    title = kugou_song_title(song)
    artist = kugou_artist_name(song)
    duration = kugou_duration_seconds(song.get("duration"))
    if not song_hash and not title:
        return []

    keyword = f"{artist} - {title}" if artist and title else title or artist
    payload = request_json(
        KUGOU_LYRIC_SEARCH_URL,
        {
            "ver": 1,
            "man": "yes",
            "client": "pc",
            "keyword": keyword,
            "duration": int((duration or 0) * 1000),
            "hash": song_hash,
        },
        KUGOU_HEADERS,
    )
    if not payload or payload.get("status") not in {200, "200"}:
        return []
    candidates = payload.get("candidates", [])
    return candidates if isinstance(candidates, list) else []


def fetch_kugou_lyrics(candidate: dict) -> str:
    lyric_id = candidate.get("download_id") or candidate.get("id")
    access_key = normalize_lyric_text(candidate.get("accesskey"))
    if not lyric_id or not access_key:
        return ""

    payload = request_json(
        KUGOU_LYRIC_DOWNLOAD_URL,
        {
            "ver": 1,
            "client": "pc",
            "id": lyric_id,
            "accesskey": access_key,
            "fmt": "lrc",
            "charset": "utf8",
        },
        KUGOU_HEADERS,
    )
    if not payload or payload.get("status") not in {200, "200"}:
        return ""

    content = normalize_lyric_text(payload.get("content"))
    if not content:
        return ""
    try:
        return base64.b64decode(content).decode("utf-8", errors="replace").strip()
    except (ValueError, OSError):
        return content.strip()


def build_kugou_candidate(song: dict, lyric_candidate: dict, lyrics: str) -> dict | None:
    song_hash = kugou_song_hash(song)
    lyric_id = normalize_lyric_text(lyric_candidate.get("download_id") or lyric_candidate.get("id"))
    title = normalize_lyric_text(lyric_candidate.get("song")) or kugou_song_title(song)
    artist = normalize_lyric_text(lyric_candidate.get("singer")) or kugou_artist_name(song)
    if not (song_hash or lyric_id) or not title or not lyrics:
        return None

    duration = kugou_duration_seconds(lyric_candidate.get("duration"))
    if duration is None:
        duration = kugou_duration_seconds(song.get("duration"))
    has_timestamps = bool(re.search(r"\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?]", lyrics))
    return {
        "id": f"kugou:{song_hash or 'song'}:{lyric_id or 'lyric'}",
        "provider": "kugou",
        "sourceName": "酷狗音乐",
        "trackName": title,
        "name": title,
        "artistName": artist,
        "albumName": kugou_album_name(song),
        "duration": duration,
        "plainLyrics": "" if has_timestamps else lyrics,
        "syncedLyrics": lyrics if has_timestamps else "",
        "instrumental": False,
        "script": "zh-Hans",
        "sourcePriority": 7,
    }


def collect_netease_lyric_candidates(queries: list[str]) -> list[dict]:
    songs: list[dict] = []
    seen_song_ids: set[str] = set()

    for query in queries:
        for song in search_netease_songs(query):
            song_id = str(song.get("id") or "")
            if not song_id or song_id in seen_song_ids:
                continue
            seen_song_ids.add(song_id)
            songs.append(song)
            if len(songs) >= LYRICS_PROVIDER_SONG_LIMIT:
                break
        if len(songs) >= LYRICS_PROVIDER_SONG_LIMIT:
            break

    candidates: list[dict] = []
    for song in songs:
        lyrics = fetch_netease_lyrics(song.get("id"))
        candidate = build_netease_candidate(song, lyrics)
        if candidate is not None:
            candidates.append(candidate)
    return candidates


def collect_kugou_lyric_candidates(queries: list[str]) -> list[dict]:
    songs: list[dict] = []
    seen_song_ids: set[str] = set()

    for query in queries:
        for song in search_kugou_songs(query):
            song_id = kugou_song_hash(song) or f"{kugou_artist_name(song)}-{kugou_song_title(song)}"
            if not song_id or song_id in seen_song_ids:
                continue
            seen_song_ids.add(song_id)
            songs.append(song)
            if len(songs) >= LYRICS_PROVIDER_SONG_LIMIT:
                break
        if len(songs) >= LYRICS_PROVIDER_SONG_LIMIT:
            break

    candidates: list[dict] = []
    seen_lyric_ids: set[str] = set()
    for song in songs:
        for lyric_candidate in search_kugou_lyric_candidates(song)[:3]:
            lyric_id = normalize_lyric_text(
                lyric_candidate.get("download_id") or lyric_candidate.get("id")
            )
            if not lyric_id or lyric_id in seen_lyric_ids:
                continue
            seen_lyric_ids.add(lyric_id)
            lyrics = fetch_kugou_lyrics(lyric_candidate)
            candidate = build_kugou_candidate(song, lyric_candidate, lyrics)
            if candidate is not None:
                candidates.append(candidate)
                break
        if len(candidates) >= LYRICS_PROVIDER_SONG_LIMIT:
            break
    return candidates


def unique_lyric_candidates(candidates: list[dict]) -> list[dict]:
    result: list[dict] = []
    seen: set[str] = set()
    for candidate in candidates:
        key = normalize_lyric_text(
            candidate.get("id")
            or f"{candidate.get('provider', '')}-{candidate.get('artistName', '')}-{candidate.get('trackName', '')}"
        )
        if not key or key in seen:
            continue
        seen.add(key)
        result.append(candidate)
    return result


def search_mainland_lyrics(payload: dict) -> list[dict]:
    queries = build_mainland_lyric_queries(payload)
    candidates = [
        *collect_netease_lyric_candidates(queries),
        *collect_kugou_lyric_candidates(queries),
    ]
    return unique_lyric_candidates(candidates)[:LYRICS_PROVIDER_CANDIDATE_LIMIT]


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

            if path == "/api/lyrics/search":
                self.handle_lyrics_search(method)
                return

            if path == "/api/tts/capabilities":
                if method != "GET":
                    self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
                else:
                    self.send_json(HTTPStatus.OK, tts_capabilities())
                return

            if path == "/api/audiobooks":
                self.handle_audiobooks_collection(method)
                return

            if len(parts) >= 3 and parts[:2] == ["api", "audiobooks"]:
                book_id = parts[2]
                if len(parts) == 3:
                    self.handle_audiobook_item(method, book_id)
                    return
                if len(parts) == 4 and parts[3] == "chapters":
                    self.handle_audiobook_chapters(method, book_id)
                    return
                if len(parts) >= 5 and parts[3] == "chapters":
                    chapter_id = parts[4]
                    action = parts[5] if len(parts) >= 6 else ""
                    if not action:
                        self.handle_audiobook_chapter(method, book_id, chapter_id)
                        return
                    if action == "synthesize":
                        job_id = query.get("job", [""])[0]
                        self.handle_audiobook_synthesis(method, book_id, chapter_id, job_id)
                        return
                    if action == "audio" and method in {"GET", "HEAD"}:
                        filename = query.get("file", [""])[0]
                        self.handle_audiobook_audio(
                            book_id,
                            chapter_id,
                            filename,
                            head_only=method == "HEAD",
                        )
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

    def handle_lyrics_search(self, method: str) -> None:
        if method != "POST":
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return

        payload = self.read_json()
        candidates = search_mainland_lyrics(payload)
        self.send_json(
            HTTPStatus.OK,
            {
                "candidates": candidates,
                "providers": ["网易云音乐", "酷狗音乐"],
            },
        )

    def handle_audiobooks_collection(self, method: str) -> None:
        config = load_audiobook_config()
        records = [normalize_audiobook_record(record) for record in config.get("books", [])]
        if method == "GET":
            visible = [
                record for record in records if self.can_manage or bool(record.get("shared", True))
            ]
            visible.sort(key=lambda record: int(record.get("lastOpened") or 0), reverse=True)
            self.send_json(
                HTTPStatus.OK,
                {
                    "books": [
                        public_audiobook_record(record, self.can_manage) for record in visible
                    ],
                    "canManage": self.can_manage,
                },
            )
            return
        if method == "POST":
            self.require_manage()
            payload = self.read_json()
            raw_path = str(payload.get("path") or "").strip()
            if not raw_path:
                raise ValueError("请输入小说正文目录路径")
            record = upsert_audiobook_record(
                records,
                raw_path,
                title=str(payload.get("title") or ""),
                shared=bool(payload.get("shared", True)),
            )
            config["books"] = records
            save_audiobook_config(config)
            self.send_json(
                HTTPStatus.CREATED,
                {"book": public_audiobook_record(record, True)},
            )
            return
        self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})

    def handle_audiobook_item(self, method: str, book_id: str) -> None:
        config = load_audiobook_config()
        record = next(
            (normalize_audiobook_record(item) for item in config.get("books", []) if item.get("id") == book_id),
            None,
        )
        if record is None:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "有声书不存在"})
            return
        if method == "GET":
            self.require_audiobook_access(record)
            self.send_json(
                HTTPStatus.OK,
                {"book": public_audiobook_record(record, self.can_manage)},
            )
            return
        if method == "PATCH":
            self.require_manage()
            payload = self.read_json()
            if "title" in payload:
                record["title"] = clean_filename(str(payload["title"]))
            if "shared" in payload:
                record["shared"] = bool(payload["shared"])
            record["lastOpened"] = now_ms()
            for index, item in enumerate(config.get("books", [])):
                if item.get("id") == book_id:
                    config["books"][index] = record
                    break
            save_audiobook_config(config)
            self.send_json(HTTPStatus.OK, {"book": public_audiobook_record(record, True)})
            return
        if method == "DELETE":
            self.require_manage()
            config["books"] = [
                item for item in config.get("books", []) if item.get("id") != book_id
            ]
            save_audiobook_config(config)
            self.send_json(HTTPStatus.OK, {"ok": True})
            return
        self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})

    def get_accessible_audiobook(self, book_id: str) -> tuple[dict, Path]:
        config = load_audiobook_config()
        record = next(
            (normalize_audiobook_record(item) for item in config.get("books", []) if item.get("id") == book_id),
            None,
        )
        if record is None:
            raise FileNotFoundError("有声书不存在")
        self.require_audiobook_access(record)
        root = safe_audiobook_root(record)
        if root is None:
            raise FileNotFoundError("小说目录不可读取")
        return record, root

    def get_audiobook_chapter(self, book_id: str, chapter_id: str) -> tuple[dict, dict, Path]:
        record, root = self.get_accessible_audiobook(book_id)
        chapter = next(
            (item for item in scan_audiobook_chapters(root) if item["id"] == chapter_id),
            None,
        )
        if chapter is None:
            raise FileNotFoundError("章节不存在")
        return record, chapter, root

    def handle_audiobook_chapters(self, method: str, book_id: str) -> None:
        if method != "GET":
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return
        record, root = self.get_accessible_audiobook(book_id)
        chapters = scan_audiobook_chapters(root)
        record["lastOpened"] = now_ms()
        self.send_json(
            HTTPStatus.OK,
            {
                "book": public_audiobook_record(record, self.can_manage),
                "chapters": [public_chapter(chapter) for chapter in chapters],
            },
        )

    def handle_audiobook_chapter(self, method: str, book_id: str, chapter_id: str) -> None:
        if method != "GET":
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return
        _record, chapter, _root = self.get_audiobook_chapter(book_id, chapter_id)
        payload = public_chapter(chapter)
        payload["text"] = chapter["_text"]
        self.send_json(HTTPStatus.OK, {"chapter": payload})

    def handle_audiobook_synthesis(
        self,
        method: str,
        book_id: str,
        chapter_id: str,
        job_id: str = "",
    ) -> None:
        if method not in {"GET", "POST"}:
            self.send_json(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "方法不支持"})
            return
        _record, chapter, _root = self.get_audiobook_chapter(book_id, chapter_id)
        if method == "GET":
            if not job_id:
                raise ValueError("缺少语音合成任务编号")
            job = tts_synthesis_queue.get(job_id, book_id, chapter_id)
            if job is None:
                raise FileNotFoundError("语音合成任务不存在或服务已重启")
            self.send_synthesis_job(HTTPStatus.OK, book_id, chapter_id, job)
            return

        payload = self.read_json()
        capabilities = tts_capabilities()
        engine = str(payload.get("engine") or capabilities.get("defaultEngine") or "")
        voice = str(payload.get("voice") or capabilities.get("defaultVoice") or "")
        try:
            rate = min(
                1.5,
                max(
                    0.7,
                    float(payload.get("rate") or capabilities.get("defaultRate") or 1),
                ),
            )
        except (TypeError, ValueError):
            raise ValueError("朗读速度无效")
        job = tts_synthesis_queue.enqueue(
            book_id,
            chapter,
            engine,
            voice,
            rate,
            force=bool(payload.get("force", False)),
        )
        status = HTTPStatus.OK if job["status"] == "ready" else HTTPStatus.ACCEPTED
        job.update({"engine": engine, "voice": voice, "rate": rate})
        self.send_synthesis_job(status, book_id, chapter_id, job)

    def send_synthesis_job(
        self,
        status: int,
        book_id: str,
        chapter_id: str,
        job: dict,
    ) -> None:
        payload = dict(job)
        filename = str(payload.pop("filename", "") or "")
        if filename and payload.get("status") == "ready":
            payload["audioUrl"] = (
                f"/api/audiobooks/{book_id}/chapters/{chapter_id}/audio?"
                f"{urlencode({'file': filename})}"
            )
        self.send_json(
            status,
            payload,
        )

    def handle_audiobook_audio(
        self,
        book_id: str,
        chapter_id: str,
        filename: str,
        head_only: bool = False,
    ) -> None:
        self.get_audiobook_chapter(book_id, chapter_id)
        if not filename or Path(filename).name != filename:
            raise ValueError("音频缓存路径无效")
        path = AUDIOBOOK_CACHE_DIR / book_id / filename
        expected_suffix = f"-{chapter_id}{path.suffix}"
        if not filename.endswith(expected_suffix) or path.suffix.lower() not in {".mp3", ".m4a", ".wav"}:
            raise PermissionError("音频缓存路径无效")
        if not path.is_file():
            raise FileNotFoundError("章节音频尚未生成")
        self.stream_file(path, head_only=head_only)

    def require_audiobook_access(self, record: dict) -> None:
        if not self.can_manage and not bool(record.get("shared", True)):
            raise PermissionError("该有声书未共享")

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
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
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
