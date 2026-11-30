#!/usr/bin/env python3
"""Local static server + floor-plan recognition API.

Standard library only. Recognition is delegated to the deterministic fprec CLI.
"""
from __future__ import annotations

import argparse
import base64
import binascii
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from typing import Sequence
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

try:
    from plan_convert import convert_fprec_to_plan
except ImportError:  # `python3 -m server.app`
    from .plan_convert import convert_fprec_to_plan

PROJECT_ROOT = os.path.realpath(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
# 默认识别器放在项目同级目录，也可用环境变量或 --fprec-root 覆盖
DEFAULT_FPREC_ROOT = os.path.realpath(os.environ.get(
    "MUSEROOM_FPREC_ROOT", os.path.join(os.path.dirname(PROJECT_ROOT), "floor-plan")))
MAX_BODY_BYTES = 40 * 1024 * 1024
CLI_TIMEOUT_S = 240
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"}
MIME_EXTENSIONS = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
    "image/bmp": ".bmp", "image/tiff": ".tif",
}
DATA_URL_RE = re.compile(r"^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$", re.DOTALL | re.IGNORECASE)


def _resolve_python(fprec_root: str, explicit: str | None) -> str:
    if explicit:
        return os.path.abspath(os.path.expanduser(explicit))
    for name in ("python", "python3"):
        candidate = os.path.join(fprec_root, ".venv", "bin", name)
        if os.path.isfile(candidate) and os.access(candidate, os.X_OK):
            return candidate
    return shutil.which("python3") or sys.executable


def _extension(filename: str, content_type: str) -> str:
    ext = os.path.splitext(os.path.basename(filename or ""))[1].lower()
    if ext in IMAGE_EXTENSIONS:
        return ext
    return MIME_EXTENSIONS.get((content_type or "").split(";")[0].strip().lower(), ".png")


def _parse_multipart(content_type: str, body: bytes) -> tuple[bytes, str, str]:
    message = BytesParser(policy=email_policy).parsebytes(
        b"Content-Type: " + content_type.encode("latin-1", "ignore")
        + b"\r\nMIME-Version: 1.0\r\n\r\n" + body)
    if not message.is_multipart():
        raise ValueError("multipart/form-data 格式无效")
    for part in message.iter_parts():
        if part.get_param("name", header="content-disposition") != "image":
            continue
        payload = part.get_payload(decode=True)
        if not isinstance(payload, bytes):
            payload = b""
        return payload, part.get_filename() or "image", part.get_content_type()
    raise ValueError("multipart/form-data 中缺少 image 字段")


def _parse_json_image(body: bytes) -> tuple[bytes, str, str]:
    try:
        value = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("JSON 请求体解析失败") from exc
    if not isinstance(value, dict) or not isinstance(value.get("image"), str):
        raise ValueError("JSON 请求需要 image 字段（base64 data URL）")
    raw = value["image"].strip()
    match = DATA_URL_RE.match(raw)
    content_type = match.group(1) if match else ""
    encoded = match.group(2) if match else raw
    try:
        payload = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("image 字段不是合法的 base64 数据") from exc
    return payload, "image" + _extension("", content_type), content_type or "image/png"


class RecognitionHandler(BaseHTTPRequestHandler):
    server_version = "MuseroomRecognition/1.0"
    protocol_version = "HTTP/1.1"

    # ------------------------------------------------------------------ #
    # Response helpers
    # ------------------------------------------------------------------ #
    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Expose-Headers", "Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")

    def _send(self, status: int, body: bytes, content_type: str,
              cache_control: str | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        if cache_control:
            self.send_header("Cache-Control", cache_control)
        self._cors()
        self.end_headers()
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8", "no-store")

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": message[:300]})

    def log_message(self, fmt: str, *args) -> None:
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    # ------------------------------------------------------------------ #
    # Routing
    # ------------------------------------------------------------------ #
    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path == "/api/health":
            self._health()
        elif path.startswith("/api/"):
            self._error(404, "接口不存在")
        else:
            self._static(path)

    def do_HEAD(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path == "/api/health":
            self._health()
        elif path.startswith("/api/"):
            self._error(404, "接口不存在")
        else:
            self._static(path)

    def do_POST(self) -> None:  # noqa: N802
        path = urlsplit(self.path).path
        if path == "/api/recognize":
            self._recognize()
        else:
            self._error(404, "接口不存在")

    def _health(self) -> None:
        root = self.server.fprec_root  # type: ignore[attr-defined]
        python = self.server.python_path  # type: ignore[attr-defined]
        self._json(200, {
            "ok": True,
            "service": "museroom-fprec",
            "fprecRoot": root,
            "fprecAvailable": os.path.isfile(os.path.join(root, "fprec", "cli.py")),
            "python": python,
        })

    def _static(self, path: str) -> None:
        try:
            relative = unquote(path).replace("\\", "/").lstrip("/")
        except Exception:
            relative = ""
        if "\0" in relative:
            self._error(403, "禁止访问该路径")
            return
        target = os.path.realpath(os.path.join(PROJECT_ROOT, relative or "index.html"))
        try:
            inside = os.path.commonpath([PROJECT_ROOT, target]) == PROJECT_ROOT
        except ValueError:
            inside = False
        if not inside:
            self._error(403, "禁止访问该路径")
            return
        if os.path.isdir(target):
            target = os.path.join(target, "index.html")
        if not os.path.isfile(target):
            self._error(404, "文件不存在")
            return
        try:
            with open(target, "rb") as fh:
                body = fh.read()
        except OSError:
            self._error(404, "文件不存在")
            return
        content_type, _ = mimetypes.guess_type(target)
        if not content_type:
            content_type = "application/octet-stream"
        if content_type.startswith("text/") or content_type in (
                "application/javascript", "application/json"):
            content_type += "; charset=utf-8"
        self._send(200, body, content_type)

    # ------------------------------------------------------------------ #
    # Recognition
    # ------------------------------------------------------------------ #
    def _read_body(self) -> bytes | None:
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            self._error(411, "需要 Content-Length")
            return None
        try:
            length = int(raw_length)
        except ValueError:
            self._error(400, "Content-Length 无效")
            return None
        if length < 0 or length > MAX_BODY_BYTES:
            self._error(413, "请求体过大（上限 %dMB）" % (MAX_BODY_BYTES // (1024 * 1024)))
            return None
        return self.rfile.read(length)

    def _recognize(self) -> None:
        body = self._read_body()
        if body is None:
            return
        content_type = self.headers.get("Content-Type", "")
        try:
            if content_type.lower().startswith("multipart/form-data"):
                image_bytes, filename, image_type = _parse_multipart(content_type, body)
            elif content_type.lower().startswith("application/json"):
                image_bytes, filename, image_type = _parse_json_image(body)
            else:
                self._error(415, "请使用 multipart/form-data 或 application/json")
                return
            if not image_bytes:
                raise ValueError("image 字段为空")
            if len(image_bytes) > MAX_BODY_BYTES:
                raise ValueError("图片过大")
        except ValueError as exc:
            self._error(400, str(exc))
            return

        fprec_root = self.server.fprec_root  # type: ignore[attr-defined]
        python = self.server.python_path  # type: ignore[attr-defined]
        if not os.path.isfile(os.path.join(fprec_root, "fprec", "cli.py")):
            self._error(500, "fprec 项目不存在：%s" % fprec_root)
            return

        temp_dir = tempfile.mkdtemp(prefix="museroom-rec-")
        started = time.time()
        try:
            suffix = _extension(filename, image_type)
            image_path = os.path.join(temp_dir, "upload" + suffix)
            with open(image_path, "wb") as fh:
                fh.write(image_bytes)
            stem = os.path.splitext(os.path.basename(image_path))[0]
            command = [python, "-m", "fprec.cli", image_path,
                       "-o", temp_dir, "--json-only"]
            print("[recognize] %s (%d bytes), cmd=%s" %
                  (os.path.basename(filename), len(image_bytes), " ".join(command)),
                  file=sys.stderr, flush=True)
            env = dict(os.environ, PYTHONIOENCODING="utf-8")
            try:
                proc = subprocess.run(
                    command, cwd=fprec_root, env=env,
                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    timeout=CLI_TIMEOUT_S, check=False)
            except subprocess.TimeoutExpired as exc:
                print("[recognize] timeout after %ds" % CLI_TIMEOUT_S, file=sys.stderr)
                self._error(504, "识别超时（%d 秒）" % CLI_TIMEOUT_S)
                return
            if proc.stdout:
                sys.stderr.write(proc.stdout.decode("utf-8", "replace"))
            if proc.stderr:
                sys.stderr.write(proc.stderr.decode("utf-8", "replace"))
            if proc.returncode != 0:
                detail = proc.stderr.decode("utf-8", "replace").strip().splitlines()
                message = detail[-1][:180] if detail else "fprec 识别失败"
                self._error(500, "识别失败：%s" % message)
                return

            result_path = os.path.join(temp_dir, stem + ".json")
            if not os.path.isfile(result_path):
                self._error(500, "识别结果缺失")
                return
            with open(result_path, "r", encoding="utf-8") as fh:
                raw_plan = json.load(fh)
            plan = convert_fprec_to_plan(raw_plan, name=os.path.splitext(
                os.path.basename(filename))[0] or None)
            elapsed = time.time() - started
            print("[recognize] done in %.1fs: walls=%d rooms=%d openings=%d furniture=%d" %
                  (elapsed, len(plan["walls"]), len(plan["rooms"]),
                   len(plan["openings"]), len(plan["furniture"])),
                  file=sys.stderr, flush=True)
            self._json(200, {
                "ok": True,
                "plan": plan,
                "stats": {
                    "walls": len(plan["walls"]),
                    "rooms": len(plan["rooms"]),
                    "openings": len(plan["openings"]),
                    "furniture": len(plan["furniture"]),
                    "elapsed": round(elapsed, 3),
                },
            })
        except Exception as exc:  # never expose a traceback to the client
            traceback.print_exc(file=sys.stderr)
            self._error(500, "识别服务内部错误：%s" % type(exc).__name__)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)


class RecognitionServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    fprec_root: str = DEFAULT_FPREC_ROOT
    python_path: str = sys.executable


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Museroom static + recognition server")
    parser.add_argument("--host", default="127.0.0.1", help="bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8765, help="bind port (default: 8765)")
    parser.add_argument("--fprec-root", default=DEFAULT_FPREC_ROOT,
                        help="fprec repository root")
    parser.add_argument("--venv-python", default=None,
                        help="python executable used to run fprec (default: auto-detect)")
    args = parser.parse_args(argv)

    root = os.path.abspath(os.path.expanduser(args.fprec_root))
    python = _resolve_python(root, args.venv_python)
    server = RecognitionServer((args.host, args.port), RecognitionHandler)
    server.fprec_root = root
    server.python_path = python
    print("Serving %s at http://%s:%d" % (PROJECT_ROOT, args.host, args.port),
          file=sys.stderr)
    print("fprec root: %s (available=%s), python: %s" %
          (root, os.path.isfile(os.path.join(root, "fprec", "cli.py")), python),
          file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
