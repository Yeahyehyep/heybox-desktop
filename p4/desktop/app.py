# -*- coding: utf-8 -*-
"""盒 · 大黑盒桌面客户端（无边框 · 可缩放 · 官方图标）。

启动：
    python p4/desktop/app.py
    python p4/desktop/app.py --debug
    python p4/desktop/app.py --framed      # 退回系统标题栏
"""
import os
import sys
import json
import time
import ctypes
import socket
import threading
import argparse
from http.server import ThreadingHTTPServer

FROZEN = bool(getattr(sys, "frozen", False))
# 打包成单文件 exe 后：代码/静态资源在临时解包目录，配置和缓存放 exe 旁边（可写、可保留）
if FROZEN:
    RES = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(sys.executable)))
    DATA = os.path.dirname(os.path.abspath(sys.executable))
    CLIENT = os.path.join(RES, "client")
    ICON = os.path.join(RES, "icon", "heybox.ico")
    os.environ.setdefault("XHH_HOME", CLIENT)
    os.environ.setdefault("XHH_DATA", DATA)
    # xhh 包以数据形式随包释放到 RES/xhh，运行时加进搜索路径
    if RES not in sys.path:
        sys.path.insert(0, RES)
    BASE = DATA
    P4 = DATA
    ROOT = DATA
else:
    BASE = os.path.dirname(os.path.abspath(__file__))
    P4 = os.path.dirname(BASE)
    ROOT = os.path.dirname(P4)
    CLIENT = os.path.join(P4, "client")
    ICON = os.path.join(BASE, "icon", "heybox.ico")
    DATA = CLIENT
sys.path.insert(0, CLIENT)
sys.path.insert(0, os.path.join(ROOT, "p1"))

try:
    import webview
except ImportError:
    print("缺少 pywebview，请执行:  pip install pywebview")
    sys.exit(1)

import server as backend  # noqa: E402

APP_NAME = "大黑盒"
CONFIG_CANDIDATES = ([os.path.join(DATA, "config.json"), os.path.join(CLIENT, "config.json")]
                     if FROZEN else
                     [os.path.join(BASE, "config.json"), os.path.join(CLIENT, "config.json")])

# Win32 常量
GWL_STYLE = -16
WS_THICKFRAME = 0x00040000
WS_MAXIMIZEBOX = 0x00010000
WS_MINIMIZEBOX = 0x00020000
WS_CAPTION = 0x00C00000
WS_SYSMENU = 0x00080000
WM_SETICON = 0x0080
ICON_SMALL, ICON_BIG = 0, 1
IMAGE_ICON = 1
LR_LOADFROMFILE = 0x00000010
LR_DEFAULTSIZE = 0x00000040
# DWM 窗口属性（Win11）
DWMWA_USE_IMMERSIVE_DARK_MODE = 20
DWMWA_BORDER_COLOR = 34
DWMWA_CAPTION_COLOR = 35


def load_cfg():
    cfg = {}
    for p in CONFIG_CANDIDATES:
        if os.path.exists(p):
            try:
                cfg = json.load(open(p, encoding="utf-8"))
                cfg["_from"] = p
                break
            except Exception as e:
                print("配置解析失败:", p, e)
    cookie = os.environ.get("XHH_COOKIE") or cfg.get("cookie") or ""
    uid = os.environ.get("XHH_UID") or cfg.get("heybox_id") or ""
    return {"cookie": cookie, "heybox_id": str(uid), "src": cfg.get("_from", "环境变量")}


def free_port(start=8765, tries=40):
    for i in range(tries):
        p = start + i
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(0.25)
            if s.connect_ex(("127.0.0.1", p)) != 0:
                return p
    raise RuntimeError("找不到可用端口")


def start_api(port):
    srv = backend.make_server("127.0.0.1", port)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, name="xhh-api", daemon=True).start()
    return srv


def wait_ready(port, timeout=10.0):
    import urllib.request
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/status", timeout=1.5) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def default_size():
    """按屏幕比例算默认窗口尺寸（既看得全，又不占满）"""
    try:
        u = ctypes.windll.user32
        sw, sh = u.GetSystemMetrics(0), u.GetSystemMetrics(1)
        w = max(1080, min(int(sw * 0.74), 1400))
        h = max(700, min(int(sh * 0.82), 940))
        return w, h
    except Exception:
        return 1280, 840


class WindowApi:
    """暴露给 JS 的 window.pywebview.api。

    注意：字段必须以下划线开头。pywebview 生成 JS 对象时会 dir() 遍历本类
    所有公开属性并递归进去，而 pywebview 的 Window 对象 -> .native -> .NET
    AccessibilityObject 会一路递归到 RecursionError，且在后台线程里反复重试，
    把 GIL 和 CPU 吃满，表现就是窗口能开、但 HTTP 接口全超时。
    """

    def __init__(self):
        self._win = None

    def bind(self, win):
        self._win = win

    def get_pos(self):
        """窗口左上角的屏幕坐标，供前端实现「阈值拖动」。"""
        try:
            if self._win:
                return [int(self._win.x), int(self._win.y)]
        except Exception:
            pass
        return [0, 0]

    def move_to(self, x, y):
        """把窗口移到指定屏幕坐标。前端拖动时每帧调用。"""
        try:
            if self._win:
                self._win.move(int(x), int(y))
        except Exception:
            pass
        return True

    def start_drag(self):
        """由前端在导航栏按下左键时调用：把这次按下交给系统的窗口拖动循环。
        只在顶栏触发，其它区域按住左键不会移动窗口。"""
        try:
            import ctypes
            hwnd = find_hwnd()
            if hwnd:
                ctypes.windll.user32.ReleaseCapture()
                ctypes.windll.user32.SendMessageW(hwnd, 0x00A1, 2, 0)  # WM_NCLBUTTONDOWN / HTCAPTION
        except Exception:
            pass
        return True

    def minimize(self):
        try:
            self._win.minimize()
        except Exception:
            pass
        return True

    def toggle_max(self):
        try:
            if self._win.state == webview.WindowState.MAXIMIZED:
                self._win.restore()
                return False
            self._win.maximize()
            return True
        except Exception:
            return False

    def close(self):
        try:
            self._win.destroy()
        except Exception:
            pass
        return True

    def is_maxed(self):
        try:
            return self._win.state == webview.WindowState.MAXIMIZED
        except Exception:
            return False

    def save_config(self, cookie, heybox_id):
        path = CONFIG_CANDIDATES[0]
        try:
            data = {}
            if os.path.exists(path):
                data = json.load(open(path, encoding="utf-8"))
            data["cookie"] = cookie
            data["heybox_id"] = str(heybox_id)
            json.dump(data, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
            backend.CONFIG["cookie"] = cookie
            backend.CONFIG["heybox_id"] = str(heybox_id)
            return True
        except Exception as e:
            print("写配置失败:", e)
            return False


class _RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


def get_work_area():
    """取主显示器工作区 (left, top, right, bottom)，不含任务栏。

    注意：只在启动阶段取一次并缓存。运行中再查 SystemParametersInfoW
    有可能返回不可靠的值（实测第二次拿到的可用高度是 940 而不是 1392）。
    """
    try:
        u = ctypes.windll.user32
        r = _RECT()
        if not u.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0):
            return None
        return (r.left, r.top, r.right, r.bottom)
    except Exception:
        return None


def center_in(wa, w, h):
    """在工作区里居中 (w, h)，返回 (x, y)。"""
    if not wa:
        return None, None
    l, t, r, b = wa
    return l + max(0, ((r - l) - w) // 2), t + max(0, ((b - t) - h) // 2)


def find_hwnd(title=APP_NAME, visible_only=True):
    """只找本进程的可见顶层窗口。

    按标题 FindWindowW 会撞上同名僵尸窗口，decorate/DWM 就作用到一个看不见的
    窗口上，真正的主窗口既没图标也没边框。
    """
    u = ctypes.windll.user32
    mypid = os.getpid()
    picked = []
    fallback = []
    EnumProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

    def cb(h2, _l):
        pid = ctypes.c_ulong()
        u.GetWindowThreadProcessId(h2, ctypes.byref(pid))
        if pid.value != mypid:
            return True
        if visible_only and not u.IsWindowVisible(h2):
            return True
        buf = ctypes.create_unicode_buffer(256)
        u.GetWindowTextW(h2, buf, 256)
        if not buf.value:
            return True
        fallback.append(h2)          # 按进程兜底：标题对不上也能认到主窗口
        if title in buf.value:
            picked.append(h2)
        return True

    try:
        u.EnumWindows(EnumProc(cb), 0)
    except Exception:
        pass
    if picked:
        return picked[0]
    # 标题对不上时（例如程序改过名）退回到「本进程第一个可见顶层窗口」，
    # 否则 decorate / DWM / 图标全部作用不到真正的窗口上。
    if fallback:
        return fallback[0]
    return u.FindWindowW(None, title) or 0


WM_NCCALCSIZE = 0x0083
GWLP_WNDPROC = -4
_LRESULT = ctypes.c_longlong
_WNDPROC = ctypes.WINFUNCTYPE(_LRESULT, ctypes.c_void_p, ctypes.c_uint,
                              ctypes.c_ulonglong, ctypes.c_longlong)
_wndproc = {"new": None, "old": 0}


def _install_nc_calc(hwnd):
    """子类化窗口过程，把 WM_NCCALCSIZE 的客户区返还成整个窗口。

    返回 0 表示"非客户区高度为 0"——标题栏和边框不绘制，
    WebView2 的内容铺满整窗。样式位保持不变，所以 DWM 动画不受影响。
    """
    if _wndproc["new"] is not None:
        return
    u = ctypes.windll.user32
    # 必须显式声明原型：窗口过程指针是 64 位，ctypes 默认按 int 转换会溢出
    u.CallWindowProcW.restype = _LRESULT
    u.CallWindowProcW.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint,
                                  ctypes.c_ulonglong, ctypes.c_longlong]
    u.SetWindowLongPtrW.restype = ctypes.c_void_p
    u.SetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]

    WM_NCHITTEST = 0x0084
    HTCLIENT = 1
    HTCAPTION = 2

    class _PT(ctypes.Structure):
        _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

    class _RC(ctypes.Structure):
        _fields_ = [("l", ctypes.c_long), ("t", ctypes.c_long),
                    ("r", ctypes.c_long), ("b", ctypes.c_long)]

    # ctypes 默认按 c_int 传参，64 位下指针会被截断，ScreenToClient / GetClientRect
    # 写不进结构体，客户区尺寸恒为 0 —— 必须显式声明原型。
    u.ScreenToClient.argtypes = [ctypes.c_void_p, ctypes.POINTER(_PT)]
    u.ScreenToClient.restype = ctypes.c_int
    u.GetClientRect.argtypes = [ctypes.c_void_p, ctypes.POINTER(_RC)]
    u.GetClientRect.restype = ctypes.c_int
    try:
        u.GetDpiForWindow.argtypes = [ctypes.c_void_p]
        u.GetDpiForWindow.restype = ctypes.c_uint
    except Exception:
        pass

    def _unused_log(msg):
        try:
            with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "hittest.log"), "a", encoding="utf-8") as f:
                f.write(msg + "\n")
        except Exception:
            pass

    def handler(h, msg, wp, lp):
        if msg == WM_NCCALCSIZE and wp:
            return 0
        return u.CallWindowProcW(_wndproc["old"], h, msg, wp, lp)

    proc = _WNDPROC(handler)
    old = u.SetWindowLongPtrW(hwnd, GWLP_WNDPROC, ctypes.cast(proc, ctypes.c_void_p))
    _wndproc["new"] = proc          # 必须留引用，否则回调被 GC 后窗口就崩了
    _wndproc["old"] = ctypes.c_void_p(old) if old else None
    u.SetWindowPos(hwnd, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0020)


def decorate(hwnd):
    """无边框窗口补上标准样式 + 设置官方图标。

    关键：**必须让窗口挂着 WS_CAPTION / WS_SYSMENU / WS_MINIMIZEBOX**。
    Windows 判断"这个窗口要不要播 DWM 动画"是看窗口样式，不是看实际外观。
    无框窗口（WS_POPUP）缺这些位，系统直接跳过最小化/最大化动画——
    这就是之前怎么调 ShowWindow 都没动画的原因。

    标题栏本身用 WM_NCCALCSIZE 返回 0 抹掉：告诉系统"客户区就是整个窗口"，
    于是标题栏和边框都不画，但样式还是标准窗口，动画照播。
    """
    if not hwnd:
        return
    u = ctypes.windll.user32
    try:
        style = u.GetWindowLongW(hwnd, GWL_STYLE)
        style |= (WS_CAPTION | WS_SYSMENU | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)
        u.SetWindowLongW(hwnd, GWL_STYLE, style)
        u.SetWindowPos(hwnd, 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0020)
        print("标准样式已应用 style=0x%08X" % style)
    except Exception as e:
        print("设置窗口样式失败:", e)

    try:
        _install_nc_calc(hwnd)
        print("客户区已铺满（NCCALCSIZE）")
    except Exception as e:
        print("NCCALCSIZE 子类化失败:", e)
    # 2) 深色边框（去掉 frameless + THICKFRAME 后系统画的浅色 1px 边）
    try:
        dwm = ctypes.windll.dwmapi
        dark = ctypes.c_int(1)
        dwm.DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ctypes.byref(dark), 4)
        border = ctypes.c_int(0x001B1916)   # COLORREF 0x00BBGGRR
        dwm.DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ctypes.byref(border), 4)
        caption = ctypes.c_int(0x00151713)
        dwm.DwmSetWindowAttribute(hwnd, DWMWA_CAPTION_COLOR, ctypes.byref(caption), 4)
        print("深色边框已应用")
    except Exception as e:
        print("DWM 设置失败:", e)

    # 3) 设置图标
    if os.path.exists(ICON):
        for which, size in ((ICON_SMALL, 16), (ICON_BIG, 32)):
            hicon = u.LoadImageW(None, ICON, IMAGE_ICON, size, size, LR_LOADFROMFILE)
            if hicon:
                u.SendMessageW(hwnd, WM_SETICON, which, hicon)
        print("窗口图标已设置")


def apply_dwm(hwnd, mode="dark"):
    """DWM 外观：去掉 1px 边框线和窗口阴影，标题栏颜色随主题。

    DWMWA_COLOR_NONE(0xFFFFFFFE) 告诉 DWM「这条边框别画」——之前设成背景色
    只是把线染成相近的颜色，在高 DPI 下仍能看出一点深边。
    窗口阴影用 DWMWA_NCRENDERING_POLICY=DWMNCRP_DISABLED 关掉。
    """
    try:
        dwm = ctypes.windll.dwmapi
        dark = mode != "light"
        v = ctypes.c_int(1 if dark else 0)
        dwm.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(v), 4)

        # 34: DWMWA_BORDER_COLOR —— 0xFFFFFFFE = DWMWA_COLOR_NONE（不画边框）
        none_border = ctypes.c_int(0xFFFFFFFE)
        dwm.DwmSetWindowAttribute(hwnd, 34, ctypes.byref(none_border), 4)

        caption = ctypes.c_int(0x00171513 if dark else 0x00F7F4F4)
        dwm.DwmSetWindowAttribute(hwnd, 35, ctypes.byref(caption), 4)

        # 2: DWMWA_NCRENDERING_POLICY = DWMNCRP_DISABLED
        # 关掉非客户区渲染，DWM 就不会在窗口边缘合成那圈投影，
        # 否则右侧会留一条从边缘往里扩散的灰色渐变。
        ncr = ctypes.c_int(1)
        dwm.DwmSetWindowAttribute(hwnd, 2, ctypes.byref(ncr), 4)
    except Exception:
        pass


def check_deps():
    """启动自检：缺依赖时直接弹窗说清楚，别让用户对着 HTTP 500 猜"""
    need = (("webview", "pywebview"), ("qrcode", "qrcode"), ("PIL", "pillow"))
    missing = []
    for mod, pkg in need:
        try:
            __import__(mod)
        except Exception:
            missing.append(pkg)
    if not missing:
        return
    msg = ("缺少依赖：" + "、".join(missing) +
           "\n\n安装：\n    pip install -r requirements.txt")
    print(msg)
    try:
        ctypes.windll.user32.MessageBoxW(0, msg, APP_NAME + " · 依赖缺失", 0x10)
    except Exception:
        pass
    sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description="大黑盒桌面客户端")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--debug", action="store_true")
    ap.add_argument("--framed", action="store_true")
    ap.add_argument("--theme", default="", help="dark|light，仅调试用")
    ap.add_argument("--width", type=int, default=0)
    ap.add_argument("--height", type=int, default=0)
    args = ap.parse_args()

    check_deps()

    cfg = load_cfg()
    backend.CONFIG["cookie"] = cfg["cookie"]
    backend.CONFIG["heybox_id"] = cfg["heybox_id"]

    port = args.port or free_port()
    srv = start_api(port)
    if not wait_ready(port):
        print("API 服务启动失败")
        srv.shutdown()
        return

    dw, dh = default_size()
    w = args.width or dw
    h = args.height or dh

    api = WindowApi()
    print(f"{APP_NAME}  |  http://127.0.0.1:{port}  |  {'已登录 ' + cfg['heybox_id'] if cfg['cookie'] else '未登录'}")
    print(f"窗口 {w}x{h}（屏幕自适应）| {'系统标题栏' if args.framed else '无边框 + 可缩放'}")

    work_area = get_work_area()
    pos_x, pos_y = center_in(work_area, w, h)

    # hidden=True：先把窗口建出来但不显示。
    # 否则用户会先看到一个「没有无边框样式」的窗口，1.6 秒后 decorate()
    # 再改样式触发重绘 —— 那一下就是启动时的「闪」。
    window = webview.create_window(
        APP_NAME,
        url=f"http://127.0.0.1:{port}/" + (f"?theme={args.theme}" if args.theme else ""),
        width=w, height=h, min_size=(960, 620),
        resizable=True,
        background_color="#15171b",
        frameless=not args.framed,
        easy_drag=False,
        text_select=True,
        js_api=api,
        hidden=True,
        x=pos_x, y=pos_y,
    )
    api.bind(window)
    backend.WINDOW = api

    if not args.framed:
        def post():
            # 窗口是隐藏创建的，句柄一样能拿到（visible_only=False）。
            # 装饰完再 show，用户第一眼看到的就是没有标题栏、没有边框的样子。
            h = 0
            for _ in range(120):
                h = find_hwnd(visible_only=False)
                if h:
                    break
                time.sleep(0.03)
            if h:
                decorate(h)
            else:
                print("警告：没拿到窗口句柄，跳过装饰")
            # 稍等一帧，让 WebView2 把首屏画完，避免显示瞬间露白
            time.sleep(0.35)
            try:
                window.show()
            except Exception as e:
                print("window.show() 失败:", e)
            # 兜底：某些情况下 pywebview 的 show 在 GUI 线程外调用不生效，
            # 直接走 Win32 ShowWindow，保证窗口一定出现。
            time.sleep(0.2)
            try:
                u = ctypes.windll.user32
                if h and not (u.GetWindowLongW(h, -16) & 0x10000000):
                    u.ShowWindow(h, 5)          # SW_SHOW
                    u.SetForegroundWindow(h)
                    print("已用 ShowWindow 兜底显示")
                # 显示之后按工作区再校一次居中（show/ShowWindow 可能把窗口挪回默认位置）
                # 按窗口「实际」尺寸重算：传给 pywebview 的 1400x940 和最终
                # 外框尺寸（1384x901）不一样，直接用请求值会偏一点点。
                rr = _RECT()
                u.GetWindowRect(h, ctypes.byref(rr))
                aw, ah = rr.right - rr.left, rr.bottom - rr.top
                cx, cy = center_in(work_area, aw, ah)
                if cx is not None:
                    SWP_NOSIZE, SWP_NOZORDER, SWP_NOACTIVATE = 0x0001, 0x0004, 0x0010
                    u.SetWindowPos(h, 0, cx, cy, 0, 0,
                                   SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
            except Exception as e:
                print("兜底显示失败:", e)

        # 主题变化时在独立线程里应用 DWM 颜色（HTTP 线程碰 Win32 会卡死）
        def theme_watcher():
            time.sleep(3)
            last = None
            while True:
                try:
                    mode = backend.THEME_MODE
                    if mode != last:
                        h = find_hwnd()
                        if h:
                            apply_dwm(h, mode)
                        last = mode
                except Exception:
                    pass
                time.sleep(1.0)
        threading.Thread(target=theme_watcher, daemon=True).start()

    try:
        # func 会在 GUI 初始化完成后执行（在独立线程里），
        # 这是 pywebview 里唯一能可靠 show() 隐藏窗口的时机。
        if not args.framed:
            webview.start(post, debug=args.debug, private_mode=False)
        else:
            webview.start(debug=args.debug, private_mode=False)
    finally:
        try:
            srv.shutdown()
        except Exception:
            pass
        print("已退出")
        # 关键：清理整棵进程树。否则 WebView2 子进程会残留，
        # 反复启动后任务管理器里会堆十几个 msedgewebview2，内存越滚越大
        try:
            import subprocess
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(os.getpid())],
                           capture_output=True, creationflags=0x08000000)
        except Exception:
            pass
        os._exit(0)


def _init_log():
    """pythonw 启动时 sys.stdout 是 None，任何 print 都会炸。

    注意：真正的修复在 run.bat——必须用 python.exe 并把输出重定向到文件。
    只在 pythonw 下（stdout 为 None）才在这里兜底，避免覆盖 run.bat 的重定向。
    """
    if sys.stdout is not None:
        return
    try:
        f = open(os.path.join(BASE, "app.log"), "a", encoding="utf-8", buffering=1)
        sys.stdout = f
        sys.stderr = f
    except Exception:
        pass


if __name__ == "__main__":
    _init_log()
    main()
