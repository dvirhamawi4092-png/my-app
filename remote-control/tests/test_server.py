"""Run with: python -m unittest discover -s tests   (works on any OS)"""
import asyncio
import ctypes
import io
import sys
import time
import unittest
from pathlib import Path

from aiohttp import WSMsgType, WSServerHandshakeError
from aiohttp.test_utils import TestClient, TestServer
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import desktop as desktop_module  # noqa: E402
import server  # noqa: E402


class FakeDesktop:
    def __init__(self):
        self.calls, self.pos, self.color, self.fail = [], (100, 100), 0, False
        self.screens = [(0, 0, 1600, 900), (1600, 0, 800, 600)]

    def monitors(self):
        return list(self.screens)

    def grab(self, rect):
        if self.fail:
            raise OSError("locked")
        return Image.new("RGB", rect[2:], (self.color, 0, 0))

    def cursor(self):
        return self.pos

    def move_to(self, x, y):
        self.pos = (x, y)

    def button(self, name, down):
        if name not in desktop_module.BUTTONS:
            raise KeyError(name)
        self.calls.append(("button", name, down))

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda *args: self.calls.append((name, *args))


class ServerTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.desktop = FakeDesktop()
        self.client = TestClient(TestServer(server.create_app(server.new_config("good-pass"), self.desktop)))
        await self.client.start_server()
        self.origin = {"Origin": str(self.client.make_url("/")).rstrip("/")}

    async def asyncTearDown(self):
        await self.client.close()

    async def login(self, password="good-pass"):
        return (await self.client.post("/api/login", json={"password": password})).status

    async def open(self):
        self.assertEqual(await self.login(), 200)
        return await self.client.ws_connect("/ws", headers=self.origin)

    async def until(self, ws, check):
        async with asyncio.timeout(5):
            while True:
                m = await ws.receive()
                if m.type == WSMsgType.BINARY:
                    await ws.send_json({"t": "ack"})  # as the phone does
                if check(m):
                    return m

    async def settle(self, ws):
        """Everything sent before this has been handled once the monitor switches."""
        await ws.send_json({"t": "monitor"})
        await self.until(ws, lambda m: m.type == WSMsgType.TEXT and m.json()["t"] == "info" and m.json()["monitor"] == 1)

    async def test_requires_login_and_same_origin(self):
        with self.assertRaises(WSServerHandshakeError) as caught:
            await self.client.ws_connect("/ws", headers=self.origin)
        self.assertEqual(caught.exception.status, 401)
        await self.login()
        for headers in ({}, {"Origin": "https://evil.example"}):
            with self.assertRaises(WSServerHandshakeError) as caught:
                await self.client.ws_connect("/ws", headers=headers)
            self.assertEqual(caught.exception.status, 403)

    async def test_lockout_applies_even_to_the_right_password(self):
        for _ in range(5):
            self.assertEqual(await self.login("bad"), 401)
        self.assertEqual(await self.login(), 429)

    async def test_malformed_login(self):
        for body in ([], {}, {"password": 5}):
            self.assertEqual((await self.client.post("/api/login", json=body)).status, 400)

    def test_tokens(self):
        config = server.new_config("x")
        token = server.make_token(config)
        self.assertTrue(server.valid_token(config, token))
        self.assertFalse(server.valid_token(server.new_config("x"), token))
        old = int(time.time()) - 1
        self.assertFalse(server.valid_token(config, f"{old}.{server.sign(config, old)}"))
        for bad in (None, "", ".", "1.", "²." + "a" * 64, token + "x", token.replace(".", ".é")):
            self.assertFalse(server.valid_token(config, bad))

    async def test_frames_flow_control_and_unchanged_screen(self):
        ws = await self.open()
        frames = []

        async def reader():
            async for m in ws:
                if m.type == WSMsgType.BINARY:
                    frames.append(m.data)
        task = asyncio.create_task(reader())
        await asyncio.sleep(0.5)
        self.assertEqual(len(frames), 1)  # a still screen is sent once
        self.assertEqual(Image.open(io.BytesIO(frames[0])).size, (1280, 720))
        for color in range(50, 250, 50):
            self.desktop.color = color
            await asyncio.sleep(0.2)
        self.assertEqual(len(frames), server.MAX_IN_FLIGHT)  # waits for acks
        await ws.send_json({"t": "ack"})
        await asyncio.sleep(0.3)
        self.assertEqual(len(frames), server.MAX_IN_FLIGHT + 1)
        task.cancel()

    async def test_input(self):
        ws = await self.open()
        for m in ({"t": "move", "dx": 10.6, "dy": -5}, {"t": "move", "dx": 0.6, "dy": 0},
                  {"t": "click", "b": "right"}, {"t": "scroll", "dx": 0, "dy": 99999},
                  {"t": "key", "k": "c", "mods": ["ctrl"]}, {"t": "text", "back": 1, "s": "שלום"},
                  {"t": "nonsense"}, {"no": "type"}, [], {"t": "click", "b": "bogus"}, {"t": "move", "dx": 1e999, "dy": 0}):
            await ws.send_json(m)
        await ws.send_str("not json")
        await asyncio.sleep(0.2)
        self.assertEqual(self.desktop.pos, (111, 95))
        await self.settle(ws)
        self.assertEqual([c for c in self.desktop.calls if c[0] != "keep_awake"], [
            ("button", "right", True), ("button", "right", False), ("scroll", 0, 2400),
            ("press", "c", ["ctrl"]), ("press", "backspace"), ("type_text", "שלום")])
        self.assertEqual(self.desktop.pos, (2000, 300))

    async def test_drag_is_released_on_disconnect(self):
        ws = await self.open()
        await ws.send_json({"t": "button", "b": "left", "down": True})
        await self.settle(ws)
        await ws.close()
        await asyncio.sleep(0.3)
        self.assertIn(("button", "left", False), self.desktop.calls)
        self.assertEqual(self.desktop.calls[-1], ("keep_awake", False))

    async def test_second_phone_replaces_first(self):
        first = await self.open()
        second = await self.open()
        await self.until(first, lambda m: m.type == WSMsgType.CLOSE and m.data == 4000)
        await self.until(second, lambda m: m.type == WSMsgType.BINARY)
        self.assertNotEqual(self.desktop.calls[-1], ("keep_awake", False))

    async def test_locked_screen_recovers(self):
        ws = await self.open()
        await self.until(ws, lambda m: m.type == WSMsgType.BINARY)
        self.desktop.fail = True
        await self.until(ws, lambda m: m.type == WSMsgType.TEXT and m.json()["t"] == "blocked")
        self.desktop.fail = False
        await self.until(ws, lambda m: m.type == WSMsgType.TEXT and m.json()["t"] == "unblocked")
        await self.until(ws, lambda m: m.type == WSMsgType.BINARY)

    async def test_unplugged_monitor(self):
        ws = await self.open()
        await self.settle(ws)
        self.desktop.screens = self.desktop.screens[:1]
        info = await self.until(ws, lambda m: m.type == WSMsgType.TEXT and m.json()["t"] == "info")
        self.assertEqual((info.json()["monitor"], info.json()["monitors"]), (0, 1))


class KeyTest(unittest.TestCase):
    def test_struct_size_matches_windows(self):
        self.assertEqual(ctypes.sizeof(desktop_module.INPUT), 40 if ctypes.sizeof(ctypes.c_void_p) == 8 else 28)

    def test_key_mapping(self):
        for key, vk in {"c": 0x43, "C": 0x43, "ב": 0x43, "ז": 0x5A, "5": 0x35, "esc": 0x1B, "f12": 0x7B, "/": 0xBF, "€": None}.items():
            self.assertEqual(desktop_module.key_to_vk(key), vk, key)


if __name__ == "__main__":
    unittest.main()
