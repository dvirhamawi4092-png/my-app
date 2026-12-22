"""Windows desktop access: screen capture, mouse and keyboard injection."""
import ctypes
import sys
import threading

from PIL import Image

# Explicit widths (not wintypes) so the struct layout is identical everywhere.
DWORD, LONG, WORD = ctypes.c_uint32, ctypes.c_int32, ctypes.c_uint16
ULONG_PTR = ctypes.c_size_t


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [("dx", LONG), ("dy", LONG), ("mouseData", DWORD),
                ("dwFlags", DWORD), ("time", DWORD), ("dwExtraInfo", ULONG_PTR)]


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [("wVk", WORD), ("wScan", WORD), ("dwFlags", DWORD),
                ("time", DWORD), ("dwExtraInfo", ULONG_PTR)]


class _UNION(ctypes.Union):
    _fields_ = [("mi", MOUSEINPUT), ("ki", KEYBDINPUT)]


class INPUT(ctypes.Structure):
    _anonymous_ = ("u",)
    _fields_ = [("type", DWORD), ("u", _UNION)]


class POINT(ctypes.Structure):
    _fields_ = [("x", LONG), ("y", LONG)]


MOVE, ABSOLUTE, VIRTUALDESK = 0x0001, 0x8000, 0x4000
WHEEL, HWHEEL = 0x0800, 0x1000
BUTTONS = {"left": (0x0002, 0x0004), "right": (0x0008, 0x0010), "middle": (0x0020, 0x0040)}
KEY_EXTENDED, KEY_UP, KEY_UNICODE = 0x0001, 0x0002, 0x0004

MODIFIERS = {"ctrl": 0x11, "alt": 0x12, "shift": 0x10, "win": 0x5B}
KEYS = {
    "esc": 0x1B, "tab": 0x09, "enter": 0x0D, "backspace": 0x08, "space": 0x20,
    "delete": 0x2E, "insert": 0x2D, "home": 0x24, "end": 0x23,
    "pageup": 0x21, "pagedown": 0x22,
    "left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28,
    **{f"f{i}": 0x6F + i for i in range(1, 13)},
}
EXTENDED = {0x5B, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28}
PUNCTUATION = {";": 0xBA, "=": 0xBB, "+": 0xBB, ",": 0xBC, "-": 0xBD, ".": 0xBE,
               "/": 0xBF, "`": 0xC0, "[": 0xDB, "\\": 0xDC, "]": 0xDD, "'": 0xDE, " ": 0x20}
# Ctrl+<Hebrew letter> must act as the Latin key in the same place.
HEBREW = {"ק": "e", "ר": "r", "א": "t", "ט": "y", "ו": "u", "ן": "i", "ם": "o", "פ": "p",
          "ש": "a", "ד": "s", "ג": "d", "כ": "f", "ע": "g", "י": "h", "ח": "j", "ל": "k",
          "ך": "l", "ף": ";", "ז": "z", "ס": "x", "ב": "c", "ה": "v", "נ": "b", "מ": "n",
          "צ": "m", "ת": ",", "ץ": "."}


def key_to_vk(key):
    """Map a key name or a single typed character to a virtual-key code."""
    key = key if key in KEYS else key.lower()
    if key in KEYS:
        return KEYS[key]
    key = HEBREW.get(key, key)
    if len(key) == 1 and key.isascii() and key.isalnum():
        return ord(key.upper())
    return PUNCTUATION.get(key)


class WindowsDesktop:
    def __init__(self):
        if sys.platform != "win32":
            raise RuntimeError("The server must run on Windows")
        self.user32 = ctypes.WinDLL("user32", use_last_error=True)
        self.kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self.user32.SendInput.argtypes = [ctypes.c_uint, ctypes.POINTER(INPUT), ctypes.c_int]
        # Real pixels rather than scaled ones; must happen before any capture.
        try:
            self.user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
            self.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        except AttributeError:
            self.user32.SetProcessDPIAware()
        self._local = threading.local()

    # --- screen ---------------------------------------------------------
    def _mss(self):
        if not hasattr(self._local, "sct"):
            import mss
            self._local.sct = mss.mss()
        return self._local.sct

    def _drop_mss(self):
        sct = self._local.__dict__.pop("sct", None)
        if sct:
            try:
                sct.close()
            except Exception:
                pass

    def monitors(self):
        """Current monitors as (left, top, width, height), re-read every call."""
        self._drop_mss()  # mss caches the list; displays may have changed
        return [(m["left"], m["top"], m["width"], m["height"]) for m in self._mss().monitors[1:]]

    def grab(self, rect):
        left, top, width, height = rect
        try:
            shot = self._mss().grab({"left": left, "top": top, "width": width, "height": height})
        except Exception:
            self._drop_mss()
            raise
        return Image.frombytes("RGB", shot.size, shot.bgra, "raw", "BGRX")

    # --- input ----------------------------------------------------------
    def _send(self, inputs):
        for i in range(0, len(inputs), 100):
            chunk = inputs[i:i + 100]
            array = (INPUT * len(chunk))(*chunk)
            self.user32.SendInput(len(chunk), array, ctypes.sizeof(INPUT))

    def _mouse(self, flags, dx=0, dy=0, data=0):
        self._send([INPUT(type=0, mi=MOUSEINPUT(dx, dy, data & 0xFFFFFFFF, flags, 0, 0))])

    def cursor(self):
        point = POINT()
        if not self.user32.GetCursorPos(ctypes.byref(point)):
            return None  # lock screen / UAC prompt
        return point.x, point.y

    def move_to(self, x, y):
        left, top, width, height = (self.user32.GetSystemMetrics(i) for i in (76, 77, 78, 79))
        # Aim at the pixel centre so Windows' truncation returns the same pixel.
        nx = int((x - left + 0.5) * 65536 / max(width, 1))
        ny = int((y - top + 0.5) * 65536 / max(height, 1))
        self._mouse(MOVE | ABSOLUTE | VIRTUALDESK, nx, ny)

    def button(self, name, down):
        self._mouse(BUTTONS[name][0 if down else 1])

    def scroll(self, dx, dy):
        if dy:
            self._mouse(WHEEL, data=dy)
        if dx:
            self._mouse(HWHEEL, data=dx)

    def _key(self, vk, up=False):
        flags = (KEY_EXTENDED if vk in EXTENDED else 0) | (KEY_UP if up else 0)
        scan = self.user32.MapVirtualKeyW(vk, 0)
        return INPUT(type=1, ki=KEYBDINPUT(vk, scan, flags, 0, 0))

    def press(self, key, modifiers=()):
        mods = [MODIFIERS[m] for m in modifiers if m in MODIFIERS]
        vk = MODIFIERS.get(key) or key_to_vk(key)
        if vk is None:
            return
        self._send([self._key(m) for m in mods] + [self._key(vk), self._key(vk, True)]
                   + [self._key(m, True) for m in reversed(mods)])

    def type_text(self, text):
        """Type any language, regardless of the PC's active keyboard layout."""
        inputs = []
        for char in text.replace("\r\n", "\n"):
            if char in "\n\t":
                vk = KEYS["enter" if char == "\n" else "tab"]
                inputs += [self._key(vk), self._key(vk, True)]
                continue
            data = char.encode("utf-16-le")
            units = [int.from_bytes(data[i:i + 2], "little") for i in range(0, len(data), 2)]
            for flags in (KEY_UNICODE, KEY_UNICODE | KEY_UP):
                inputs += [INPUT(type=1, ki=KEYBDINPUT(0, u, flags, 0, 0)) for u in units]
        self._send(inputs)

    def keep_awake(self, on):
        # ES_CONTINUOUS, plus ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED while connected
        self.kernel32.SetThreadExecutionState(ctypes.c_uint32(0x80000003 if on else 0x80000000))
