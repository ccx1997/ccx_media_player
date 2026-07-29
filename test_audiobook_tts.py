import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import server


def chapter(chapter_id: str, path: str, content_hash: str) -> dict:
    return {
        "id": chapter_id,
        "path": path,
        "title": Path(path).stem,
        "contentHash": content_hash,
        "_ttsText": "测试正文。",
    }


class AudiobookCacheTests(unittest.TestCase):
    def test_default_tts_rate_is_normal_speed(self) -> None:
        self.assertEqual(server.tts_capabilities()["defaultRate"], 1.0)

    def test_cache_filename_corresponds_to_source_filename(self) -> None:
        item = chapter(
            "0123456789abcdef",
            "第一部/第1章-开始.md",
            "fedcba9876543210",
        )
        target = server.audiobook_cache_path(
            "book",
            item,
            "edge",
            "zh-CN-XiaoxiaoNeural",
            1.0,
        )
        self.assertEqual(
            target.name,
            (
                "第一部__第1章-开始__edge-Xiaoxiao-1.00x__"
                "fedcba9876543210-0123456789abcdef.mp3"
            ),
        )

    def test_queue_deduplicates_and_runs_jobs_serially(self) -> None:
        gate = threading.Event()
        execution_order: list[str] = []
        first = chapter("1111111111111111", "第1章.md", "aaaaaaaaaaaaaaaa")
        second = chapter("2222222222222222", "第2章.md", "bbbbbbbbbbbbbbbb")

        with tempfile.TemporaryDirectory() as temp_dir:
            cache_root = Path(temp_dir)

            def fake_synthesize(book_id, item, engine, voice, rate, force=False):
                execution_order.append(item["id"])
                gate.wait(timeout=2)
                target = server.audiobook_cache_path(book_id, item, engine, voice, rate)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(b"audio")
                return target

            with (
                patch.object(server, "AUDIOBOOK_CACHE_DIR", cache_root),
                patch.object(server, "synthesize_audiobook_chapter", side_effect=fake_synthesize),
            ):
                synthesis_queue = server.TtsSynthesisQueue()
                first_job = synthesis_queue.enqueue(
                    "book", first, "edge", "zh-CN-XiaoxiaoNeural", 1.0
                )
                duplicate = synthesis_queue.enqueue(
                    "book", first, "edge", "zh-CN-XiaoxiaoNeural", 1.0
                )
                deadline = time.time() + 1
                while time.time() < deadline:
                    first_status = synthesis_queue.get(
                        first_job["jobId"], "book", first["id"]
                    )
                    if first_status and first_status["status"] == "running":
                        break
                    time.sleep(0.01)
                second_job = synthesis_queue.enqueue(
                    "book", second, "edge", "zh-CN-XiaoxiaoNeural", 1.0
                )

                self.assertEqual(first_job["jobId"], duplicate["jobId"])
                self.assertNotEqual(first_job["jobId"], second_job["jobId"])
                self.assertEqual(second_job["queuePosition"], 2)
                gate.set()

                deadline = time.time() + 3
                while time.time() < deadline:
                    first_status = synthesis_queue.get(
                        first_job["jobId"], "book", first["id"]
                    )
                    second_status = synthesis_queue.get(
                        second_job["jobId"], "book", second["id"]
                    )
                    if (
                        first_status
                        and second_status
                        and first_status["status"] == "ready"
                        and second_status["status"] == "ready"
                    ):
                        break
                    time.sleep(0.02)

                self.assertEqual(first_status["status"], "ready")
                self.assertEqual(second_status["status"], "ready")
                self.assertEqual(execution_order, [first["id"], second["id"]])


if __name__ == "__main__":
    unittest.main()
