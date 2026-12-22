"""Remote control server: streams this PC's screen to a phone and relays input.

It listens on localhost only. Tailscale ("tailscale serve") publishes it over
HTTPS to the owner's own devices, and a password is required on top of that.
"""
import argparse
import asyncio
import concurrent.futures
import hashlib
import hmac
import io
import json
import logging
import logging.handlers
import os
import secrets
import socket
import time
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import WSMsgType, web
from PIL import Image

log = logging.getLogger("remote")
STATIC = Path(__file__).resolve().parent / "static"
PORT = 8765
COOKIE = "rc_session"
SESSION_SECONDS = 30 * 24 * 3600
QUALITY = {"low": (960, 45), "mid": (1280, 60), "sharp": (1920, 80)}  # max width, JPEG quality
FRAME_INTERVAL = 1 / 20
MAX_IN_FLIGHT = 2  # frames sent but not yet drawn by the phone


# --- password and sessions ------------------------------------------------
def config_path():
    base = os.environ.get("LOCALAPPDATA") or Path.home() / ".config"
    return Path(base) / "RemoteControl" / "config.json"


def hash_password(password, salt):
    return hashlib.scrypt(password.encode(), salt=salt, n=2 ** 14, r=8, p=1).hex()


def new_config(password):
    salt = secrets.token_bytes(16)
    # A new secret also signs out every device.
    return {"salt": salt.hex(), "hash": hash_password(password, salt), "secret": secrets.token_hex(32)}


def generate_password():
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alikes
    return "-".join("".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(3))


def save_new_password(path):
    password = generate_password()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(new_config(password)))
    return password


def sign(config, expires):
    return hmac.new(config["secret"].encode(), str(expires).encode(), "sha256").hexdigest()


def make_token(config):
    expires = int(time.time()) + SESSION_SECONDS
    return f"{expires}.{sign(config, expires)}"


def valid_token(config, token):
    expires, _, signature = (token or "").partition(".")
    if not (expires.isascii() and expires.isdigit() and signature.isascii()):
        return False
    return hmac.compare_digest(signature, sign(config, expires)) and int(expires) > time.time()


# --- one connected phone --------------------------------------------------
class Session:
    def __init__(self, ws, desktop):
        self.ws, self.desktop = ws, desktop
        # Screen capture handles belong to one thread, so give it its own.
        self.pool = concurrent.futures.ThreadPoolExecutor(1)
        self.monitors, self.monitor = [], 0
        self.quality = "mid"
        self.slots = asyncio.Semaphore(MAX_IN_FLIGHT)
        self.in_flight = 0
        self.force = True
        self.held = set()
        self.rest_x = self.rest_y = 0.0

    @property
    def rect(self):
        return self.monitors[self.monitor]

    def in_thread(self, fn, *args):
        return asyncio.get_running_loop().run_in_executor(self.pool, fn, *args)

    async def refresh_monitors(self):
        monitors = await self.in_thread(self.desktop.monitors)
        if monitors and monitors != self.monitors:
            self.monitors = monitors
            self.monitor = min(self.monitor, len(monitors) - 1)
            await self.send_info()

    async def send_info(self):
        _, _, width, height = self.rect
        self.force = True
        await self.ws.send_json({"t": "info", "name": socket.gethostname(), "w": width, "h": height,
                                 "monitor": self.monitor, "monitors": len(self.monitors)})

    async def run(self):
        while not self.monitors:
            try:
                await self.refresh_monitors()
            except Exception:
                log.exception("cannot list monitors")
            if not self.monitors:
                await self.ws.send_json({"t": "blocked"})
                await asyncio.sleep(2)
        tasks = [asyncio.create_task(c) for c in (self.stream(), self.track_cursor())]
        try:
            await self.receive()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    def close(self):
        for name in list(self.held):
            self.desktop.button(name, False)
        self.held.clear()
        self.pool.shutdown(wait=False)

    def capture(self, rect, quality, previous):
        """Return (digest, jpeg); jpeg is None when nothing changed."""
        image = self.desktop.grab(rect)
        digest = hashlib.blake2b(image.tobytes(), digest_size=16).digest()
        if digest == previous:
            return digest, None
        max_width, jpeg_quality = QUALITY[quality]
        if image.width > max_width:
            size = (max_width, round(image.height * max_width / image.width))
            image = image.resize(size, Image.Resampling.BILINEAR)
        out = io.BytesIO()
        image.save(out, "JPEG", quality=jpeg_quality, subsampling=0 if quality == "sharp" else 2)
        return digest, out.getvalue()

    async def stream(self):
        previous, blocked, checked = None, False, time.monotonic()
        while True:
            started = time.monotonic()
            await self.slots.acquire()
            sent = False
            try:
                if started - checked > 3:
                    checked = started
                    await self.refresh_monitors()
                if self.force:
                    self.force, previous = False, None
                previous, jpeg = await self.in_thread(self.capture, self.rect, self.quality, previous)
                if blocked:
                    blocked = False
                    await self.ws.send_json({"t": "unblocked"})
                if jpeg:
                    sent = True
                    self.in_flight += 1
                    await self.ws.send_bytes(jpeg)
            except (ConnectionError, RuntimeError) as error:
                if self.ws.closed:
                    return
                log.warning("stream: %s", error)
                await asyncio.sleep(1)
            except Exception as error:  # Windows refuses capture while locked / during UAC
                previous = None
                if not blocked:
                    blocked = True
                    log.warning("capture blocked: %s", error)
                    await self.ws.send_json({"t": "blocked"})
                await asyncio.sleep(1)
            finally:
                if not sent:
                    self.slots.release()
            await asyncio.sleep(max(0.0, FRAME_INTERVAL - (time.monotonic() - started)))

    async def track_cursor(self):
        last = None
        while not self.ws.closed:
            position = self.desktop.cursor()
            if position:
                left, top, _, _ = self.rect
                current = (position[0] - left, position[1] - top, self.monitor)
                if current != last:
                    last = current
                    await self.ws.send_json({"t": "cursor", "x": current[0], "y": current[1]})
            await asyncio.sleep(1 / 40)

    async def receive(self):
        async for message in self.ws:
            if message.type != WSMsgType.TEXT:
                continue
            try:
                await self.handle(json.loads(message.data))
            except (ValueError, KeyError, TypeError, AttributeError, OverflowError) as error:
                log.warning("bad message: %r", error)

    async def handle(self, m):
        kind, desktop = m["t"], self.desktop
        if kind == "ack":
            if self.in_flight:
                self.in_flight -= 1
                self.slots.release()
        elif kind == "move":
            position = desktop.cursor()
            if position:
                left, top, width, height = self.rect
                # Carry sub-pixel remainders so slow movements are not lost.
                fx, fy = float(m["dx"]) + self.rest_x, float(m["dy"]) + self.rest_y
                dx, dy = int(fx), int(fy)
                self.rest_x, self.rest_y = fx - dx, fy - dy
                desktop.move_to(min(max(position[0] + dx, left), left + width - 1),
                                min(max(position[1] + dy, top), top + height - 1))
        elif kind == "click":
            desktop.button(m["b"], True)
            desktop.button(m["b"], False)
            self.held.discard(m["b"])
        elif kind == "button":
            desktop.button(m["b"], bool(m["down"]))
            (self.held.add if m["down"] else self.held.discard)(m["b"])
        elif kind == "scroll":
            desktop.scroll(max(-2400, min(2400, int(m["dx"]))), max(-2400, min(2400, int(m["dy"]))))
        elif kind == "key":
            desktop.press(str(m["k"]), [str(x) for x in m.get("mods", [])])
        elif kind == "text":
            for _ in range(min(int(m.get("back", 0)), 1000)):
                desktop.press("backspace")
            desktop.type_text(str(m.get("s", "")))
        elif kind == "quality" and m["v"] in QUALITY:
            self.quality, self.force = m["v"], True
        elif kind == "monitor":
            self.monitor = (self.monitor + 1) % len(self.monitors)
            left, top, width, height = self.rect
            desktop.move_to(left + width // 2, top + height // 2)
            await self.send_info()


# --- HTTP -----------------------------------------------------------------
def create_app(config, desktop):
    login_lock = asyncio.Lock()
    state = {"session": None, "failures": 0, "locked_until": 0.0}

    def signed_in(request):
        return valid_token(config, request.cookies.get(COOKIE))

    async def index(_request):
        return web.FileResponse(STATIC / "index.html")

    async def me(request):
        return web.json_response({"ok": signed_in(request)})

    async def login(request):
        try:
            password = (await request.json())["password"].strip().lower()
        except (ValueError, KeyError, TypeError, AttributeError):
            raise web.HTTPBadRequest()
        async with login_lock:  # one guess at a time
            wait = state["locked_until"] - time.monotonic()
            if wait > 0:
                return web.json_response({"wait": int(wait) + 1}, status=429)
            digest = await asyncio.to_thread(hash_password, password, bytes.fromhex(config["salt"]))
            if not hmac.compare_digest(digest, config["hash"]):
                state["failures"] += 1
                if state["failures"] >= 5:
                    state["locked_until"] = time.monotonic() + min(900, 30 * 2 ** min(state["failures"] - 5, 5))
                log.warning("failed login #%d", state["failures"])
                return web.json_response({}, status=401)
            state["failures"] = 0
        response = web.json_response({"ok": True})
        response.set_cookie(COOKIE, make_token(config), max_age=SESSION_SECONDS, httponly=True, samesite="Strict",
                            secure=request.headers.get("X-Forwarded-Proto") == "https")
        return response

    async def socket_handler(request):
        if not signed_in(request):
            raise web.HTTPUnauthorized()
        # Other websites must not be able to open a control channel.
        if urlsplit(request.headers.get("Origin", "")).netloc != request.host:
            raise web.HTTPForbidden()
        ws = web.WebSocketResponse(heartbeat=15, max_msg_size=256 * 1024, compress=False)
        await ws.prepare(request)
        previous = state["session"]
        session = state["session"] = Session(ws, desktop)
        if previous:
            await previous.ws.close(code=4000, message=b"replaced")
        log.info("phone connected")
        desktop.keep_awake(True)
        try:
            await session.run()
        except (ConnectionError, RuntimeError) as error:
            log.info("connection ended: %s", error)
        finally:
            session.close()
            if state["session"] is session:
                state["session"] = None
                desktop.keep_awake(False)
            log.info("phone disconnected")
        return ws

    @web.middleware
    async def headers(request, handler):
        response = await handler(request)
        if not response.prepared:
            response.headers.update({
                "Cache-Control": "no-cache", "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'"})
        return response

    app = web.Application(middlewares=[headers])
    app.add_routes([web.get("/", index), web.get("/api/me", me), web.post("/api/login", login),
                    web.get("/ws", socket_handler), web.static("/static", STATIC)])
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--new-password", action="store_true", help="create a new password, print it and exit")
    args = parser.parse_args()
    path = config_path()
    if args.new_password:
        print(save_new_password(path))
        return
    if not path.exists():
        raise SystemExit("No password yet. Run: python server.py --new-password")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=[
        logging.handlers.RotatingFileHandler(path.with_name("server.log"), maxBytes=500_000, backupCount=1,
                                             encoding="utf-8")])
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    from desktop import WindowsDesktop
    try:
        config = json.loads(path.read_text())
        desktop = WindowsDesktop()

        async def factory():
            return create_app(config, desktop)

        log.info("listening on 127.0.0.1:%d", args.port)
        web.run_app(factory(), host="127.0.0.1", port=args.port, print=None)
    except Exception:
        log.exception("server stopped")
        raise


if __name__ == "__main__":
    main()
