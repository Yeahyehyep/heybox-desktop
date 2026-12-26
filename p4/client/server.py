# -*- coding: utf-8 -*-
"""小黑盒只读客户端 —— 本地 Web 服务（Python 标准库，无第三方依赖）。

启动：
    python p4/client/server.py              # 默认 http://127.0.0.1:8765
    python p4/client/server.py --port 9000

配置（二选一）：
    config.json:  {"cookie": "...", "heybox_id": "...", "port": 8765}
    环境变量:      XHH_COOKIE / XHH_UID / XHH_PORT

未配置 Cookie 时：信息流/话题/游戏/用户等只读接口仍可用，帖子详情会提示需要登录。
"""
import os
import sys
import json
import time
import datetime
import gzip
import base64
import hmac
import hashlib
import ctypes
import threading
from concurrent.futures import ThreadPoolExecutor
import urllib.parse
import urllib.request
import urllib.error
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# PyInstaller 打包后静态资源在临时解包目录，由 app.py 通过 XHH_HOME 指定；
# 直接跑源码时仍就是 p4/client。
BASE = os.environ.get("XHH_HOME") or os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))              # heybox-github-repos
sys.path.insert(0, os.path.join(ROOT, "p1"))
from xhh import XhhClient  # noqa: E402
from xhh import get_hkey as _get_hkey, gen_nonce as _gen_nonce  # noqa: E402
import random as _random  # noqa: E402
STATIC = os.path.join(BASE, "static")


def load_config():
    cfg = {"cookie": "", "heybox_id": "", "port": 8765, "host": "127.0.0.1",
           "pc_cookie": ""}
    p = os.path.join(BASE, "config.json")
    if os.path.exists(p):
        try:
            cfg.update(json.load(open(p, encoding="utf-8")))
        except Exception as e:
            print("config.json 解析失败:", e)
    cfg["cookie"] = os.environ.get("XHH_COOKIE", cfg.get("cookie", ""))
    cfg["heybox_id"] = os.environ.get("XHH_UID", cfg.get("heybox_id", ""))
    cfg["port"] = int(os.environ.get("XHH_PORT", cfg.get("port", 8765)))
    return cfg




# libapp.so 里挖出来的浏览上报专用 RSA 公钥（1024 位）
_VIEW_RSA_PUB = (
    "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDZgjVwAiKTjZ55nG+mW6r3TSU4"
    "ECvNYqDMIS/bhCj2QaH5GI/KZb2TBp+CBvUj9SLFnmJQ0kzHzHoGZCQ88VevCffF7"
    "JePGF9cmKQqotlfTKbV4oxV5iLz7JSG6b/Vg7AXtrTolNtWsa8HiB0tI0YClYaQl"
    "OXm4UxLeSxQwSFETwIDAQAB")
_VIEW_IV = b"abcdefghijklmnop"
_VIEW_ALPHA = "abcdefghijklmnopqrstuvwxyz0123456789"


def _view_encrypt(obj):
    """复刻 com.max.hbcommon.utils.f.h(obj, true)：
       GZIP -> AES/CBC/PKCS7(随机16字符key, 固定IV) -> Base64 = data
       同 key 经 RSA/ECB/PKCS1 -> Base64 = key
       sid = MD5(key+time) + MD5(data)"""
    import gzip
    from Crypto.Cipher import AES, PKCS1_v1_5
    from Crypto.PublicKey import RSA
    from Crypto.Util.Padding import pad
    raw = gzip.compress(json.dumps(obj, ensure_ascii=False,
                                   separators=(",", ":")).encode())
    aes_key = "".join(_random.choice(_VIEW_ALPHA) for _ in range(16))
    data = base64.b64encode(
        AES.new(aes_key.encode(), AES.MODE_CBC, _VIEW_IV).encrypt(pad(raw, 16))).decode()
    pub = RSA.import_key(base64.b64decode(_VIEW_RSA_PUB))
    key = base64.b64encode(PKCS1_v1_5.new(pub).encrypt(aes_key.encode())).decode()
    stamp = str(int(time.time()))
    sid = (hashlib.md5((key + stamp).encode()).hexdigest()
           + hashlib.md5(data.encode()).hexdigest())
    return {"data": data, "key": key, "sid": sid}, stamp


def report_view(c, link_id, duration_ms=8000):
    """上报一次浏览，云端历史才会有记录。"""
    body, stamp = _view_encrypt({
        "disappear": [],
        "duration": [{
            "id": str(link_id),
            "duration": max(1, int(duration_ms / 1000)),
            "duration_ms": int(duration_ms),
            "type": "link",
            "time": int(time.time()),
            "h_src": "",
        }],
        "shows": [],
    })
    body["time_"] = stamp
    # 该接口在 data.xiaoheihe.cn（不是 api.），必须单独发
    from xhh.routes import BASE_PARAMS
    q = dict(BASE_PARAMS)
    q["heybox_id"] = c.heybox_id
    q["device_id"] = c.device_id
    q.update(c.sign("/bbs/app/link/view/time"))
    q["time_"] = stamp
    import secrets as _secrets
    q["_rnd"] = "16:" + base64.urlsafe_b64encode(
        _secrets.token_bytes(46)).decode().rstrip("=")
    url = ("https://data.xiaoheihe.cn/bbs/app/link/view/time?"
           + urllib.parse.urlencode(q))
    payload = urllib.parse.urlencode(
        {"data": body["data"], "key": body["key"], "sid": body["sid"]}).encode()
    headers = {"User-Agent": c.ua, "Referer": "https://www.xiaoheihe.cn/",
               "Content-Type": "application/x-www-form-urlencoded"}
    if c.cookie:
        headers["Cookie"] = c.cookie
    req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode())


# 列表接口里前端完全用不到的字段，返回前统一裁掉。
# 实测单条 13.3KB 里有 7.2KB 是这些，10 条就能省 70KB+。
# 现在只裁确认不用的；list_content_tags / positions / share_url / link_tag
# 已经接到卡片上（内容角标、IP 属地、分享、文章/视频标记），不再裁。
_LIST_DROP = ("bottom_rich_text", "feedback", "feedback_config")


def _slim_links(links):
    """裁掉列表用不到的字段（保留 h_src 等上报用字段）。"""
    if not links:
        return links
    out = []
    for l in links:
        if not isinstance(l, dict):
            out.append(l); continue
        out.append({k: v for k, v in l.items() if k not in _LIST_DROP})
    return out


def _parse_official_protocol(p):
    """官方消息的 protocol 是 heybox://{json}，分两类：
       openLink   → link.linkid，跳帖子
       openWindow → webview.url，开 H5"""
    if not p or not isinstance(p, str):
        return {}
    body = p.replace("heybox://", "", 1)
    try:
        o = json.loads(body)
    except Exception:
        return {}
    t = o.get("protocol_type") or ""
    if t == "openLink":
        return {"linkid": (o.get("link") or {}).get("linkid") or "", "weburl": ""}
    if t == "openWindow":
        return {"linkid": "", "weburl": (o.get("webview") or {}).get("url") or ""}
    return {}


def _jump_of_system_msg(m):
    """系统通知按 obj_type 决定跳转：
       link     → obj_id 是 linkid，进帖子
       maxjia   → obj_content 是活动页 URL
       game_cmt → obj_id 是 appid，进游戏页
       其它     → 纯文本，不可点"""
    ot = str(m.get("obj_type") or "")
    oid = str(m.get("obj_id") or "")
    if ot == "link" and oid and oid != "0":
        return {"linkid": oid, "weburl": ""}
    if ot == "maxjia":
        u = str(m.get("obj_content") or "").strip()
        return {"linkid": "", "weburl": u if u.startswith("http") else ""}
    if ot == "game_cmt" and oid:
        return {"linkid": "", "weburl": "https://www.xiaoheihe.cn/search/?q=" + oid}
    return {"linkid": "", "weburl": ""}


def _pick_thumb(link):
    """帖子封面：thumbs/imgs 常常是 null，图片实际在 text 富文本数组里。"""
    for key in ("thumb", "video_thumb", "pic", "share_pic"):
        v = link.get(key)
        if isinstance(v, str) and v.strip():
            return v.strip()
    for key in ("thumbs", "imgs"):
        arr_ = link.get(key)
        if isinstance(arr_, list):
            for u in arr_:
                if isinstance(u, str) and u.strip():
                    return u.strip()
    # text 有时是 JSON 字符串（不是数组），必须先解析
    raw = link.get("text")
    segs = []
    if isinstance(raw, str):
        try:
            segs = json.loads(raw)
        except Exception:
            segs = []
    elif isinstance(raw, list):
        segs = raw
    if isinstance(segs, list):
        for seg in segs:
            if isinstance(seg, dict) and str(seg.get("type")) in ("img", "image"):
                u = seg.get("url") or ""
                if isinstance(u, str) and u.strip():
                    return u.strip()
    return ""


def _cos_authorization(cred, method, path, headers, start, end):
    """腾讯云 COS 的 SHA1 签名。"""
    key_time = "%d;%d" % (start, end)
    canon = {k.lower(): str(v) for k, v in headers.items()}
    names = sorted(canon)
    header_text = "&".join(
        urllib.parse.quote(k, safe="-_.~") + "=" + urllib.parse.quote(canon[k], safe="-_.~")
        for k in names)
    http_string = "%s\n%s\n\n%s\n" % (method.lower(), path, header_text)
    sign_key = hmac.new(cred["tmpSecretKey"].encode(), key_time.encode(), hashlib.sha1).hexdigest()
    to_sign = "sha1\n%s\n%s\n" % (key_time, hashlib.sha1(http_string.encode()).hexdigest())
    sig = hmac.new(sign_key.encode(), to_sign.encode(), hashlib.sha1).hexdigest()
    return ("q-sign-algorithm=sha1&q-ak=%s&q-sign-time=%s&q-key-time=%s"
            "&q-header-list=%s&q-url-param-list=&q-signature=%s"
            % (cred["tmpSecretId"], key_time, key_time, ";".join(names), sig))


def upload_image(c, data, filename, mime):
    """三段式上传到小黑盒 COS，返回可插入评论的 url。"""
    import io
    try:
        from PIL import Image
        with Image.open(io.BytesIO(data)) as im:
            width, height = im.size
    except Exception:
        width, height = 0, 0
    info = {"name": filename, "mimetype": mime, "fsize": len(data),
            "width": width, "height": height}
    r1 = c.request("/bbs/app/api/qcloud/cos/upload/info/v2",
                   {"file_infos": json.dumps([info], ensure_ascii=False),
                    "scope": "bbs", "need_cache": "0"}, method="POST")
    res1 = r1.get("result") or {}
    keys, bucket = res1.get("keys"), res1.get("bucket")
    region = res1.get("region") or "ap-shanghai"
    if not keys or not bucket:
        return {"ok": False, "msg": r1.get("msg") or "拿不到上传凭据"}
    key = keys[0]
    r2 = c.request("/bbs/app/api/qcloud/cos/upload/token/v2",
                   {"bucket": bucket, "keys": json.dumps([key]),
                    "mimetypes": json.dumps([mime]),
                    "is_multipart_upload": "0"}, method="POST")
    res2 = r2.get("result") or {}
    cred = res2.get("credentials") or {}
    if not cred.get("tmpSecretId"):
        return {"ok": False, "msg": r2.get("msg") or "拿不到临时密钥"}
    start, end = int(res2.get("startTime") or time.time()), int(res2.get("expiredTime") or time.time() + 600)
    host = "%s.cos.%s.myqcloud.com" % (bucket, region)
    path = "/" + key.lstrip("/")
    signed = {"host": host, "content-type": mime}
    headers = {
        "Host": host, "Content-Type": mime,
        "Content-Length": str(len(data)),
        "x-cos-security-token": cred["sessionToken"],
        "Authorization": _cos_authorization(cred, "PUT", path, signed, start, end),
    }
    req = urllib.request.Request("https://" + host + urllib.parse.quote(path, safe="/-_.~"),
                                 data=data, headers=headers, method="PUT")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            if resp.status not in (200, 204):
                return {"ok": False, "msg": "COS 上传返回 %d" % resp.status}
    except Exception as e:
        return {"ok": False, "msg": "COS 上传失败: " + str(e)[:100]}
    # is_finished 必须在 query 上（参考实现用 params= 而非 form=）
    r3 = c.request("/bbs/app/api/qcloud/cos/upload/callback/v2?is_finished=true",
                   {"keys": json.dumps([key])}, method="POST")
    res3 = r3.get("result") or {}
    urls = res3.get("preview_urls") or []
    if not urls:
        return {"ok": False, "msg": "上传回调没返回地址"}
    return {"ok": True, "url": urls[0], "thumb": (res3.get("thumbs") or [None])[0]}


def _floors_from_comments(r):
    """从 result.comments 构造楼层。

    上游结构是 comments: [{ comment: [主楼层, 子回复1, 子回复2, ...] }, ...]，
    楼中楼和主楼层在同一个数组里。之前只取了第一个，子回复全丢了，
    所以前端「展开全部 N 条回复」下面永远是空的。
    """
    out = []
    for grp in (r.get("comments") or []):
        if not isinstance(grp, dict):
            continue
        arr = grp.get("comment") or []
        if not arr:
            continue
        main = dict(arr[0])
        main["top_comment"] = list(arr[1:])
        out.append(main)
    return out


def _norm_floors(floors):
    """把 top_comment 归一成列表。

    上游有时把楼中楼返回成对象（{id: {...}}），前端直接 .slice/.forEach
    会抛 "is not a function"，整个帖子详情就只剩一行报错。
    """
    for f in floors or []:
        tc = f.get("top_comment")
        if tc is not None and not isinstance(tc, list):
            try:
                f["top_comment"] = list(tc.values()) if isinstance(tc, dict) else []
            except Exception:
                f["top_comment"] = []
    return floors or []


def _find_hwnd(title=None, visible_only=True):
    """找本进程的顶层可见窗口。

    按标题匹配太脆弱：程序改过名（小黑盒 → 大黑盒），写死的标题一旦对不上，
    最小化/最大化/关闭就全部失效，而接口还老实返回 ok。
    这里改成「按进程 + 有标题的可见顶层窗口」来认，名字随便改都不受影响。
    title 参数仅作为可选的首选匹配。
    """
    try:
        u = ctypes.windll.user32
        mypid = os.getpid()
        picked = []
        fallback = []

        EnumProc = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)

        def cb(h, _l):
            pid = ctypes.c_ulong()
            u.GetWindowThreadProcessId(h, ctypes.byref(pid))
            if pid.value != mypid:
                return True
            if visible_only and not u.IsWindowVisible(h):
                return True
            buf = ctypes.create_unicode_buffer(256)
            u.GetWindowTextW(h, buf, 256)
            if not buf.value:
                return True
            fallback.append(h)
            if title and title in buf.value:
                picked.append(h)
            return True

        u.EnumWindows(EnumProc(cb), 0)
        if picked:
            return picked[0]
        if fallback:
            return fallback[0]
        return 0
    except Exception:
        return 0


# 窗口动画全部交给系统（WM_SYSCOMMAND），这里不再自己做插值。
# 之前那套逐帧 SetWindowPos 的代码已移除：它每帧触发 WebView2 重排，
# 第一次最大化会明显卡顿，而且效果始终对不上 Win11 原生动画。


def win_control(action):
    """窗口控制：全部走 WM_SYSCOMMAND，让系统播放 DWM 原生动画。

    前提是窗口挂着 WS_CAPTION / WS_MINIMIZEBOX 等标准样式（见 app.py 的
    decorate），否则系统会认为"这不是标准窗口"直接跳过动画。
    """
    h = _find_hwnd()
    if not h:
        return {"ok": False, "msg": "找不到窗口"}
    u = ctypes.windll.user32
    WM_SYSCOMMAND = 0x0112
    SC_MINIMIZE, SC_MAXIMIZE, SC_RESTORE, SC_CLOSE = 0xF020, 0xF030, 0xF120, 0xF060
    try:
        if action == "min":
            u.PostMessageW(h, WM_SYSCOMMAND, SC_MINIMIZE, 0)
            return {"ok": True, "state": "min"}

        if action == "max":
            will_max = not bool(u.IsZoomed(h))
            u.PostMessageW(h, WM_SYSCOMMAND, SC_MAXIMIZE if will_max else SC_RESTORE, 0)
            return {"ok": True, "state": "max" if will_max else "normal"}

        if action == "close":
            u.PostMessageW(h, WM_SYSCOMMAND, SC_CLOSE, 0)
            return {"ok": True, "state": "closed"}

        return {"ok": True, "state": "max" if u.IsZoomed(h) else "normal"}
    except Exception as e:
        return {"ok": False, "msg": str(e)[:160]}


def apply_dwm_colors(mode="dark"):
    """让 Windows 绘制的窗口边框/标题栏颜色跟随主题，避免浅色下露出深色条。"""
    try:
        h = _find_hwnd()
        if not h:
            return
        dwm = ctypes.windll.dwmapi
        dark = mode != "light"
        v = ctypes.c_int(1 if dark else 0)
        dwm.DwmSetWindowAttribute(h, 20, ctypes.byref(v), 4)
        border = ctypes.c_int(0x001B1916 if dark else 0x00E8E5E2)
        dwm.DwmSetWindowAttribute(h, 34, ctypes.byref(border), 4)
        caption = ctypes.c_int(0x00171513 if dark else 0x00F7F4F4)
        dwm.DwmSetWindowAttribute(h, 35, ctypes.byref(caption), 4)
    except Exception:
        pass


CONFIG = load_config()
CLIENT = {"heybox_id": CONFIG["heybox_id"], "cookie": CONFIG["cookie"], "delay": 0.35}
_locks = {}
_cache = {}
WINDOW = None
THEME_MODE = "dark"


def client_for(thread_id):
    if thread_id not in _locks:
        _locks[thread_id] = XhhClient(heybox_id=CONFIG["heybox_id"],
                                      cookie=CONFIG["cookie"], delay=0.9)
    return _locks[thread_id]


def cached(key, ttl, fn):
    now = time.time()
    if key in _cache and now - _cache[key][0] < ttl:
        return _cache[key][1]
    val = fn()
    _cache[key] = (now, val)
    return val


# ── Epic 喜加一（每周限免）───────────────────────────────────────
_EPIC_FREE_URL = ("https://store-site-backend-static-ipv4.ak.epicgames.com/"
                  "freeGamesPromotions?locale=zh-CN&country=CN&allowCountries=CN")


_EPIC_SALE_URL = "https://store-content.ak.epicgames.com/api/zh-CN/content/sales/holiday-sale"


def _epic_sale():
    """Epic 假日特卖页面内容（官方 content-service，包含官方横幅图 1920x1080 等）。"""
    out = {"images": [], "banner": ""}
    try:
        req = urllib.request.Request(_EPIC_SALE_URL, headers={"User-Agent": "Mozilla/5.0"})
        d = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "replace"))
        imgs = []

        def walk(o):
            if isinstance(o, dict):
                for k, v in o.items():
                    if isinstance(v, str) and v.startswith("http") and (".jpg" in v or ".png" in v or ".webp" in v):
                        imgs.append(v)
                    walk(v)
            elif isinstance(o, list):
                for x in o:
                    walk(x)

        walk(d)
        imgs = list(dict.fromkeys(imgs))
        # 优先挑「假日特卖」主视觉（collection-browse-breaker），其次其它 1920x1080 横幅
        def rank(u):
            s2 = u.lower()
            if "collection-browse" in s2: return 0
            if "1920x1080" in s2 and "buyers-guide" not in s2: return 1
            if "1920x1080" in s2: return 2
            return 3
        imgs = sorted(imgs, key=rank)
        out["images"] = imgs
        out["banner"] = imgs[0] if imgs else ""
    except Exception as e:
        out["err"] = str(e)
    return out


def _epic_free_games():
    """拉 Epic 当前限免（current）与即将开始（upcoming），只留卡片需要的字段。"""
    out = {"current": [], "upcoming": []}
    try:
        req = urllib.request.Request(_EPIC_FREE_URL, headers={"User-Agent": "Mozilla/5.0"})
        d = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "replace"))
        els = ((((d.get("data") or {}).get("Catalog") or {}).get("searchStore") or {}).get("elements") or [])
        for e in els:
            promo = e.get("promotions") or {}

            def _first_offer(arr):
                for grp in (arr or []):
                    for o in (grp.get("promotionalOffers") or []):
                        return o
                return None

            o_cur = _first_offer(promo.get("promotionalOffers"))
            o_up = _first_offer(promo.get("upcomingPromotionalOffers"))
            o = o_cur or o_up
            if not o:
                continue
            imgs = e.get("keyImages") or []
            wide = ""
            tall = ""
            for k in imgs:
                t = k.get("type") or ""
                u = k.get("url") or ""
                if not wide and t in ("OfferImageWide", "DieselStoreFrontWide"):
                    wide = u
                if not tall and t in ("OfferImageTall", "DieselStoreFrontTall"):
                    tall = u
            slug = e.get("productSlug") or e.get("urlSlug") or ""
            if isinstance(slug, list):
                slug = slug[0] if slug else ""
            slug = str(slug)
            if (not slug) or ("mysterygame" in slug.lower()):
                page = "https://store.epicgames.com/zh-CN/free-games"
            else:
                page = "https://store.epicgames.com/zh-CN/p/" + slug
            it = {
                "title": e.get("title") or "",
                "image": wide or tall,
                "tall": tall,
                "desc": (e.get("description") or "")[:200],
                "url": page,
                "slug": slug,
                "start": o.get("startDate") or "",
                "end": o.get("endDate") or "",
            }
            (out["current"] if o_cur else out["upcoming"]).append(it)
    except Exception as e:
        out["err"] = str(e)
    return out


# ── 每日速递（新日报 · V322）────────────────────────────────────
_DAILY = {"ts": 0, "data": None}
_DAILY_LOCK = threading.Lock()
DAILY_TTL = 1800           # 缓存 30 分钟
DAILY_MIN_GAP = 60         # 手动刷新冷却

_DAILY_KW = ["免费领", "喜加一", "限时免费", "免费入库", "兑换码", "激活码",
             "史低", "好价", "折扣", "开抢", "优惠券", "抽奖", "内测",
             "邀请码", "网盘", "AI 额度", "白嫖", "会员", "测试资格", "公测"]

_KIND_FREE = ("免费", "喜加一", "白嫖", "限免", "限时免费", "免费领", "免费入库",
              "0 元", "0元", "送码", "激活码", "兑换码", "cdk", "礼包码")
_KIND_LOTTERY = ("抽奖", "开奖", "抽 3", "抽3", "抽十个", "roll")
_KIND_DEAL = ("史低", "折扣", "好价", "特卖", "促销", "打折", "低至", "优惠券",
              "优惠", "开抢", "预售", "秒杀", "降价", "特惠")
_KIND_NEWS = ("官宣", "宣布", "发布", "上线", "发售", "预告", "爆料", "确认",
              "回应", "公布", "消息")

_CAT_RULES = [
    ("ai", ("ai", "大模型", "gpt", "claude", "deepseek", "gemini", "token", "智谱",
            "通义", "文心", "kimi", "豆包", "额度")),
    ("game", ("steam", "epic", "ps5", "ps4", "xbox", "switch", "游戏", "主机",
              "黑神话", "艾尔登", "原神", "绝区零", "魔兽", "lol", "cs2", "dota")),
    ("cloud", ("云服务器", "vps", "云盘", "网盘", "对象存储", "cdn", "域名",
               "服务器", "带宽")),
    ("software", ("软件", "app", "工具", "插件", "windows", "mac", "office", "pdf",
                  "修图", "剪辑", "序列号")),
    ("media", ("会员", "vip", "影视", "音乐", "视频", "优酷", "爱奇艺", "腾讯视频",
               "b站", "spotify", "netflix")),
    ("edu", ("课程", "教程", "公开课", "网课", "学习", "考试", "资料")),
    ("hardware", ("显卡", "cpu", "键盘", "鼠标", "显示器", "耳机", "内存", "固态",
                  "硬盘", "手机", "笔记本")),
    ("lottery", ("抽奖",)),
    ("invite", ("邀请码",)),
]

_DAILY_DEAD = ("已结束", "已领完", "领不到了", "活动结束", "已过期", "失效了", "已下架")
_DAILY_ASK = ("求码", "求链接", "还有吗", "怎么领", "能不能领", "有人领到吗")


def _daily_cat(text):
    low = text.lower()
    for name, words in _CAT_RULES:
        if any(w in low for w in words):
            return name
    return "other"


def _daily_kind(text):
    low = text.lower()
    if any(w in low for w in _KIND_LOTTERY):
        return "freebie"
    if any(w in low for w in _KIND_FREE):
        return "freebie"
    if any(w in low for w in _KIND_DEAL):
        return "deal"
    if any(w in low for w in _KIND_NEWS):
        return "news"
    return "info"


def _daily_obtain(kind, text):
    low = text.lower()
    if any(w in low for w in _KIND_LOTTERY):
        return "lottery"
    if any(w in low for w in ("试用", "demo", "测试资格", "内测", "公测")):
        return "trial"
    if kind == "freebie":
        if any(w in low for w in ("需注册", "需要注册", "完成任务", "邀请", "转发", "关注")):
            return "conditional"
        return "free"
    if kind == "deal":
        return "paid"
    return "promo"


def _daily_friction(text):
    low = text.lower()
    out = []
    if any(w in low for w in ("绑卡", "绑定卡", "绑定支付", "支付方式")):
        out.append("card")
    if any(w in low for w in ("自动续费", "自动续订", "续费")):
        out.append("auto_renew")
    if any(w in low for w in ("实名", "认证")):
        out.append("realname")
    if any(w in low for w in ("学生", "校园", "edu")):
        out.append("edu")
    if any(w in low for w in ("邮费", "寄送", "邮寄", "实体")):
        out.append("ship")
    if any(w in low for w in ("邀请", "拉新", "邀请码")):
        out.append("invite")
    return out


def _daily_links_codes(text):
    urls = re.findall(r"https?://[^\s\"'<>]+", text)
    urls = [u.rstrip(".,;)") for u in urls if "max-c.com" not in u and "heybox" not in u][:2]
    plain = re.sub(r"https?://\S+", " ", text)
    codes = [c for c in re.findall(r"\b[A-Z0-9]{10,18}\b", plain)
             if sum(ch.isdigit() for ch in c) >= 3 and sum(ch.isalpha() for ch in c) >= 3]
    codes += re.findall(r"(?:邀请码|兑换码|礼包码|激活码|口令)[^0-9A-Z]{0,4}([0-9A-Z]{6,16})", plain)
    codes = list(dict.fromkeys(codes))[:2]
    return urls, codes


def _daily_text(raw):
    """详情里的 text 是富文本 JSON，抽成纯文本"""
    if not raw:
        return ""
    try:
        obj = json.loads(raw) if isinstance(raw, str) else raw
    except Exception:
        obj = None
    if isinstance(obj, list):
        parts = []
        for seg in obj:
            if isinstance(seg, dict):
                parts.append(str(seg.get("text") or ""))
        raw = " ".join(parts)
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(raw)))[:1200]


def _iso_to_ts(x):
    try:
        return int(datetime.datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp())
    except Exception:
        return 0


_STEAM_FESTS = [
    ("2026-12-17", "2027-01-04", "Steam 冬季特卖", "https://store.steampowered.com/sale/wintersale2025"),
    ("2027-01-11", "2027-01-18", "Steam 策略游戏节", "https://store.steampowered.com/sale/strategyfest"),
    ("2027-02-09", "2027-02-16", "Steam 格斗游戏节", "https://store.steampowered.com/sale/fightingfest"),
    ("2027-02-22", "2027-03-01", "Steam 新品节", "https://store.steampowered.com/sale/nextfest"),
    ("2027-03-08", "2027-03-15", "Steam 视觉小说节", "https://store.steampowered.com/sale/visualnovelfest"),
    ("2027-03-11", "2027-03-18", "Steam 春季特卖", "https://store.steampowered.com/sale/springsale2027"),
]


def _daily_build():
    c = client_for("daily")
    now = int(time.time())
    items = []
    seen = {}

    # ── 1. 小黑盒帖子（关键词扫 24h 内）──────────────────────────
    for kw in _DAILY_KW:
        try:
            d = api(c, "/bbs/app/api/general/search/v1",
                    {"q": kw, "search_type": "link", "offset": "0", "limit": "12",
                     "is_pull_down": "0", "dw": "600",
                     "sort_filter": "create_date", "time_range": "1d"}, 600)
        except Exception:
            continue
        if str(d.get("status")) == "show_captcha":
            break
        for it in ((d.get("result") or {}).get("items") or []):
            L = it.get("info") or {}
            lid = L.get("linkid")
            if it.get("type") != "link" or not lid:
                continue
            ts = int(L.get("create_at") or 0)
            if not ts or now - ts > 86400:
                continue
            k = str(lid)
            if k in seen:
                seen[k]["kw"].add(kw)
                continue
            title = re.sub(r"</?em>", "", L.get("title") or "").strip()
            if len(title) < 6 or title in ("更", "更新", "水"):
                continue
            seen[k] = {
                "id": k, "title": title[:70],
                "desc": re.sub(r"</?em>", "", L.get("description") or "")[:120],
                "ts": ts, "h": round((now - ts) / 3600, 1),
                "like": int(L.get("link_award_num") or 0),
                "cmt": int(L.get("comment_num") or 0),
                "kw": {kw},
            }
        time.sleep(0.35)

    def hot(x):
        return min(8, (x["like"] + x["cmt"] * 2) / 70) + max(0, 8 - x["h"] / 3) + len(x["kw"]) * 1.5

    rows = sorted(seen.values(), key=lambda x: -hot(x))[:14]
    sigs = set()
    for r in rows:
        body = ""
        try:
            d = api(c, "/bbs/app/link/tree", {"link_id": r["id"], "page": "1", "limit": "1"}, 3600)
            L = ((d.get("result") or {}).get("link")) or {}
            body = _daily_text(L.get("text") or L.get("description") or "")
            dts = int(L.get("create_at") or 0)
            if dts:
                r["ts"] = dts
                r["h"] = round((now - dts) / 3600, 1)
        except Exception:
            pass
        time.sleep(0.3)
        if r["h"] > 24:
            continue
        text = r["title"] + " " + body
        if any(w in text for w in _DAILY_DEAD) or any(w in r["title"] for w in _DAILY_ASK):
            continue
        sig = re.sub(r"[\s\[\]【】《》!！?？,，.。:：]", "", r["title"])[:10]
        if sig and sig in sigs:
            continue
        sigs.add(sig)
        urls, codes = _daily_links_codes(body)
        kind = _daily_kind(r["title"])
        if kind == "info":
            kind = _daily_kind(text)
        # 证据校验：标 freebie 必须有可执行线索（链接 / 码 / 明确领取词）
        if kind == "freebie" and not (urls or codes or any(w in text for w in ("免费", "送", "抽奖", "白嫖", "喜加一", "限时免费", "免费入库"))):
            kind = "info"
        # 降噪：标题不命中任何关键词、又没有链接/兑换码的免费/好价，基本是误匹配
        if kind in ("freebie", "deal") and not urls and not codes and not any(w.lower() in r["title"].lower() for w in _DAILY_KW):
            continue
        cat = _daily_cat(text)
        obtain = _daily_obtain(kind, text)
        friction = _daily_friction(text)
        quality = 3
        if urls or codes:
            quality += 1
        if kind == "freebie" and not urls and not codes:
            quality -= 1
        quality += 1 if len(r["kw"]) >= 3 else 0
        quality = max(1, min(5, quality))
        score = round(quality * 10 + max(0, 15 - r["h"]) + len(r["kw"]) * 1.5, 1)
        items.append({
            "id": "hb-" + r["id"],
            "kind": kind,
            "category": cat,
            "obtain": obtain,
            "friction": friction,
            "quality": quality,
            "score": score,
            "title": r["title"],
            "summary": (body or r["desc"] or "")[:120],
            "source": "小黑盒",
            "url": urls[0] if urls else "",
            "post_id": r["id"],
            "links": urls,
            "codes": codes,
            "published_at": int(r["ts"]),
            "expires_at": 0,
            "evidence": (urls + codes) if (urls or codes) else sorted(r["kw"]),
            "reason": "小黑盒帖子 · 命中关键词 %d 个 · 24h 内" % len(r["kw"]),
        })

    # ── 2. Epic 限免（官方接口）────────────────────────────────
    try:
        ef = _epic_free_games()
        for bucket, cur in (("current", True), ("upcoming", False)):
            for it in (ef.get(bucket) or []):
                end = it.get("end") or ""
                end_ts = _iso_to_ts(end)
                items.append({
                    "id": "epic-" + (it.get("slug") or it.get("title") or "x"),
                    "kind": "freebie",
                    "category": "game",
                    "obtain": "free",
                    "friction": [],
                    "quality": 5,
                    "score": 60 if cur else 45,
                    "title": ("Epic 喜加一：" if cur else "Epic 即将限免：") + (it.get("title") or ""),
                    "summary": (("本周限免，领取后永久入库。" if cur else "即将开始限免。") +
                                ("截止 " + datetime.datetime.fromtimestamp(end_ts).strftime("%m月%d日 %H:%M") if end_ts else "")),
                    "source": "Epic Games",
                    "url": it.get("url") or "",
                    "post_id": "",
                    "links": [it.get("url")] if it.get("url") else [],
                    "codes": [],
                    "published_at": _iso_to_ts(it.get("start") or "") or now,
                    "expires_at": end_ts,
                    "evidence": ["官方接口 /api/epicfree", it.get("url") or ""],
                    "reason": "Epic 官方接口 · 可直接领取" if cur else "Epic 官方接口 · 即将开始",
                    "image": it.get("image") or "",
                })
    except Exception:
        pass

    # ── 3. Steam 节日（当前进行中 / 即将开始）──────────────────
    try:
        for (st, en, name, url) in _STEAM_FESTS:
            s_ts = _iso_to_ts(st + "T00:00:00+08:00")
            e_ts = _iso_to_ts(en + "T00:00:00+08:00")
            if e_ts and now < e_ts:
                live = now >= s_ts
                items.append({
                    "id": "steam-" + name,
                    "kind": "deal",
                    "category": "game",
                    "obtain": "paid",
                    "friction": [],
                    "quality": 4,
                    "score": 50 if live else 35,
                    "title": ("%s 进行中" % name) if live else ("%s 即将开始" % name),
                    "summary": "%s – %s · Steam 官方活动" % (st[5:].replace("-", "月", 1) + "日", en[5:].replace("-", "月", 1) + "日"),
                    "source": "Steam",
                    "url": url,
                    "post_id": "",
                    "links": [url],
                    "codes": [],
                    "published_at": s_ts or now,
                    "expires_at": e_ts or 0,
                    "evidence": [url],
                    "reason": "Steam 官方节日排期",
                })
    except Exception:
        pass

    # 去重（ur / 标题前 10 字）并按分数排序
    final, used = [], set()
    for it in sorted(items, key=lambda x: -x["score"]):
        key = re.sub(r"[\s\[\]【】《》!！?？,，.。:：·|]", "", it["title"])[:12]
        if key in used:
            continue
        used.add(key)
        final.append(it)

    counts = {"total": len(final), "freebie": 0, "deal": 0, "news": 0, "info": 0}
    for it in final:
        counts[it["kind"]] = counts.get(it["kind"], 0) + 1

    d = datetime.datetime.fromtimestamp(now)
    wd = "一二三四五六日"[d.weekday()]
    return {
        "status": "ok",
        "date": d.strftime("%Y-%m-%d"),
        "weekday": "周" + wd,
        "generated_at": now,
        "counts": counts,
        "items": final,
    }


def _daily_payload(force=False):
    now = time.time()
    with _DAILY_LOCK:
        if _DAILY.get("data") and not force and now - _DAILY["ts"] < DAILY_TTL:
            d = dict(_DAILY["data"])
            d["cached"] = True
            d["left"] = int(DAILY_TTL - (now - _DAILY["ts"]))
            return d
        if force and _DAILY.get("data") and now - _DAILY["ts"] < DAILY_MIN_GAP:
            d = dict(_DAILY["data"])
            d["cached"] = True
            d["msg"] = "刷新太快，%d 秒后再试" % int(DAILY_MIN_GAP - (now - _DAILY["ts"]))
            return d
        data = _daily_build()
        _DAILY["ts"] = time.time()
        _DAILY["data"] = data
        return data


def _tree_v2_floors(res):
    """把 link/tree/v2 的嵌套结构摊平成 floors 列表（父楼层 + 子回复数）。"""
    cm = (res.get("comment") or {}) if isinstance(res, dict) else {}
    groups = cm.get("comments") or []
    out = []
    for grp in groups:
        holders = grp if isinstance(grp, list) else [grp]
        for holder in holders:
            if not isinstance(holder, dict):
                continue
            for it in (holder.get("comment") or []):
                if not isinstance(it, dict):
                    continue
                u = it.get("user") or {}
                out.append({
                    "commentid": it.get("commentid") or "",
                    "text": it.get("text") or "",
                    "create_at": it.get("create_at") or 0,
                    "up": int(it.get("up") or 0),
                    "floor_num": it.get("floor_num") or 0,
                    "child_num": int(it.get("child_num") or 0),
                    "ip_location": it.get("ip_location") or "",
                    "is_top": 1 if it.get("is_top") else 0,
                    "userid": u.get("userid") or it.get("userid") or "",
                    "username": u.get("username") or "",
                    "avatar": u.get("avatar") or "",
                    "level_info": u.get("level_info") or {},
                    "medal": u.get("medal") or [],
                    "imgs": [{"url": im.get("url") or im.get("thumb") or "",
                              "thumb": im.get("thumb") or im.get("url") or "",
                              "w": im.get("width") or 0, "h": im.get("height") or 0}
                             for im in (it.get("imgs") or []) if isinstance(im, dict)],
                })
    return out


STEAM_ASSET_BASE = "https://shared.fastly.steamstatic.com/community_assets/images/"
STEAM_API_KEY = "CAC0350827975D0613DA48551DFBB2BD"


def _steam_equipped(sid, key=""):
    """Steam 官方 GetProfileItemsEquipped：拿到动画迷你背景、头像框（apng）等。
    这个接口不吃 HTML 抓取，不受 steamcommunity 429 影响。"""
    import urllib.request as _u, json as _json
    k = key or STEAM_API_KEY
    url = ("https://api.steampowered.com/IPlayerService/GetProfileItemsEquipped/v1/"
           "?key=%s&steamid=%s&language=schinese" % (k, sid))
    try:
        raw = _u.urlopen(_url_req := _u.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=15).read()
        r = (_json.loads(raw.decode()) or {}).get("response") or {}
    except Exception:
        return {}

    def asset(p):
        return (STEAM_ASSET_BASE + p) if p else ""

    mini = r.get("mini_profile_background") or {}
    bg = r.get("profile_background") or {}
    frame = r.get("avatar_frame") or {}
    return {
        "mini_webm": asset(mini.get("movie_webm") or ""),
        "mini_mp4": asset(mini.get("movie_mp4") or ""),
        "mini_img": asset(mini.get("image_large") or ""),
        "bg_webm": asset(bg.get("movie_webm") or ""),
        "bg_mp4": asset(bg.get("movie_mp4") or ""),
        "bg_img": asset(bg.get("image_large") or ""),
        "frame_img": asset(frame.get("image_large") or frame.get("image_small") or ""),
        "frame_small": asset(frame.get("image_small") or ""),
    }


def _shape_friends(res):
    out = []
    for x in (res.get("friends") or [])[:20]:
        out.append({"steamid": str(x.get("steamid") or ""),
                    "name": x.get("nickname") or "",
                    "avatar": x.get("avatar") or "",
                    "heybox": bool(x.get("has_heybox"))})
    return out


def _steam_friends(c, uid):
    """Steam 好友（头像是账号卡片底部那一排）"""
    try:
        r = api(c, "/account/steam_friends_v2/", {"userid": uid}, 600).get("result") or {}
        out = []
        for x in (r.get("friends") or [])[:20]:
            out.append({"steamid": str(x.get("steamid") or ""),
                        "name": x.get("nickname") or "",
                        "avatar": x.get("avatar") or "",
                        "heybox": bool(x.get("has_heybox"))})
        return out
    except Exception:
        return []


def _firm_games(lst):
    """厂商/系列页的游戏条目：补价格、免费标记、分类，方便前端直接画卡片。"""
    out = []
    for x in (lst or []):
        if not isinstance(x, dict):
            continue
        pr = x.get("price") or {}
        out.append({
            "appid": str(x.get("steam_appid") or x.get("appid") or ""),
            "name": x.get("name") or "",
            "image": x.get("image") or x.get("h_src") or x.get("header_image") or "",
            "score": str(x.get("score") or ""),
            "free": bool(x.get("is_free")),
            "now": str(pr.get("current") or ""),
            "was": str(pr.get("initial") or ""),
            "disc": int(pr.get("discount") or 0),
            "lowest": int(pr.get("is_lowest") or 0),
            "tags": [t.get("name") if isinstance(t, dict) else str(t)
                     for t in (x.get("genres") or [])][:4],
        })
    return out


def arr0(x):
    return x if isinstance(x, list) else []


_FAST = {"c": None}


def fast_client():
    """只读列表用的低延迟客户端：主客户端 delay=0.9，连续 3 次请求就要 3 秒多，
    收藏这类一次性读几个列表的场景明显偏慢。"""
    if _FAST["c"] is None:
        _FAST["c"] = XhhClient(heybox_id=CONFIG.get("heybox_id") or "",
                               cookie=CONFIG.get("cookie") or "", delay=0.2)
    return _FAST["c"]


_CAPTCHA_UNTIL = [0.0]      # 命中人机验证后的冷却截止时间
CAPTCHA_COOLDOWN = 180      # 冷却秒数


def _captcha_blocked():
    left = _CAPTCHA_UNTIL[0] - time.time()
    return int(left) if left > 0 else 0


def _mark_captcha():
    _CAPTCHA_UNTIL[0] = time.time() + CAPTCHA_COOLDOWN


def _hb_uid(u):
    """从小黑盒 jump_to_heybox_page 里解析 user_id（heybox://{"protocol_type":"openUser","user_id":"..."}）"""
    try:
        s2 = urllib.parse.unquote(str(u or ""))
        if "heybox://" in s2:
            s2 = s2.split("heybox://", 1)[1]
        j = json.loads(s2)
        return str(j.get("user_id") or j.get("userid") or "")
    except Exception:
        return ""


def api(c, path, params, ttl=30, method="GET"):
    ck = path + json.dumps(params, sort_keys=True, ensure_ascii=False) + "|" + method
    # 冷却期内：有旧缓存就用旧的，没有就明确告知在冷却，绝不继续打接口
    left = _captcha_blocked()
    if left > 0:
        if ck in _cache:
            return _cache[ck][1]
        return {"status": "show_captcha", "cooldown": left,
                "msg": "风口冷却中，%d 秒后再试（或去网页过一次验证）" % left}
    val = cached(ck, ttl, lambda: c.request(path, params, method=method))
    if isinstance(val, dict) and val.get("status") == "show_captcha":
        _mark_captcha()
    return val


# 真实发布时间缓存：linkid → create_at（时间不会变，永久缓存）
_LINKTIME = {}


def _link_create_at(c, lid):
    """取「真实发布时间 + 收藏数」。

    列表接口的 create_at 其实是更新时间，favour_count 干脆没有；
    这两样都只在详情里给（实测某帖 favour_count=344）。
    用 limit=1 的 tree 请求单独缓存一天。
    """
    try:
        d = api(c, "/bbs/app/link/tree",
                {"link_id": lid, "page": "1", "limit": "1"}, 86400)
        L = ((d.get("result") or {}).get("link")) or {}
        return lid, int(L.get("create_at") or 0), int(L.get("favour_count") or 0)
    except Exception:
        return lid, 0, 0


def _post_games(c, link):
    """帖子的分区如果挂了游戏（topics[].app_id > 0），顺手取一下游戏基础信息。

    以前只能逐个打 /app/game/{appid}，现在一次 /game/get_game_infos 就能批量拿，
    放在详情页顶部做一张游戏卡（封面 / 评分 / 关注数 / 价格）。
    """
    aids = []
    for t in (link.get("topics") or []):
        if not isinstance(t, dict):
            continue
        aid = t.get("app_id")
        try:
            aid = int(aid)
        except (TypeError, ValueError):
            continue
        if aid > 0 and str(aid) not in aids:
            aids.append(str(aid))
    if not aids:
        return []
    try:
        d = api(c, "/game/get_game_infos", {"appids": ",".join(aids[:3])}, 600)
        return (d.get("result") or {}).get("base_infos") or []
    except Exception:
        return []


# ── PC 客户端接口（/heyboxpc/*）──────────────────────────────
# 这一族接口只有桌面客户端用，移动端完全没有。
# 它们全是 POST（feedback/settings 除外），参数和网页版不同，
# 而且认的是 PC 端登录后的 cookie —— 网页 cookie 打过去只会回 {"status":"login"}。
# 匿名可用的只有少数几个（client_config / feature_decisions / client_settings /
# pinned_games / device_task），业务数据（游戏库/消息/好友/账号）都要 PC 登录。
# 参数集照抄官方客户端 2.15.9 的真实请求（抓包 p4/capture/pc-first.mitm）
# 关键差异：x_app 是 heybox_pc_v2（不是 heybox_pc），另带 client_bit / os_version /
# device_id / channel / _chat_time，UA 是 HeyboxDesktop/2.15.9 Electron/43.8.3。
PC_PARAMS = {
    "version": "2.15.9",
    "x_app": "heybox_pc_v2",
    "x_client_type": "pc",
    "client_bit": "64",
    "x_os_type": "Windows",
    "os_type": "Windows",
    "exe_version": "2.15.9",
    "x_client_version": "2.15.9",
    "os_version": "10.0.26100",
    "device_id": "347B3614-FB0F-4EA0-9DBE-815C895609A4",
    "channel": "default",
    "x_lang": "zh-Hans",
}
# 客户端渠道哈希，取自安装目录 resources/channel.json
PC_CHANNEL_HASH = "c904c400995a64112baa72df1f2fde0f979039ce2e6f08173e87ec9ef1895395"
PC_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
         "(KHTML, like Gecko) HeyboxDesktop/2.15.9 Chrome/150.0.7871.250 "
         "Electron/43.8.3 Safari/537.36")

# 前端能调的 PC 接口白名单。version / ext_pkg 两个字段按抓包结果填：
# 消息类走 999.0.4 + heybox.message-center，库配置类走 999.0.4 + ai-desktop.heybox。
PC_ROUTES = {
    "pinned": dict(path="/heyboxpc/v2/client/pinned_games/v1", method="POST",
                   body={"channel_hash": PC_CHANNEL_HASH, "os": "win32"}),
    "config": dict(path="/heyboxpc/v2/client/client_config/v1", method="POST"),
    "features": dict(path="/heyboxpc/v2/client/feature_decisions/v1", method="POST"),
    "settings": dict(path="/heyboxpc/client/settings", method="POST"),
    "unread": dict(path="/heyboxpc/v2/msg/all_unread_count", method="GET",
                   version="999.0.4", ext_pkg="heybox.message-center"),
    "account": dict(path="/heyboxpc/account/info", method="GET"),
    "library": dict(path="/heyboxpc/library/my_app_list_v3", method="POST",
                    body={"page": 1, "limit": 30}),
    "appconfig": dict(path="/heyboxpc/library/load_heybox_app_config_v2", method="POST",
                      version="999.0.4", ext_pkg="ai-desktop.heybox"),
    # 好友：/heyboxpc/friend/list 确实存在，但要 version=999.0.4 + 扩展标识，且是 GET
    "friends": dict(path="/heyboxpc/friend/list", method="GET",
                    version="999.0.4", ext_pkg="ai-desktop.heybox-friends"),
    "friendresp": dict(path="/chatroom/v2/friend/resp", method="POST"),
    # 消息中心：扩展 heybox.message-center 里是 GET（之前按 POST 试所以一直 405）
    "msgcenter": dict(path="/heyboxpc/v2/msg/center/list", method="GET",
                      version="999.0.4", ext_pkg="heybox.message-center"),
    "talks": dict(path="/chatroom/v4/msg/talk/list", method="GET",
                  version="2.15.9", query={"limit": 100, "less_update_time": 0},
                  ext_pkg="heybox.message-center"),
    "sysmsg": dict(path="/chatroom/v2/msg/sys/list/page", method="GET",
                   version="2.15.9", query={"limit": 50, "less_update_time": 0},
                   ext_pkg="ai-desktop.heybox-friends"),
    "groupmsg": dict(path="/chatroom/v2/chat_group_msg/list", method="GET",
                     version="2.15.9", query={"limit": 50},
                     ext_pkg="heybox.message-center"),
    "search": dict(path="/heyboxpc/app/common_search_v2", method="POST",
                   ext_pkg="ai-desktop.heybox"),
    "wptags": dict(path="/heyboxpc/wallpaper/v5/tag/list", method="GET",
                   ext_pkg="ai-desktop.wallpaper"),
    "frank": dict(path="/pc/hardware_v3/friends/rank", method="GET",
                  query={"offset": 0, "limit": 50}, ext_pkg="ai-desktop.hardware-detect"),
    "following": dict(path="/heyboxpc/following_list", method="POST"),
    "streaming": dict(path="/heyboxpc/streaming/psn/vault/list", method="GET"),
    # 以下按抓包补的（p4/capture/pc-first.mitm），x_extension_package 各不相同
    "wallpaper": dict(path="/heyboxpc/wallpaper/v4/rank/list", method="GET",
                      ext_pkg="ai-desktop.wallpaper"),
    "playtime": dict(path="/user/games/list_v2", method="GET",
                     ext_pkg="ai-desktop.heybox-playtime"),
    "playdays": dict(path="/user/games/game_play_days", method="GET",
                     ext_pkg="ai-desktop.heybox-playtime"),
    "appdetail": dict(path="/heyboxpc/app/my_app_detail_v3", method="POST",
                      body={}, ext_pkg="ai-desktop.heybox"),
    "identity": dict(path="/heyboxpc/game/identity/resolve", method="POST", body={}),
    "hwrecord": dict(path="/pc/hardware_v2/game/record/overview", method="GET",
                     query={"offset": 0, "limit": 20}, ext_pkg="ai-desktop.hardware-detect"),
    "hwrating": dict(path="/pc/hardware_v3/rating", method="GET",
                     query={"offset": 0, "limit": 10}, ext_pkg="ai-desktop.hardware-detect"),
    "hcoin": dict(path="/store/hcoin/history/", method="GET"),
}


def pc_uid():
    """PC 接口的身份不是靠 cookie，而是靠 query 里的 heybox_id ——
    这是踩了很久才试出来的：/heyboxpc/* 只带 cookie 一律 {"status":"login"}，
    补上 ?heybox_id=<uid> 立刻返回真实数据。"""
    for part in (CONFIG.get("pc_cookie") or "").split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            if k.strip() in ("user_heybox_id", "heybox_id", "x_heybox_id"):
                if v.strip():
                    return v.strip()
    return CONFIG.get("heybox_id") or ""


def pc_request(path, body=None, method="POST", timeout=15, version=None, ext_pkg=None,
               query=None):
    """直连 /heyboxpc/* 与 /chatroom/*。签名规则和网页一样（hkey 绑定 path + _time + nonce）。

    参数照抄官方客户端的真实请求（抓包 p4/capture/pc-third.mitm）：
      - version 按接口不同：多数 2.15.9，msg/库一类用 999.0.4
      - heybox_id 是身份凭证（未登录为空串，登录后为 uid）
      - x_extension_package 指明来自哪个扩展，缺了很多接口会 405 / failed
      - GET 类接口的 limit / offset 走 query，不是 body
    """
    ts = int(time.time())
    nonce = _gen_nonce()
    qs = dict(PC_PARAMS)
    if version:
        qs["version"] = version
    qs["channel_hash"] = PC_CHANNEL_HASH
    uid = pc_uid()
    qs["heybox_id"] = uid or ""
    if ext_pkg:
        qs["x_extension_package"] = ext_pkg
    if query:
        for k, v in query.items():
            qs[k] = str(v)
    qs.update({"hkey": _get_hkey(path, ts, nonce), "_time": str(ts), "nonce": nonce,
               "_chat_time": str(int(time.time() * 1000))})
    url = "https://api.xiaoheihe.cn" + path + "?" + urllib.parse.urlencode(qs)
    data = json.dumps(body or {}).encode() if method == "POST" else None
    headers = {
        "User-Agent": PC_UA, "Referer": "https://www.xiaoheihe.cn/",
        "Origin": "https://www.xiaoheihe.cn",
        "Accept": "application/json, text/plain, */*",
        "Cookie": CONFIG.get("pc_cookie") or CONFIG.get("cookie") or "",
    }
    if data:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "ignore"))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode("utf-8", "ignore"))
        except Exception:
            return {"status": "http_%d" % e.code, "msg": ""}
    except Exception as e:
        return {"status": "error", "msg": str(e)[:120]}


def handle_api(c, route, q):
    def g(k, d=""):
        return q.get(k, [d])[0]

    if route == "/api/status":
        return {
            "ok": True,
            "logged_in": bool(CONFIG["cookie"]),
            "pc_logged_in": bool(CONFIG.get("pc_cookie")),
            "heybox_id": CONFIG["heybox_id"],
            "nickname": ((c.self_profile().get("account_detail") or {}).get("username", "")
                         if CONFIG["cookie"] else ""),
        }

    if route == "/api/feeds":
        # refresh=1 表示要新内容：先清掉这个接口的缓存，否则 20 秒内
        # 点多少次「推荐」都返回同一份数据
        if g("refresh"):
            for k in [k for k in list(_cache) if "/bbs/app/feeds" in k]:
                _cache.pop(k, None)
        d = api(c, "/bbs/app/feeds",
                {"pull": g("pull", "0"), "offset": g("offset", "0"), "dw": "844"}, 20)
        _links = (d.get("result") or {}).get("links") or []
        if not _links:
            # V230 · 零点上游每日重置时可能短暂返回空列表：不要把空结果缓存住
            for k in [k for k in list(_cache) if "/bbs/app/feeds" in k]:
                _cache.pop(k, None)
        return {"status": d.get("status"), "links": _slim_links(_links)}

    if route == "/api/topic":
        p = {"topic_id": g("id"), "offset": g("offset", "0"), "limit": g("limit", "10")}
        if g("lastval"):
            p["lastval"] = g("lastval")
        d = api(c, "/bbs/app/topic/feeds", p, 20)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or []),
                "lastval": r.get("lastval")}

    if route == "/api/news":
        d = api(c, "/bbs/app/feeds/news", {"offset": g("offset", "0"), "limit": "10"}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or r.get("list") or [])}

    if route == "/api/game":
        d = api(c, "/game/all_recommend/v2",
                {"offset": g("offset", "0"), "limit": "10"}, 120)
        return {"status": d.get("status"),
                "all_list": (d.get("result") or {}).get("all_list") or []}

    if route == "/api/searchfound":
        d = api(c, "/bbs/app/api/search/found", {"force_refresh": "false"}, 300)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    # 黑盒热议：用 web 端搜索欢迎页的官方数据
    # /bbs/app/api/search/welcome_page/v2 的 result.Lists 里有一组
    # head_text == "黑盒热议"，15 条资讯，正好是网页搜索框下方的那个榜。
    if route == "/api/collection":
        # V262 · 小程序「每日热点」等内容合集（手机抓包确认）
        #   cid=collection_id；issue=issue_key（期号，缺省当前期）
        cid = g("cid") or g("collection_id")
        if not cid:
            return {"status": "error", "msg": "缺少 collection_id"}
        _p = {"collection_id": cid, "offset": g("offset", "0"),
              "limit": g("limit", "30"), "skip": "true"}
        if g("issue"):
            # V263 · 上游按项目(期号)取内容用的是 project_id（手机抓包：project_id=463/462…），不是 issue_key
            _p["project_id"] = g("issue")
        d = api(c, "/bbs/app/content_collection/menu", _p, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "collection_name": r.get("collection_name") or "",
                "issue_key": r.get("issue_key"),
                "issue_filter": r.get("issue_filter") or [],
                "share_info": r.get("share_info") or {},
                "links": _slim_links(r.get("links") or [])}

    if route == "/api/hot":
        d = api(c, "/bbs/app/api/search/welcome_page/v2", {}, 180)
        lists = (d.get("result") or {}).get("Lists") or []
        items = []
        for blk in lists:
            if (blk.get("head_text") or "").strip() == "黑盒热议":
                for it in (blk.get("items") or []):
                    rep = it.get("report") or {}
                    lid = rep.get("id")
                    if not lid:
                        continue
                    items.append({
                        "id": lid,
                        "title": (it.get("text") or rep.get("raw_text") or "").strip(),
                        "type": rep.get("type") or "",
                        "tag": ((it.get("right_tag") or {}).get("text") or "").strip(),
                    })
                break

        # 兜底：万一接口改版拿不到那一组，退回信息流凑一个
        if not items:
            f = api(c, "/bbs/app/feeds", {"pull": "0", "offset": "0", "dw": "844"}, 120)
            for it in ((f.get("result") or {}).get("links") or []):
                lid = it.get("linkid")
                if not lid:
                    continue
                topics = it.get("topics") or []
                items.append({
                    "id": lid,
                    "title": (it.get("title") or it.get("description") or "无标题")[:80],
                    "type": "link",
                    "tag": (topics[0].get("name") if topics else "") or "",
                })

        return {"status": d.get("status"), "items": items[:10]}

    if route == "/api/topics":
        d = api(c, "/bbs/app/topic/categories", {}, 600)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/favcount":
        # 列表接口不返回收藏数，这里单独取一条只回数字，省传输
        lid = g("link_id")
        if not lid:
            return {"count": 0}
        try:
            d = api(c, "/bbs/app/link/tree", {"link_id": lid, "page": "1", "limit": "1"}, 20)
            r = d.get("result") or {}
            link = r.get("link") or r
            n = link.get("favour_count")
            if n is None:
                n = link.get("favorite_num") or 0
            # is_article 只在详情里有，列表接口不返回，顺手一起带出去
            # 分区列表里的 create_at 其实是「最新活跃时间」，不是发布时间；
            # 真正的发布时间只有详情里才有，顺手一起带出去让前端修正
            # 历史/收藏接口给的点赞评论常为 0，这里把详情里的真实值一并带回
            return {"count": int(n or 0),
            "faved": 1 if int(link.get("is_favour") or 0) == 1 else 0,
                    "awarded": 1 if int(link.get("is_award_link") or 0) == 1 else 0,
                    "article": 1 if link.get("is_article") else 0,
                    "created": int(link.get("create_at") or 0),
                    "modified": int(link.get("modify_at") or 0),
                    "up": int(link.get("link_award_num") or link.get("up") or 0),
                    "comment": int(link.get("comment_num") or 0),
                    # 历史接口的 content 里作者/摘要/封面常是空的，一并带回
                    "avatar": ((link.get("user") or {}).get("avatar") or ""),
                    "name": ((link.get("user") or {}).get("username") or ""),
                    "desc": (link.get("description") or ""),
                    "thumb": _pick_thumb(link),
                    # 历史接口的 topics 恒为空数组，分区只能从详情补
                    "topic": ((link.get("topics") or [{}])[0].get("name") or ""),
                    "topic_pic": ((link.get("topics") or [{}])[0].get("pic_url")
                                  or (link.get("topics") or [{}])[0].get("pic") or "")}
        except Exception as e:
            return {"count": 0, "err": str(e)}

    if route == "/api/post":
        lid = g("link_id")
        if not lid:
            return {"error": "缺少 link_id"}
        pages = max(1, min(20, int(g("pages", "1") or 1)))
        first_page = int(g("page", "1") or 1)
        d, r, link, _fl = None, {}, {}, []
        seen = set()
        total_page, has_more = 1, 0
        for i in range(pages):
            d = api(c, "/bbs/app/link/tree",
                    {"link_id": lid, "page": str(first_page + i), "limit": g("limit", "20")}, 20)
            st = d.get("status")
            if st != "ok":
                if not _fl:
                    return {"status": st, "need_login": st == "show_captcha", "msg": d.get("msg", "")}
                break
            r = d.get("result") or {}
            if not link:
                inner = r.get("link") or {}
                link = inner if inner else r
            page_floors = _floors_from_comments(r)
            if not page_floors:
                page_floors = _norm_floors(c.extract_floors(r))
            for f in page_floors:
                cid = str(f.get("commentid") or f.get("floor_num") or "")
                if cid and cid in seen:
                    continue
                seen.add(cid)
                _fl.append(f)
            total_page = int(r.get("total_page") or 1)
            has_more = int(r.get("has_more_floors") or 0)
            if not has_more or first_page + i >= total_page:
                break
        st = d.get("status") if d else "failed"
        return {"status": st, "link": link,
                "floors": _fl,
                "pages_loaded": min(pages, total_page - first_page + 1),
                "total_page": total_page,
                "has_more_floors": has_more,
                "games": _post_games(c, link),
                "meta": {k: r.get(k) for k in ("total_floor_num", "total_page", "has_more_floors",
                                               "sort_filter", "folded_comment_tips")}}

    if route == "/api/floors":
        lid = g("link_id")
        # 正序/倒序其实不需要另换接口：link/tree 的同一页自带 user / top_comment，
        # 排序在本机按 create_at 排。以前走 tree/v2 把它摊平成扁平字段（没有 user 对象），
        # 前端 floorHTML 取 f.user 拿不到头像/昵称/等级，只剩正文。
        d = api(c, "/bbs/app/link/tree",
                {"link_id": lid, "page": g("page", "1"), "limit": g("limit", "50")}, 20)
        st = d.get("status")
        if st != "ok":
            return {"status": st, "need_login": st == "show_captcha", "msg": d.get("msg", "")}
        r = d.get("result") or {}
        floors = _floors_from_comments(r) or _norm_floors(c.extract_floors(r))
        # link/tree 本身不认 sort 参数（实测 4 种取值返回完全一致），
        # 所以正序/倒序只能在本机排。热门走 /api/hotcmt 那个独立接口。
        srt = g("sort")
        if srt in ("time_aes", "time_desc"):
            floors.sort(key=lambda x: x.get("create_at") or 0, reverse=(srt == "time_desc"))
        return {"status": st, "floors": floors,
                "meta": {k: r.get(k) for k in ("total_floor_num", "total_page", "has_more_floors",
                                               "sort_filter", "folded_comment_tips")}}

    if route == "/api/sub":
        # 契约：楼中楼用 root_comment_id + lastval（最后一条已读评论的 id 做游标）
        params = {"root_comment_id": g("root_id") or g("root_comment_id"),
                  "limit": g("limit", "20")}
        lv = g("lastval")
        if lv:
            params["lastval"] = lv
        else:
            params["offset"] = g("offset", "0")
        d = api(c, "/bbs/app/comment/sub/comments", params, 30)
        r = d.get("result") or {}
        cm = r.get("comments") or []
        for x in cm:
            if isinstance(x, dict):
                x["imgs"] = [{"url": im.get("url") or im.get("thumb") or "",
                              "thumb": im.get("thumb") or im.get("url") or "",
                              "w": im.get("width") or 0, "h": im.get("height") or 0}
                             for im in (x.get("imgs") or []) if isinstance(im, dict)]
        return {"status": d.get("status"), "comments": cm,
                "has_more": r.get("has_more"),
                "lastval": (cm[-1].get("commentid") or cm[-1].get("id")) if cm else None}

    if route == "/api/user":
        d = api(c, "/bbs/app/profile/user/profile", {"userid": g("userid")}, 120)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/userposts_v2":
        # 抓包确认：用户帖子列表是 list_v2（不是 list），数据在 result.post_links
        body = {"userid": g("userid"), "offset": g("offset", "0"),
                "limit": g("limit", "30"), "list_type": g("list_type", "all"),
                "dw": "1634.796875"}
        d = api(c, "/bbs/app/profile/user/link/list_v2", body, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "links": _slim_links(r.get("post_links") or []),
                "total_page": r.get("total_page"),
                "user": r.get("user") or {}}

    if route == "/api/userfollow":
        # 关注列表：响应顶层就是数据（follow_list + follow_cnt），不包 result
        _p = {"userid": g("userid")}
        if g("offset") or g("limit"):
            _p["offset"] = g("offset", "0")
            _p["limit"] = g("limit", "20")
        d = api(c, "/bbs/app/profile/following/list", _p, 60)
        lst = d.get("follow_list") or []
        return {"status": d.get("status"), "users": lst,
                "cnt": d.get("follow_cnt") or {}}

    if route == "/api/gamestats":
        # 某用户在某游戏的数据统计：成就进度、时长、已拥有 DLC 等。
        # userid 传小黑盒用户 id 就能查别人（实测 13396418 + CS2 → 36/167）。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        params = {"appid": aid}
        if g("userid"):
            params["userid"] = g("userid")
        d = api(c, "/game/stats/overview", params, 300)
        r = d.get("result") or {}
        ap = r.get("achievement_progress") or {}
        bp = r.get("game_badge_progress") or {}
        ci = r.get("game_clear_info") or {}
        od = r.get("game_owned_dlc") or {}
        fs = r.get("friend_state") or {}
        return {"status": d.get("status"),
                "is_me": bool(r.get("is_me")),
                "steamid": r.get("steamid64") or "",
                "nickname": r.get("nickname") or "",
                "achieved": int(ap.get("achieved_count") or 0),
                "total": int(ap.get("total_count") or 0),
                "headers": r.get("headers") or [],
                # 徽章：Steam 集换式卡牌 / 徽章等级
                "badge": {"name": ((bp.get("badge_detail") or {}).get("name") or ""),
                          "level": str(((bp.get("badge_detail") or {}).get("level") or "0")),
                          "image": ((bp.get("badge_detail") or {}).get("image_url") or ""),
                          "cards": int(bp.get("card_collect_count") or 0),
                          "card_types": int(bp.get("card_type_collect") or 0),
                          "card_total": int(bp.get("card_total_count") or 0),
                          "card_list": [{"name": c.get("name") or "",
                                         "img": c.get("image_url") or c.get("icon_url") or "",
                                         "got": int(c.get("achieved") or 0)}
                                        for c in (bp.get("card_list") or [])]},
                # 通关信息
                "clear": {"is_cleared": bool(ci.get("is_cleared")),
                          "is_story": bool(ci.get("is_story_cleared")),
                          "day": int(ci.get("clear_day") or 0),
                          "month": int(ci.get("clear_month") or 0),
                          "year": int(ci.get("clear_year") or 0)},
                # 已拥有 DLC
                "dlc": {"owned": int(od.get("owned_count") or 0),
                        "total": int(od.get("total_count") or 0),
                        "list": [{ "owned": bool(x.get("owned")),
                                   "name": x.get("name") or "",
                                   "appid": x.get("appid") or x.get("steam_appid") or 0,
                                   "thumb": x.get("thumbnail") or "" }
                                 for x in (od.get("dlcs") or [])]},
                # 成就明细（按稀有度分组，带「该用户是否获得」）
                "ach_groups": [{
                    "rarity": g.get("group_rarity_desc") or "",
                    "achieved": int(g.get("group_achieved") or 0),
                    "total": int(g.get("group_total") or 0),
                    "list": [{"name": a.get("ach_name") or "",
                              "desc": a.get("ach_desc") or "",
                              "icon": a.get("ach_icon") or "",
                              "got": int(a.get("achieved") or 0),
                              "time": int(a.get("achieved_time") or 0)}
                             for a in (g.get("ach_list") or [])]
                } for g in (ap.get("group_list") or [])],
                # Steam 好友相关
                "friends": {
                    "count": int(fs.get("friend_count") or 0),
                    "owned": int(((fs.get("owned_stats") or {}).get("total_count")) or 0),
                    "owned_list": [{"name": ((x.get("steam_info") or {}).get("nickname") or ""),
                                    "avatar": ((x.get("steam_info") or {}).get("avatar") or "") or (x.get("avatar") or ""),
                                    "steamid": x.get("steamid") or "",
                                    "uid": _hb_uid(x.get("jump_to_heybox_page") or "")}
                                   for x in (((fs.get("owned_stats") or {}).get("sample_list")) or [])],
                    "wish": int(((fs.get("wishlist_stats") or {}).get("total_count")) or 0),
                    "wish_list": [{"name": ((x.get("steam_info") or {}).get("nickname") or ""),
                                   "avatar": ((x.get("steam_info") or {}).get("avatar") or "") or (x.get("avatar") or ""),
                                   "steamid": x.get("steamid") or "",
                                   "uid": _hb_uid(x.get("jump_to_heybox_page") or "")}
                                  for x in (((fs.get("wishlist_stats") or {}).get("sample_list")) or [])],
                    "bars": [{"name": ((x.get("steam_info") or {}).get("nickname") or ""),
                              "avatar": ((x.get("steam_info") or {}).get("avatar") or ""),
                              "hour": x.get("play_hour") or "",
                              "desc": x.get("desc") or "",
                              "is_me": bool(x.get("is_me"))}
                             for x in (fs.get("play_progress_bar") or [])]
                }}

    if route == "/api/gameachall":
        # 全量成就：Steam 社区成就页的 valve-ssr-data 里带着完整 schema
        # （name / description / icon / hidden），没有用户获得状态。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        sid = g("steamid") or "0"
        key = "achall:%s:%s" % (aid, sid)
        cv = _cache.get(key)
        if cv and time.time() - cv[0] < 21600:
            return cv[1]
        u = ("https://steamcommunity.com/profiles/" + urllib.parse.quote(str(sid)) +
             "/stats/" + urllib.parse.quote(str(aid)) + "/achievements/?l=schinese")
        items = []
        try:
            req = urllib.request.Request(u, headers={
                "User-Agent": "Mozilla/5.0", "Accept-Language": "zh-CN,zh"})
            raw = urllib.request.urlopen(req, timeout=15).read()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            html = raw.decode("utf-8", "ignore")
            m = re.search(r'id="valve-ssr-data"[^>]*>(.*?)</script>', html, re.S)
            if m:
                blob = m.group(1)
                marker = '\\"achievements\\":['
                i = blob.find(marker)
                if i >= 0:
                    st = i + len(marker) - 1
                    depth, esc, j = 0, False, st
                    while j < len(blob):
                        ch = blob[j]
                        if esc:
                            esc = False
                        elif ch == "\\":
                            esc = True
                        elif ch == "[":
                            depth += 1
                        elif ch == "]":
                            depth -= 1
                            if depth == 0:
                                break
                        j += 1
                    arr = json.loads(blob[st:j + 1].replace('\\"', '"').replace("\\\\", "\\"))
                    base = "https://shared.akamai.steamstatic.com/community_assets/images/apps/" + str(aid) + "/"
                    def _u(x):
                        # 社区页只给文件名，拼社区资源目录才对（economy/image 那条 404）
                        x = x or ""
                        if not x:
                            return ""
                        return x if x.startswith("http") else base + x
                    # 顺带拉全局完成率（同一个 API 免 key），用来把成就按
                    # 「完成率 0~10% / 10~100%」分组 —— 社区页本身没有这个字段
                    pcts = {}
                    try:
                        gu = ("https://api.steampowered.com/ISteamUserStats/"
                              "GetGlobalAchievementPercentagesForApp/v2/?gameid=" +
                              urllib.parse.quote(str(aid)))
                        gd = json.loads(urllib.request.urlopen(
                            urllib.request.Request(gu, headers={"User-Agent": "Mozilla/5.0"}),
                            timeout=12).read().decode("utf-8", "ignore"))
                        for x in (((gd.get("achievementpercentages") or {}).get("achievements")) or []):
                            nm = x.get("name")
                            try:
                                pcts[nm] = float(x.get("percent") or 0)
                            except Exception:
                                pass
                    except Exception:
                        pcts = {}
                    for a in arr:
                        api_name = a.get("api_name") or ""
                        items.append({
                            "name": a.get("name") or api_name,
                            "api": api_name,
                            "desc": a.get("description") or "",
                            "icon": _u(a.get("icon_achieved")),
                            "icon_off": _u(a.get("icon_unachieved")),
                            "hidden": 1 if a.get("hidden") else 0,
                            "percent": pcts.get(api_name, -1),
                        })
        except Exception:
            items = []
        res = {"status": "ok", "count": len(items), "list": items}
        if items:
            _cache[key] = (time.time(), res)
        return res

    if route == "/api/steamachuser":
        # 用户×成就解锁数据：Steam 社区成就页（valve-ssr-data）带全量 schema + 全局完成率，
        # 同一页 query state 的 \"achievements\":{ internal_key: {unlocked, unlock_time} } 就是该用户解锁表
        aid = g("appid")
        sid = g("steamid")
        if not aid or not sid:
            return {"status": "error", "msg": "缺少 appid / steamid"}
        key = "steamachuser:%s:%s" % (aid, sid)
        cv = _cache.get(key)
        if cv and time.time() - cv[0] < 3600:
            return cv[1]
        u = ("https://steamcommunity.com/profiles/" + urllib.parse.quote(str(sid)) +
             "/stats/" + urllib.parse.quote(str(aid)) + "/achievements/?l=schinese")
        items = []
        try:
            req = urllib.request.Request(u, headers={
                "User-Agent": "Mozilla/5.0", "Accept-Language": "zh-CN,zh"})
            raw = urllib.request.urlopen(req, timeout=20).read()
            if raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            html = raw.decode("utf-8", "ignore")
            unlocked = {}
            um = '\\"achievements\\":{'
            i = html.find(um)
            if i >= 0:
                st = i + len(um) - 1
                depth, jj = 0, st
                while jj < len(html):
                    ch = html[jj]
                    if ch == '{':
                        depth += 1
                    elif ch == '}':
                        depth -= 1
                        if depth == 0:
                            break
                    jj += 1
                try:
                    obj = json.loads(html[st:jj + 1].replace('\\"', '"').replace('\\\\', '\\'))
                    for k, v in obj.items():
                        unlocked[str(k)] = (bool(v.get("unlocked")), int(v.get("unlock_time") or 0))
                except Exception:
                    pass
            m = re.search(r'id="valve-ssr-data"[^>]*>(.*?)</script>', html, re.S)
            if m:
                blob = m.group(1)
                marker = '\\"achievements\\":['
                i = blob.find(marker)
                if i >= 0:
                    st = i + len(marker) - 1
                    depth, esc, jj = 0, False, st
                    while jj < len(blob):
                        ch = blob[jj]
                        if esc:
                            esc = False
                        elif ch == "\\":
                            esc = True
                        elif ch == "[":
                            depth += 1
                        elif ch == "]":
                            depth -= 1
                            if depth == 0:
                                break
                        jj += 1
                    arr = json.loads(blob[st:jj + 1].replace('\\"', '"').replace("\\\\", "\\"))
                    base = "https://shared.akamai.steamstatic.com/community_assets/images/apps/" + str(aid) + "/"

                    def _u(x):
                        x = x or ""
                        if not x:
                            return ""
                        return x if x.startswith("http") else base + x

                    pcts = {}
                    try:
                        gu = ("https://api.steampowered.com/ISteamUserStats/"
                              "GetGlobalAchievementPercentagesForApp/v2/?gameid=" +
                              urllib.parse.quote(str(aid)))
                        gd = json.loads(urllib.request.urlopen(
                            urllib.request.Request(gu, headers={"User-Agent": "Mozilla/5.0"}),
                            timeout=12).read().decode("utf-8", "ignore"))
                        for x in (((gd.get("achievementpercentages") or {}).get("achievements")) or []):
                            try:
                                pcts[x.get("name")] = float(x.get("percent") or 0)
                            except Exception:
                                pass
                    except Exception:
                        pcts = {}
                    for a in arr:
                        ik = str(a.get("internal_key") or "")
                        g0, t0 = unlocked.get(ik, (False, 0))
                        items.append({
                            "name": a.get("name") or a.get("api_name") or "",
                            "api": a.get("api_name") or "",
                            "desc": a.get("description") or "",
                            "icon": _u(a.get("icon_achieved")),
                            "icon_off": _u(a.get("icon_unachieved")),
                            "hidden": 1 if a.get("hidden") else 0,
                            "percent": pcts.get(a.get("api_name"), -1),
                            "got": 1 if g0 else 0,
                            "time": t0,
                        })
        except Exception:
            items = []
        res = {"status": "ok", "count": len(items), "list": items}
        if items:
            _cache[key] = (time.time(), res)
        return res

# ── 抓包新接口（app_cookie 那一批） ─────────────────────────
    if route == "/api/gamertt":
        # 联机延迟：在线模式 / 各区 RTT / 你的出口位置
        d = api(c, "/proxy/game_rtt_info/", {"appid": g("appid")}, 300)
        r = d.get("result") or {}
        loc = r.get("location") or {}
        return {"status": d.get("status"),
                "mode": r.get("online_mode") or "",
                "game": r.get("game_name") or "",
                "city": loc.get("city_name") or "",
                "isp": loc.get("location_name") or "",
                "rtt": [{"region": x.get("region") or "", "ms": int(x.get("rtt") or 0)}
                        for x in (r.get("region_rtt") or [])][:20]}

    if route == "/api/chatstate":
        # 好友在线数（PC 聊天服务给的汇总）
        d = api(c, "/chatroom/account/get_user_some_info",
                {"userid": g("userid") or CONFIG.get("heybox_id") or ""}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "friend": int(r.get("friend_num") or 0),
                "online": int(r.get("friend_online_num") or 0),
                "state": int(r.get("online_state") or 0)}

    if route == "/api/wikirecent":
        # 百科最近编辑；按游戏名过滤（不传就返回全部）
        d = api(c, "/wiki/get_wiki_operation_record/", {}, 300)
        r = d.get("result") or {}
        want = (g("game") or "").strip()
        out = []
        for x in (r.get("record_list") or []):
            gn = x.get("game_name") or ""
            if want and want not in gn and gn not in want:
                continue
            out.append({"game": gn,
                        "obj": x.get("obj_name") or "",
                        "type": x.get("obj_type_cn") or "",
                        "opt": x.get("opt") or "",
                        "time": x.get("update_time") or "",
                        "desc": x.get("update_desc") or "",
                        "icon": x.get("game_icon") or ""})
        return {"status": d.get("status"), "list": out[:20]}

    if route == "/api/steamfriends":
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/account/steam_friends_v2/",
                {"userid": uid, "offset": g("offset", "0"), "limit": g("limit", "200")}, 300)
        r = d.get("result") or {}
        out = []
        for x in (r.get("friends") or [])[:200]:
            out.append({"name": x.get("nickname") or x.get("username") or "",
                        "avatar": x.get("avatar") or "",
                        "steamid": x.get("steamid") or "",
                        "state": x.get("state") or x.get("personastate") or 0})
        return {"status": d.get("status"), "count": int(r.get("friends_count") or len(out)), "list": out}

    if route == "/api/morelike":
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        d = api(c, "/game/morelike/app",
                {"appid": aid, "offset": g("offset", "0"), "limit": g("limit", "18")}, 900)
        r = d.get("result") or {}
        out = []
        for x in (r.get("apps") or [])[:24]:
            out.append({"appid": x.get("appid") or x.get("steam_appid") or "",
                        "name": x.get("name") or "",
                        "image": x.get("image") or x.get("header_image") or "",
                        "score": x.get("score") or ""})
        return {"status": d.get("status"), "list": out}

    if route == "/api/consolegame":
        d = api(c, "/game/console/get_game_detail/", {"appid": g("appid")}, 900)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "name": r.get("game_name") or "",
                "follow": int(r.get("follow_num") or 0),
                "online": str(r.get("user_num") or ""),
                "platforms": [{"name": p2.get("name") or "", "price": p2.get("price") or "",
                               "url": p2.get("url") or ""}
                              for p2 in (r.get("platforms_url") or [])][:8],
                "desc": (r.get("share_desc") or "")[:200]}

    if route == "/api/gameservers":
        d = api(c, "/account/game_servers/", {}, 600)
        r = d.get("result") or {}
        # bind_infos 里是「可绑定的游戏列表」：display_text 游戏名 / tips_desc 说明 /
        # shrink_logo_img 小图标；没有绑定状态字段，就按游戏条目展示
        return {"status": d.get("status"),
                "bind": [{"name": x.get("display_text") or "",
                          "desc": x.get("tips_desc") or "",
                          "icon": x.get("shrink_logo_img") or "",
                          "appid": str(x.get("app_id") or "")}
                         for x in (r.get("bind_infos") or []) if x.get("display_text")][:40]}

    if route == "/api/mycomments":
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/account/my_comment_list",
                {"userid": uid, "offset": g("offset", "0"), "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        # 这个接口是「我的游戏评价」：th_list 只是统计口径（0款/总时长…），
        # 真正的条目在 game_list 里
        out = []
        for x in (r.get("game_list") or []):
            if not isinstance(x, dict):
                continue
            out.append({"appid": str(x.get("appid") or x.get("steam_appid") or ""),
                        "name": x.get("name") or x.get("game_name") or "",
                        "image": x.get("image") or x.get("header_image") or "",
                        "score": str(x.get("score") or x.get("game_score") or ""),
                        "text": (x.get("text") or x.get("desc") or x.get("comment") or "")[:160],
                        "time": x.get("create_at") or x.get("time") or 0})
        stats = [{"desc": x.get("desc") or "", "value": x.get("value") or ""}
                 for x in (r.get("th_list") or []) if isinstance(x, dict)]
        return {"status": d.get("status"), "count": len(out), "list": out, "stats": stats}

    if route == "/api/accounthome":
        d = api(c, "/account/home_v2/", {}, 120)
        r = d.get("result") or {}
        ad = r.get("account_detail") or {}
        return {"status": d.get("status"),
                "name": ad.get("username") or "",
                "level": int((ad.get("level_info") or {}).get("level") or 0),
                "following": int(r.get("following_count") or 0),
                "task": r.get("task_desc") or "",
                "task_info": r.get("task_info") or {}}

    if route == "/api/posttree":
        lid = g("link_id")
        if not lid:
            return {"status": "error", "msg": "缺少 link_id"}
        d = api(c, "/bbs/app/link/tree/v2",
                {"link_id": lid, "limit": g("limit", "20"), "offset": g("offset", "0")}, 60)
        r = d.get("result") or {}
        cm = (r.get("comment") or {})
        groups = cm.get("comments") or []
        out = []
        for grp in groups:
            holders = grp if isinstance(grp, list) else [grp]
            for holder in holders:
                if not isinstance(holder, dict):
                    continue
                items = holder.get("comment")
                if not items:
                    continue
                for it in arr0(items):
                    if not isinstance(it, dict):
                        continue
                    out.append({"floor": it.get("floor_num") or 0,
                                "id": it.get("commentid") or "",
                                "text": it.get("text") or "",
                                "up": int(it.get("up") or 0),
                                "child_num": int(it.get("child_num") or 0),
                                "ip": it.get("ip_location") or "",
                                "time": it.get("create_at") or 0,
                                "top": 1 if it.get("is_top") else 0,
                                "user": (it.get("user") or {})})
        return {"status": d.get("status"), "count": len(out), "list": out}

    if route == "/api/gamefilter":
        d = api(c, "/game/get_game_list_v3/", {"limit": "1"}, 3600)
        r = d.get("result") or {}
        def _kv(x):
            if isinstance(x, dict):
                k = x.get("key") or ""
                dsc = x.get("desc")
                if isinstance(dsc, list):
                    dsc = " ".join(str(y) for y in dsc)
                return {"key": str(k), "desc": str(dsc or k)}
            return {"key": str(x), "desc": str(x)}

        def _list(key):
            v = r.get(key)
            if isinstance(v, dict):
                v = v.get("filters") or v.get("list") or []
            if not isinstance(v, list):
                return []
            return [_kv(x) for x in v][:24]

        return {"status": d.get("status"),
                "heads": _list("filter_head"),
                "sorts": _list("sort_types"),
                "region": _list("filter_region")}

    if route == "/api/steambg":
        # Steam 个人主页里的「动画迷你背景」视频（steam 主页 HTML 里带 .webm/.mp4）
        sid = g("steam_id") or ""
        if not sid:
            return {"status": "error", "msg": "缺少 steam_id"}

        def _fetch_bg():
            import urllib.request as _u, gzip as _gz, re as _re, time as _t
            ua = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                  "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
            url = "https://steamcommunity.com/profiles/%s/?l=schinese" % sid
            last = ""
            for attempt in range(2):
                try:
                    req = _u.Request(url, headers={
                        "User-Agent": ua, "Accept-Encoding": "gzip",
                        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                        "Referer": "https://steamcommunity.com/"})
                    raw = _u.urlopen(req, timeout=15).read()
                    try:
                        html = _gz.decompress(raw).decode("utf-8", "ignore")
                    except Exception:
                        html = raw.decode("utf-8", "ignore")
                    webm = _re.findall(r"https?://[^\"')\s]+\.webm", html)
                    mp4 = _re.findall(r"https?://[^\"')\s]+\.mp4", html)
                    return {"status": "ok",
                            "webm": webm[0] if webm else "",
                            "mp4": mp4[0] if mp4 else ""}
                except Exception as e:
                    last = str(e)[:80]
                    _t.sleep(3)
            return {"status": "error", "msg": last}

        # Steam 对同一 IP 很快 429，所以「成功过就落盘缓存」，之后优先用缓存
        import os as _os
        _cpath = _os.path.join(_os.environ.get("XHH_DATA") or _os.path.dirname(_os.path.abspath(__file__)),
                              "steam_bg_cache.json")
        def _load_cache():
            try:
                import json as _json
                return _json.load(open(_cpath, encoding="utf-8"))
            except Exception:
                return {}
        def _save_cache(obj):
            try:
                import json as _json
                _json.dump(obj, open(_cpath, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
            except Exception:
                pass
        try:
            got = cached("steambg:" + sid, 86400, _fetch_bg)
            if got.get("status") == "ok" and (got.get("webm") or got.get("mp4")):
                cache = _load_cache()
                cache[sid] = got
                _save_cache(cache)
                return got
            cache = _load_cache()
            if sid in cache:
                return dict(cache[sid], cached=True)
            return got
        except Exception as e:
            cache = _load_cache()
            if sid in cache:
                return dict(cache[sid], cached=True)
            return {"status": "error", "msg": str(e)[:80]}

    if route == "/api/epicfree":
        return cached("epicfree", 1800, _epic_free_games)
    if route == "/api/epicsale":
        return cached("epicsale", 21600, _epic_sale)

    if route == "/api/daily":
        return _daily_payload(g("force") == "1")

    if route == "/api/gamerank":
        # 游戏榜单：最受欢迎 / 最受期待 / 当前在线 / 商城热销 / 折扣 …（带平台与筛选）
        params = {"offset": g("offset", "0"), "limit": g("limit", "30")}
        for src, dst in (("sort", "sort_type"), ("platform", "filter_head"),
                         ("tag", "filter_tag"), ("price", "filter_price"),
                         ("price_range", "filter_price_range"),
                         ("score", "filter_score"),
                         ("release", "filter_release"), ("os", "filter_os"),
                         ("deck", "filter_steam_deck"), ("dlc", "show_dlc"),
                         ("disc", "filter_discount_range"), ("price_range", "filter_price_range")):
            v = g(src)
            if v:
                params[dst] = v
        ck = "gamerank:" + json.dumps(params, sort_keys=True, ensure_ascii=False)
        d = cached(ck, 180, lambda: api(c, "/game/get_game_list_v3/", params, 60))
        r = d.get("result") or {}
        out = []
        for x in (r.get("games") or []):
            # 主机游戏的价格挂在 platform_infos[].price 里（带区服），PC 在顶层 price
            pinfo = None
            for pi in (x.get("platform_infos") or []):
                pr0 = pi.get("price") or {}
                if pr0.get("current"):
                    pinfo = pr0
                    break
            price_src = x.get("price") or pinfo or {}
            out.append({
                "appid": str(x.get("appid") or x.get("steam_appid") or ""),
                "steam_appid": str(x.get("steam_appid") or ""),
                "name": x.get("name") or "",
                "icon": x.get("appicon") or "",
                "image": x.get("image") or "",
                "score": x.get("score") or "",
                "follow": x.get("follow_num") or 0,
                "online": x.get("online_player") or "",
                "price": price_src.get("current") or "",
                "initial": price_src.get("initial") or "",
                "discount": price_src.get("discount") or 0,
                "lowest_price": price_src.get("lowest_price") or "",
                "is_lowest": price_src.get("is_lowest") or 0,
                "deadline": price_src.get("deadline_date") or "",
                "region": price_src.get("region_name") or "",
                # ── 以下为原先没上卡片的字段 ──
                "release_date": x.get("release_date") or x.get("release_date_desc") or "",
                "release_ts": x.get("release_timestamp") or 0,
                "is_release": bool(x.get("is_release")),
                "week_change": x.get("week_peak_change") or 0,
                "peak_max": (x.get("history_peak_max") or {}).get("PeakMax") or 0,
                "peak_max_time": (x.get("history_peak_max") or {}).get("PeakTime") or 0,
                "has_achievement": bool(x.get("has_achievement")),
                "followed": str(x.get("follow_state") or "") in ("following", "followed"),
                "tags": [t.get("desc") for t in (x.get("special_tags_v2") or []) if t.get("desc")],
                "platforms": x.get("platforms") or [],
                "heybox_price": x.get("heybox_price") or {},
                "owned": str(x.get("is_owned") or "") == "1",
                "is_free": bool(x.get("is_free")),
            })
        return {"status": d.get("status"), "list": out,
                "sorts": r.get("sort_types") or [],
                "platforms": (r.get("filter_head") or {}).get("filters") or [],
                "filters": r.get("filters") or []}

    if route == "/api/steamoverview":
        # Steam 玩家概览 + 四个展柜（成就 / 徽章 / 完美通关 / 稀有成就）
        sid = g("steam_id") or ""
        uid2 = g("userid") or CONFIG.get("heybox_id") or ""
        pre_friends = None
        if not sid:
            # 关键：/account/info/ 只认登录账号，传别人的 id 也会返回自己；
            # 但 steam_friends_v2 的 summary_url 里第一个 steamid 就是这个人本人
            try:
                fr0 = api(c, "/account/steam_friends_v2/", {"userid": uid2}, 600).get("result") or {}
                urls = fr0.get("summary_url") or []
                if urls:
                    import re as _re
                    m = _re.search(r"steamids=(\d{17})", str(urls[0]))
                    if m:
                        sid = m.group(1)
                pre_friends = _shape_friends(fr0)
            except Exception:
                sid = ""
        if not sid:
            # 兜底：自己的账号还能用 /account/info/
            try:
                ai = api(c, "/account/info/", {"heybox_id": uid2}, 600).get("result") or {}
                si = ai.get("steam_id_info") or {}
                if str(si.get("steamid") or "") == str(CONFIG.get("steam_id") or si.get("steamid") or ""):
                    sid = str(si.get("steamid") or "")
            except Exception:
                sid = ""
        if not sid:
            return {"status": "error", "msg": "该用户未绑定 Steam"}
        # 概览与好友并行拉取（原来串行，等于两次 RTT）
        import threading as _th
        _box = {}
        def _get_overview():
            # 网页 cookie 调这个接口永远只返回「自己」，要看别人的 Steam 资料
            # 必须用 App 登录态 + 移动端头（抓包验证过：app_cookie 能拿到别人的昵称/价值/时长）
            # userid 是关键：不带 userid 永远返回自己，带目标用户 userid 才返回别人
            params = {"heybox_id": CONFIG.get("heybox_id") or uid2, "userid": uid2,
                      "steam_id": sid, "x_app": "heybox", "x_os_type": "iOS",
                      "x_client_version": "1.3.390", "x_client_type": "mobile"}
            try:
                ck = CONFIG.get("app_cookie") or CONFIG.get("cookie") or ""
                c3 = XhhClient(heybox_id=CONFIG.get("heybox_id") or "", cookie=ck, delay=0.2)
                _box["ov"] = c3.request("/game/steam/get_player_overview_v2", params)
            except Exception:
                try:
                    _box["ov"] = api(c, "/game/steam/get_player_overview_v2",
                                     {"heybox_id": uid2, "steam_id": sid}, 300)
                except Exception:
                    _box["ov"] = {}
        def _get_friends():
            if pre_friends is not None:
                _box["fr"] = pre_friends
                return
            # XhhClient 不是线程安全的，这里另开一个实例
            try:
                c2 = XhhClient(heybox_id=CONFIG.get("heybox_id") or "",
                               cookie=CONFIG.get("cookie") or "", delay=0.2)
                _box["fr"] = _steam_friends(c2, uid2)
            except Exception:
                _box["fr"] = []
        t1 = _th.Thread(target=_get_overview, daemon=True)
        t2 = _th.Thread(target=_get_friends, daemon=True)
        t1.start(); t2.start(); t1.join(20); t2.join(10)
        d = _box.get("ov") or {}
        r = d.get("result") or {}
        info = r.get("steam_id_info") or {}
        sc = r.get("showcases") or {}
        ach = sc.get("achieve") or {}
        badge = sc.get("badge") or {}
        comp = sc.get("completionist") or {}
        rare = sc.get("rarest_achievement") or {}
        return {"status": d.get("status"),
                "steam_id": sid,
                "profile": {
                    "name": info.get("nickname") or "",
                    "avatar": info.get("avatar") or "",
                    "animated_avatar": info.get("animated_avatar") or "",
                    "steam_avatar": info.get("avatar") or "",
                    "level": info.get("level") or 0,
                    "level_icon": info.get("level_icon") or "",
                    "frame": info.get("avatar_frame") or "",
                    "bg_color": info.get("head_image_color") or "",
                    "head_image": info.get("head_image") or "",
                    "country": info.get("country") or "",
                    "flag": info.get("country_flag") or "",
                    "signature": info.get("individuality_signature") or "",
                    "account_year": info.get("account_year") or "",
                    "total_time": int(info.get("total_player_time") or 0),
                    "friend_code": info.get("friend_code") or "",
                    "steam_id": sid,
                },
                "overview": r.get("game_overview") or [],
                "games": [{"appid": str(x.get("steam_appid") or ""),
                           "name": x.get("name") or "",
                           "image": x.get("image") or "",
                           "icon": x.get("appicon") or ""}
                          for x in (r.get("game_list") or [])[:12]],
                "game_count": r.get("game_count") or 0,
                "achieve": {"count": ach.get("achive_count") or ach.get("achieve_count") or 0,
                            "percent": ach.get("achieve_percent") or "",
                            "list": [{"name": x.get("name") or "", "icon": x.get("icon") or "",
                                      "gray": x.get("icongray") or "",
                                      "desc": x.get("desc") or "", "full": x.get("full_desc") or "",
                                      "percent": x.get("achieved_percent") or "",
                                      "achieved": int(x.get("achieved") or 0),
                                      "time": x.get("unlocktime") or 0,
                                      "point": x.get("point") or 0}
                                     for x in (ach.get("achieve_list") or [])[:36]]},
                "badge": {"count": badge.get("badge_count") or 0,
                          "list": [{"name": x.get("name") or "", "icon": x.get("icon") or "",
                                    "desc": x.get("desc") or "", "xp": x.get("xp") or 0,
                                    "level": x.get("level") or 0}
                                   for x in (badge.get("badge_list") or [])[:36]]},
                "completionist": {"stat": comp.get("completionist_stat") or [],
                                  "games": [{"appid": x.get("appid") or "", "name": x.get("name") or "",
                                             "icon": x.get("icon") or x.get("logo") or "",
                                             "percent": x.get("percent") or x.get("complete_percent") or ""}
                                            for x in (comp.get("completionist_games") or [])[:12]]},
                "friends": _box.get("fr") or [],
                "equipped": _steam_equipped(sid),
                "rare": {"stat": rare.get("rarest_achievement_stat") or [],
                         "imgs": rare.get("RarestAchievementImages") or []}}

    if route == "/api/steamreview":
        # Steam 上的一条热评（小黑盒会给一句话摘录）
        d = api(c, "/bbs/app/link/steam/game/user_review", {"appid": g("appid")}, 3600)
        r = d.get("result") or {}
        return {"status": d.get("status"), "text": (r.get("steam_review") or "").strip()}

    if route == "/api/myreview":
        d = api(c, "/bbs/app/link/game/comment/mine", {"appid": g("appid")}, 60)
        r = d.get("result") or {}
        _lk = r.get("link") or {}
        return {"status": d.get("status"), "exists": bool(r.get("exists")),
                "impression": r.get("impression_score") or 0,
                "linkid": str(_lk.get("linkid") or "") if isinstance(_lk, dict) else "",
                "link": _lk if isinstance(_lk, dict) else {}}

    if route == "/api/dimlabels":
        # 评分维度的 5 档文案（用于「印象评分」把分数翻译成词）
        d = api(c, "/game/multidimensional_score/dimension_list", {"appid": g("appid")}, 86400)
        res = d.get("result") or {}
        return {"status": d.get("status"),
                "dims": [{"id": x.get("dimension_id"), "name": x.get("dimension_name"),
                          "labels": x.get("default_label_map") or {}}
                         for x in (res.get("dimension_list") or [])]}

    if route == "/api/prices":
        # 全区价格 / 价格趋势（点「全区价格/趋势」时用）
        pk = g("package_id", "")
        gp_q = {"appid": g("appid"), "offset": "0", "limit": "60"}
        if pk:
            gp_q["package_id"] = pk
        gp = api(c, "/game/get_game_global_prices/v3", gp_q, 900).get("result") or {}
        cc = (g("cc", "cn") or "cn").lower()
        hp_q = {"appid": g("appid"), "offset": "0", "limit": "200", "cc": cc}
        if pk:
            hp_q["package_id"] = pk
        hp = api(c, "/game/get_game_prices/history/v2", hp_q, 900).get("result") or {}
        regs = []
        for x in (gp.get("prices") or []):
            regs.append({
                "region": x.get("region") or x.get("region_name") or x.get("name") or "",
                "cc": (x.get("cc") or "").upper(),
                "rcc": (x.get("cc") or "").lower(),
                "flag": x.get("image") or "",
                "current": str(x.get("current") or ""),
                "initial": str(x.get("initial") or ""),
                "disc": int(x.get("discount") or 0),
                "lowest": int(x.get("is_lowest") or 0),
                "value": x.get("final_value") or "",
                "cur_local": x.get("final_amount") or "",
                "was_local": x.get("initial_amount") or "",
                "low_price": str(x.get("lowest_price") or ""),
                "cur_local": x.get("final_amount") or "",
                "was_local": x.get("initial_amount") or "",
                "low_price": str(x.get("lowest_price") or ""),
            })
        hist = []
        for x in (hp.get("prices") or []):
            hist.append({"t": int(x.get("date") or 0),
                         "p": float(x.get("price") or x.get("rmb_price") or 0),
                         "rmb": float(x.get("rmb_price") or 0),
                         "cur": x.get("currency") or "",
                         "d": int(x.get("discount") or 0)})
        li = hp.get("lowest_info") or {}
        return {"status": "ok", "regions": regs, "history": hist, "cc": cc,
                "currency": (hist[-1].get("cur") if hist else "") or "",
                "lowest": {"price": str(li.get("price") or ""), "date": str(li.get("date") or "")},
                "versions": [{"key": v.get("key"), "desc": v.get("desc") or v.get("name") or "",
                              "on": bool(v.get("checked"))}
                             for v in (gp.get("versions") or []) if isinstance(v, dict)]}

    if route == "/api/playtime":
        # 时长统计：小黑盒时长分布 + 通关时长
        d = api(c, "/game/get_game_playtime_detail", {"appid": g("appid")}, 3600).get("result") or {}
        pt = d.get("play_time") or {}
        gt = d.get("game_time") or {}
        return {"status": "ok",
                "table": [{"h": x.get("name"), "v": x.get("value")} for x in (pt.get("table") or [])],
                "summary": [{"k": x.get("key"), "v": x.get("value")} for x in (pt.get("data") or [])],
                "hltb": {"url": gt.get("url") or "",
                         "rows": [{"k": x.get("key"), "v": x.get("value")} for x in (gt.get("data") or [])]}}

    if route == "/api/firm":
        # 开发商 / 发行商 / 系列 的二级页：dvpid 或 fid 由前端从 menu_v2 的 prot 里取
        dvpid, fid = g("dvpid"), g("fid")
        if dvpid:
            home = api(c, "/game/developers/home", {"dvpid": dvpid}, 1800).get("result") or {}
            sort_key = g("sort", "")
            raw, off = [], 0
            while off < 90:
                qq = {"dvpid": dvpid, "offset": str(off), "limit": "30"}
                if sort_key:
                    qq["sort"] = sort_key
                chunk = api(c, "/game/developers/game_list", qq, 900).get("result") or {}
                part = chunk.get("games") or []
                raw.extend(part)
                if len(part) < 30:
                    break
                off += 30
            gl = {"games": raw}
            return {"status": "ok", "name": home.get("name") or "",
                    "follows": int(home.get("follows") or 0),
                    "bg": home.get("bg_img") or "",
                    "logo": home.get("img_url") or home.get("avatar") or "",
                    "desc": (home.get("desc") or "")[:200],
                    "color": home.get("background_color") or "",
                    "recommend": _firm_games([x.get("game") for x in (home.get("recommend_games") or [])
                                              if isinstance(x, dict)]),
                    "filters": (lambda ks: ks or ["all", "discount", "newest"])(
                        [f.get("key") for f in (home.get("game_sort_filters") or [])]),
                    "games": _firm_games(gl.get("games"))}
        if fid:
            info = api(c, "/game/franchise/info", {"fid": fid}, 1800).get("result") or {}
            fi = info.get("franchise_info") or {}
            want = int(fi.get("game_count") or 0) or 40
            # 这个接口每次最多给 30 条，靠 offset 翻页；按 game_count 全部取回
            raw, off = [], 0
            while off < min(want, 120):
                chunk = api(c, "/game/franchise/game_list",
                            {"fid": fid, "offset": str(off), "limit": "30"}, 900).get("result") or {}
                part = chunk.get("game_list") or []
                raw.extend(part)
                if len(part) < 30:
                    break
                off += 30
            return {"status": "ok", "name": fi.get("fname") or "",
                    "follows": int(fi.get("follow_num") or 0), "bg": fi.get("image") or "",
                    "logo": fi.get("ficon") or "", "desc": (fi.get("desc") or "")[:200],
                    "color": fi.get("color") or "",
                    "total": want, "games": _firm_games(raw)}
        return {"status": "error", "msg": "缺少 dvpid 或 fid"}

    if route == "/api/mc":
        # MetaCritic 媒体评分（详情页信息行里那一格）
        d = api(c, "/game/get_meta_critic_detail", {"appid": g("appid")}, 1800)
        r = d.get("result") or {}
        sm = r.get("summary") or {}
        revs = []
        for x in (r.get("reviews") or []):
            revs.append({"score": str(x.get("meta_score") or ""),
                         "media": x.get("media_name") or "",
                         "date": x.get("publish_time") or "",
                         "text": (x.get("review_cn") or x.get("review_zh") or "")[:600],
                         "text_en": (x.get("review_en") or "")[:600],
                         "icon": x.get("media_icon") or ""})
        return {"status": d.get("status"),
                "score": sm.get("meta_score") or "",
                "total": int(sm.get("total_count") or 0),
                "pos": int(sm.get("positive_count") or 0),
                "neu": int(sm.get("neutral_count") or 0),
                "neg": int(sm.get("negative_count") or 0),
                "reviews": revs}

    if route == "/api/gameextra":
        # 游戏详情扩展数据：各区定价 / 价格历史+史低 / 时长分布 / MC 评分 /
        # 捆绑包 / 好友时长排行 / 愿望单好友。一次并行取回，避免详情页打 7 个请求。
        aid = g("appid")
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        ck = "extra:%s:%s" % (aid, uid)

        _errs = {}

        def _one(path, params):
            try:
                d = api(c, path, params, 600)
                if d.get("status") != "ok":
                    _errs[path] = str(d.get("status")) + ' ' + str(d.get("msg") or '')[:40]
                return d.get("result") or {}
            except Exception as ex:
                _errs[path] = str(ex)[:60]
                return {}

        def _build():
            jobs = {
                "gp":       ("/game/get_game_global_prices/v3", {"appid": aid}),
                "hist":     ("/game/get_game_prices/history/v2", {"appid": aid}),
                "ptime":    ("/game/get_game_playtime_detail", {"appid": aid}),
                "mc":       ("/game/get_meta_critic_detail", {"appid": aid}),
                "bundle":   ("/game/get_game_bundles/", {"steam_appid": aid, "limit": "12", "offset": "0"}),
                "rank":     ("/game/stats/play_rank", {"appid": aid, "userid": uid}),
                "rank2w":   ("/game/stats/play_2week_rank", {"appid": aid, "userid": uid}),
                "wish":     ("/game/stats/friend_wishlist", {"appid": aid, "userid": uid}),
            }
            # 串行取（并行会让同一个客户端被多线程共用，容易触发风控返回空）
            res = {}
            for k, (p2, q2) in jobs.items():
                res[k] = _one(p2, q2)
            return res

        e = cached(ck, 600, _build)

        # ── 各区定价 ──
        gp = e.get("gp") or {}
        regions = []
        for x in (gp.get("prices") or [])[:60]:
            cc = x.get("cc") or ""
            if not cc:
                continue
            regions.append({"cc": cc, "name": x.get("region_name") or cc,
                            "now": x.get("final_amount") or "",
                            "was": x.get("initial_amount") or "",
                            "disc": int(x.get("discount") or 0)})
        versions = [{"key": v.get("key"), "desc": v.get("desc") or ""}
                    for v in (gp.get("versions") or [])]

        # ── 价格历史 ──
        hist = e.get("hist") or {}
        points = []
        for p3 in (hist.get("prices") or []):
            try:
                points.append({"t": int(p3.get("date") or 0),
                               "p": float(p3.get("price") or 0),
                               "d": int(p3.get("discount") or 0)})
            except Exception:
                pass
        points.sort(key=lambda z: z["t"])
        low = hist.get("lowest_info") or {}

        # ── 时长分布 + 通关时长 ──
        pt = e.get("ptime") or {}
        table = [{"v": int(x.get("name") or 0), "n": int(x.get("value") or 0)}
                 for x in ((pt.get("play_time") or {}).get("table") or [])]
        gt = pt.get("game_time") or {}
        hltb = [{"k": x.get("key") or "", "v": x.get("value") or ""} for x in (gt.get("data") or [])]

        # ── MC 评分 ──
        mc = e.get("mc") or {}
        msum = mc.get("summary") or {}
        reviews = [{"score": str(x.get("meta_score") or ""),
                    "text": (x.get("review_zh") or x.get("review_en") or "")[:180],
                    "icon": x.get("media_icon") or ""}
                   for x in (mc.get("reviews") or [])[:4]]

        # ── 捆绑包 ──
        bundles = []
        for b in ((e.get("bundle") or {}).get("bundles") or [])[:8]:
            pr = b.get("price") or {}
            bundles.append({"name": b.get("name") or "",
                            "image": b.get("image") or b.get("h_src") or "",
                            "count": int(b.get("game_count") or 0),
                            "now": str(pr.get("current") or ""),
                            "was": str(pr.get("initial") or ""),
                            "disc": int(pr.get("discount") or 0),
                            "owned": bool(b.get("has_owned"))})

        # ── 好友排行 ──
        def _rank(key):
            out = []
            for x in ((e.get(key) or {}).get("list") or [])[:20]:
                out.append({"rank": int(x.get("rank") or 0),
                            "name": x.get("nickname") or ((x.get("heybox_info") or {}).get("username") or ""),
                            "avatar": x.get("avatar") or "",
                            "sec": int(x.get("play_second") or 0)})
            return out

        return {"status": "ok", "_errs": _errs,
                "regions": regions, "versions": versions,
                "history": points,
                "lowest": {"date": low.get("date") or "", "price": low.get("price") or "",
                           "disc": int(low.get("discount") or 0)},
                "playtime": {"table": table, "hltb": hltb, "url": gt.get("url") or ""},
                "mc": {"score": msum.get("meta_score") or "",
                       "total": int(msum.get("total_count") or 0),
                       "pos": int(msum.get("positive_count") or 0),
                       "neu": int(msum.get("neutral_count") or 0),
                       "neg": int(msum.get("negative_count") or 0),
                       "reviews": reviews},
                "bundles": bundles,
                "rank": _rank("rank"), "rank2w": _rank("rank2w"),
                "wish": [{"name": x.get("nickname") or ((x.get("heybox_info") or {}).get("username") or ""),
                          "avatar": x.get("avatar") or ""}
                         for x in ((e.get("wish") or {}).get("list") or [])[:20]]}

    if route == "/api/gameachlist":
        # 逐条成就（全量 + 该用户是否获得）。
        # 这个接口必须用 App 的登录态（x_pkey + x_xhh_tokenid），
        # 网页 cookie 会返回「请重新登录」，所以单独建一个客户端。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        app_ck = CONFIG.get("app_cookie") or ""
        if not app_ck:
            return {"status": "error", "msg": "缺少 app_cookie（重新抓一次 App 请求即可）"}
        params = {"appid": aid,
                  "userid": g("userid") or CONFIG.get("heybox_id") or "",
                  "sort_type": g("sort_type", "achieved_time"),
                  "sort_dir": g("sort_dir", "desc"),
                  "x_app": "heybox", "x_os_type": "iOS",
                  "x_client_version": "1.3.390"}
        if g("rarity"):
            params["filter_rarity"] = g("rarity")
        if g("progress"):
            params["filter_progress"] = g("progress")
        ck = "achlist:" + json.dumps(params, sort_keys=True, ensure_ascii=False)

        def _fetch():
            cli = XhhClient(heybox_id=CONFIG.get("heybox_id") or "", cookie=app_ck, delay=0.2)
            return cli.request("/game/stats/ach_list", params)

        d = cached(ck, 300, _fetch)
        r = d.get("result") or {}
        out = []
        for a in (r.get("achieve_list") or []):
            out.append({
                "name": a.get("ach_name") or "",
                "desc": a.get("ach_desc") or "",
                "icon": a.get("ach_icon") or "",
                "level": int(a.get("ach_level") or 0),
                "got": int(a.get("achieved") or 0),
                "percent": float(a.get("achieved_percent") or 0) if a.get("achieved_percent") else -1,
                "hidden": int(a.get("hidden") or 0),
                "time": a.get("achieved_time_desc") or "",
            })
        return {"status": d.get("status"), "msg": d.get("msg", ""),
                "count": len(out), "list": out,
                "clear": r.get("game_clear_info") or {},
                "filters": {"progress": r.get("filter_progress") or {},
                            "rarity": r.get("filter_rarity") or {}}}

    if route == "/api/gameach":
        # 成就：小黑盒侧的 achievement_preview 只在 PC 的 my_app_detail_v3 里，
        # 那个接口一律 relogin。Steam appdetails 能给出成就总数 + 精选成就
        # （带中文本地化名称和图标），用它。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        key = "ach:" + str(aid)
        cv = _cache.get(key)
        if cv and time.time() - cv[0] < 21600:
            return cv[1]
        total, items = 0, []
        u = ("https://store.steampowered.com/api/appdetails"
             "?appids=" + urllib.parse.quote(str(aid)) + "&filters=achievements&l=schinese")
        for _ in range(3):
            try:
                req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
                raw = urllib.request.urlopen(req, timeout=10).read().decode("utf-8", "ignore")
                blob = (json.loads(raw) or {}).get(str(aid)) or {}
                ach = ((blob.get("data") or {}).get("achievements")) or {}
                total = int(ach.get("total") or 0)
                items = ach.get("highlighted") or []
                if total:
                    break
            except Exception:
                pass
            time.sleep(0.3)
        out = []
        for a in items:
            out.append({
                "name": a.get("localized_name") or a.get("name") or "",
                # 成就图标要用 path（完整 URL）；icon 只是文件名，拼不出正确地址
                "icon": a.get("path") or "",
                "hidden": int(a.get("hidden") or 0),
            })
        res = {"status": "ok", "total": total, "list": out}
        if total:
            _cache[key] = (time.time(), res)
        return res

    if route == "/api/gamedlc":
        # DLC 列表：小黑盒没有这个接口（试了十几个路径全 404），
        # 但 Steam 官方的 appdetails 会返回 dlc 的 appid 数组，
        # 拿到 appid 再用小黑盒的 get_game_infos 批量补名称/封面/价格。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        key = "dlc:" + str(aid)
        cached_val = _cache.get(key)
        if cached_val and time.time() - cached_val[0] < 1800:
            return cached_val[1]
        ids = []
        u = ("https://store.steampowered.com/api/appdetails"
             "?appids=" + urllib.parse.quote(str(aid)) + "&filters=basic,dlc&l=schinese")
        # 偶发超时会返回空，空结果不能缓存（否则 30 分钟内一直是 0）
        for attempt in range(3):
            try:
                req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
                raw = urllib.request.urlopen(req, timeout=10).read().decode("utf-8", "ignore")
                blob = (json.loads(raw) or {}).get(str(aid)) or {}
                ids = (blob.get("data") or {}).get("dlc") or []
                if ids:
                    break
            except Exception:
                ids = []
            time.sleep(0.3)
        out = []
        if ids:
            try:
                d = api(c, "/game/get_game_infos",
                        {"appids": ",".join(str(x) for x in ids[:20])}, 600)
                for it in ((d.get("result") or {}).get("base_infos") or []):
                    out.append({
                        "appid": it.get("steam_appid"),
                        "name": it.get("name") or "",
                        "image": it.get("image") or "",
                        "score": it.get("score") or "",
                        "price": it.get("price") or {},
                    })
            except Exception:
                pass
        res = {"status": "ok", "count": len(out), "dlcs": out}
        if out:                      # 只缓存有结果的，避免把「空」记 30 分钟
            _cache[key] = (time.time(), res)
        return res

    if route == "/api/gameinfo":
        # 游戏详情：/game/get_game_detail/ 比 get_game_infos 全得多 ——
        # 带 platforms_list（各平台 name/图标/appid）、purchase_url、
        # user_num（当前在线/史低价格）、screenshots、简介、评分雷达等。
        # 少数 base 才有的字段（发行日期文本/中文支持/分类）用 get_game_infos 补。
        aid = g("appid")
        if not aid:
            return {"status": "error", "msg": "缺少 appid"}
        d = api(c, "/game/get_game_detail/", {"appid": aid}, 300)
        game = (d.get("result") or {}) if d.get("status") == "ok" else {}
        if game:
            try:
                b = api(c, "/game/get_game_infos", {"appids": aid}, 300)
                base = ((b.get("result") or {}).get("base_infos") or [{}])[0]
                for k in ("release_date", "release_timestamp", "chinese_support",
                          "genres", "platform_infos", "free_types", "rich_tags", "is_dlc"):
                    if k not in game and k in base:
                        game[k] = base[k]
            except Exception:
                pass
        else:
            b = api(c, "/game/get_game_infos", {"appids": aid}, 300)
            infos = (b.get("result") or {}).get("base_infos") or []
            game = infos[0] if infos else {}
        return {"status": d.get("status"), "game": game}

    if route == "/api/usergames":
        # 用户的游戏列表（带时长）。实测 userid 对任何人都有效，
        # 不传则返回自己的。
        # 注意：这里不能把变量叫 q —— handle_api 的参数就叫 q，
        # 而 g() 是闭包读它；一旦同名赋值，g("userid") 会去新 dict 里找，
        # 永远取不到值（表现为「看谁都返回自己的数据」）。
        uid_ = g("userid")
        params = {"offset": g("offset", "0"), "limit": g("limit", "24")}
        if uid_:
            params["userid"] = uid_
        d = api(c, "/user/games/list_v2", params, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "games": r.get("games") or [],
                "game_count": r.get("game_count") or 0}

    if route == "/api/friendlist":
        # 好友（聊天室体系）：/chatroom/v2/friend/list 能通，
        # 而 PC 的 /heyboxpc/friend/list 一律 relogin。
        d = api(c, "/chatroom/v2/friend/list", {}, 30)
        r = (d.get("result") or {}).get("friends") or {}
        return {"status": d.get("status"),
                "friends": r.get("friends") or [],
                "rooms": r.get("rooms") or []}

    if route == "/api/userfans":
        d = api(c, "/bbs/app/profile/follower/list",
                {"userid": g("userid"), "offset": g("offset", "0"),
                 "limit": g("limit", "100")}, 60)
        lst = d.get("fans_list") or d.get("follow_list") or d.get("follower_list") or []
        return {"status": d.get("status"), "users": lst,
                "cnt": d.get("follow_cnt") or {},
                "keys": [k for k in d if k != "status"]}

    if route == "/api/userposts":
        d = api(c, "/bbs/app/profile/user/link/list",
                {"userid": g("userid"), "offset": g("offset", "0"), "limit": "10"}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "post": r.get("post") or [],
                "links": _slim_links(r.get("links") or [])}

    if route == "/api/search":
        qq = g("q")
        if not qq:
            return {"status": "empty", "items": []}
        p = {"q": qq, "search_type": g("type", "link"), "offset": g("offset", "0"),
             "limit": "50", "is_pull_down": "0", "dw": "600"}
        if g("topic_id"):
            p["topic_id"] = g("topic_id")
        if g("filter_tag"):
            p["filter_tag"] = g("filter_tag")
        # 搜索页的排序与时间筛选（接口返回里 filter_list 就是这个结构）
        if g("sort"):
            p["sort_filter"] = g("sort")
        if g("time"):
            p["time_range"] = g("time")
        # V273 · 游戏类型筛选（全部/PC/手游/主机，上游 game_type 参数实测有效）
        if g("game_type"):
            p["game_type"] = g("game_type")
        d = api(c, "/bbs/app/api/general/search/v1", p, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "items": r.get("items") or [],
                "filter_list": r.get("filter_list") or [],
                "sort_filter_list": r.get("sort_filter_list") or [],
                "time_range_list": r.get("time_range_list") or [],
                "game_type_list": r.get("game_type_list") or [],
                "bottom_tips": r.get("bottom_tips") or ""}

    if route == "/api/suggest":
        d = api(c, "/bbs/app/api/search/suggestion/v2", {"q": g("q")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "suggestions": r.get("suggestions") or r.get("list") or []}

    if route == "/api/searchwelcome":
        d = api(c, "/bbs/app/api/search/welcome_page/v2", {}, 180)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/community":
        tid = g("id")
        p = {"topic_id": tid} if tid else {}
        d = api(c, "/bbs/app/topic/menu", p, 300)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/community_feeds":
        # 分区信息流。新版接口除了 links 还会给：
        #   filters      → 顶部子菜单（全部/攻略/评测…）+ 发帖按钮文案
        #   banner       → 分区横幅
        #   sort_filter  → 排序切换
        # 这些字段之前被丢掉了，前端只能硬编码菜单，现在原样透传。
        p = {"topic_id": g("id"), "limit": g("limit", "10"), "offset": g("offset", "0")}
        for k in ("sort", "filter_id", "menu_id", "cate_id"):
            if g(k):
                p[k] = g(k)
        d = api(c, "/bbs/app/topic/feeds", p, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or []),
                "filters": r.get("filters") or [],
                "banner": r.get("banner") or [],
                "sort_filter": r.get("sort_filter") or [],
                "lastval": r.get("lastval") or ""}

    if route == "/api/linktime":
        # 列表接口的 create_at 其实是「最后更新时间」，真实发布时间只有
        # /bbs/app/link/tree 才给。前端排序要用它，但单条详情要 ~1.9s，
        # 一页十几条扛不住 —— 这里做批量 + 永久缓存（时间不会变）。
        ids = [x.strip() for x in (g("ids") or "").split(",") if x.strip()][:24]
        res = {}
        favs = {}
        todo = []
        for lid in ids:
            if lid in _LINKTIME:
                ts, fav = _LINKTIME[lid]
                res[lid] = ts
                favs[lid] = fav
            else:
                todo.append(lid)
        if todo:
            try:
                from concurrent.futures import ThreadPoolExecutor
                with ThreadPoolExecutor(max_workers=4) as ex:
                    for lid, ts, fav in ex.map(lambda x: _link_create_at(c, x), todo):
                        _LINKTIME[lid] = (ts, fav)
                        res[lid] = ts
                        favs[lid] = fav
            except Exception:
                for lid in todo:
                    res[lid] = 0
                    favs[lid] = 0
        return {"status": "ok", "times": res, "favs": favs}

    if route == "/api/community_news":
        p = {"topic_id": g("id"), "limit": g("limit", "10")}
        if g("lastval"):
            p["lastval"] = g("lastval")
        d = api(c, "/bbs/app/topic/feeds/news", p, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or r.get("list") or []),
                "lastval": r.get("lastval") or ""}

    if route == "/api/userfull":
        d = api(c, "/bbs/app/profile/user/profile",
                {"userid": g("userid")}, 120)
        return {"status": d.get("status"), "result": d.get("result") or {},
                "share_info": (d.get("result") or {}).get("share_info") or {}}

    if route == "/api/following":
        d = api(c, "/bbs/app/profile/following/list",
                {"userid": g("userid"), "offset": g("offset", "0"), "limit": g("limit", "20")}, 120)
        return {"status": d.get("status"),
                "list": d.get("follow_list") or (d.get("result") or {}).get("follow_list") or [],
                "cnt": d.get("follow_cnt") or (d.get("result") or {}).get("follow_cnt") or {}}

    if route == "/api/followers":
        d = api(c, "/bbs/app/profile/follower/list",
                {"userid": g("userid"), "offset": g("offset", "0"), "limit": g("limit", "20")}, 120)
        return {"status": d.get("status"),
                "list": d.get("follow_list") or (d.get("result") or {}).get("follow_list") or [],
                "cnt": d.get("follow_cnt") or (d.get("result") or {}).get("follow_cnt") or {}}

    if route == "/api/favfolders":
        d = api(c, "/bbs/app/profile/fav/folders", {}, 60)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/unreadnum":
        # 未读汇总：一次给出全部 13 个分类（comment/award/follow/at/
        # game_discount/heychat/team_asst…），比按分类拉列表便宜得多。
        d = api(c, "/bbs/app/user/msg_unread_num", {}, 15)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/messages":
        # kind=system → 系统通知；kind=social → 用户互动（回复/点赞/关注…）
        # 互动走 /bbs/app/user/message，参数是 list_type（不是 message_type，
        # message_type 是响应里区分 1=回复 / 2=赞 的字段）
        kind = g("kind", "system")
        if kind == "social":
            lt = g("ltype", "0")
            # 关注类消息不在 list_type 里（list_type 只认 0/1/2，传 3 直接
            # 返回「无效的message_type」），它要单独用 message_type=4 取。
            mt_ = g("mtype", "")
            params = {"list_type": lt, "offset": g("offset", "0"),
                      "limit": g("limit", "20")}
            if mt_:
                params["message_type"] = mt_
            d = api(c, "/bbs/app/user/message", params, 20)
            r = d.get("result") or {}
            msgs = r.get("messages") or r.get("list") or []
            out = []
            for m in msgs:
                ua = m.get("user_a") or {}
                link = m.get("link") or {}
                mt = m.get("message_type") or m.get("type") or 0
                out.append({
                    "img": ua.get("avatar") or ua.get("avartar") or "",
                    "title": ua.get("username") or "",
                    "text": m.get("comment_a_text") or m.get("text") or "",
                    "obj_content": m.get("comment_b_text") or m.get("link_title") or "",
                    "link_title": m.get("link_title") or link.get("title") or "",
                    "create_at": m.get("timestamp") or m.get("create_at") or 0,
                    # linkid 是 messages 项自己的顶层字段，不在 link 对象里
                    "obj_id": m.get("linkid") or link.get("linkid") or m.get("link_id") or 0,
                    "linkid": str(m.get("linkid") or link.get("linkid") or m.get("link_id") or ""),
                    "weburl": "",
                    "userid": ua.get("userid") or ua.get("user_id") or "",
                    "mtype": mt,
                })
            return {"status": d.get("status"), "list": out,
                    "unread": r.get("message_unread_num") or 0}
        d = api(c, "/bbs/app/message/list",
                {"offset": g("offset", "0"), "limit": g("limit", "20")}, 60)
        r = d.get("result") or {}
        out = []
        for m in (r.get("notifications") or []):
            out.append({
                "img": m.get("img") or "",
                "title": m.get("title") or "",
                "text": m.get("text") or "",
                "obj_content": m.get("obj_content") or "",
                "create_at": m.get("create_at") or 0,
                "obj_id": m.get("obj_id") or 0,
                "obj_type": m.get("obj_type") or "",
                **_jump_of_system_msg(m),
                "mtype": 0,
            })
        return {"status": d.get("status"), "list": out}

    if route == "/api/myposts":
        uid = CONFIG.get("heybox_id") or g("userid")
        d = api(c, "/bbs/app/profile/user/link/list",
                {"userid": uid, "offset": g("offset", "0"), "limit": g("limit", "10")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "links": _slim_links(r.get("links") or r.get("post") or [])}

    # ── 扫码登录 ──────────────────────────────────────
    if route == "/api/qr":
        import qrlogin
        # ?app=pc → 取 PC 客户端专用码，扫码换来的是 /heyboxpc/* 能用的 cookie
        return qrlogin.get_qr("heybox_pc" if g("app") == "pc" else "web")

    if route == "/api/qrstate":
        import qrlogin
        out = qrlogin.poll_state(g("qr") or None)
        if out.get("state") == "ok":
            # 登录成功：把凭据写入 config.json 并热更新 CONFIG
            cookie, uid = out["cookie"], out.get("heybox_id", "")
            is_pc = (qrlogin.state().get("app") == "heybox_pc")
            if is_pc:
                # PC 登录拿到的 cookie 只对 /heyboxpc/* 有效，和网页 cookie 分开放
                CONFIG["pc_cookie"] = cookie
            else:
                CONFIG["cookie"] = cookie
                CONFIG["heybox_id"] = uid
                CLIENT["cookie"] = cookie
                CLIENT["heybox_id"] = uid
            out["app"] = "pc" if is_pc else "web"
            try:
                path = os.path.join(os.environ.get("XHH_DATA") or os.path.dirname(os.path.abspath(__file__)), "config.json")
                data = {}
                if os.path.exists(path):
                    data = json.load(open(path, encoding="utf-8"))
                if is_pc:
                    data["pc_cookie"] = cookie
                else:
                    data["cookie"] = cookie
                    data["heybox_id"] = uid
                json.dump(data, open(path, "w", encoding="utf-8"),
                          ensure_ascii=False, indent=2)
                out["saved"] = True
            except Exception as e:
                out["saved"] = False
                out["save_error"] = str(e)[:120]
            _cache.clear()
        return out

    if route == "/api/logout":
        CONFIG["cookie"] = ""
        CONFIG["heybox_id"] = ""
        CONFIG["pc_cookie"] = ""
        CLIENT["cookie"] = ""
        CLIENT["heybox_id"] = ""
        _locks.clear()
        _cache.clear()
        try:
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
            if os.path.exists(path):
                data = json.load(open(path, encoding="utf-8"))
                data["cookie"] = ""
                data["heybox_id"] = ""
                data["pc_cookie"] = ""
                json.dump(data, open(path, "w", encoding="utf-8"),
                          ensure_ascii=False, indent=2)
        except Exception:
            pass
        return {"ok": True}

    if route == "/api/favours":
        # 收藏：以 App 的 fav/folder/v2/links 为准（默认收藏夹 + 自建收藏夹），
        # web 的 profile/favours 只有 19 条、会漏，作为兜底
        uid = CONFIG.get("heybox_id") or g("userid")
        fc = fast_client()
        if g("refresh"):
            for k in list(_cache.keys()):
                if "fav" in k:
                    _cache.pop(k, None)
        got, seen = [], set()

        def _push(lst):
            for x in lst or []:
                if not isinstance(x, dict):
                    continue
                # fav/folder/v2/links 返回的是 {link:{...}, unread, is_deleted} 包装
                it = x.get("link") if isinstance(x.get("link"), dict) else x
                if not it or it.get("is_deleted") == 1:
                    continue
                lid = it.get("linkid") or it.get("link_id")
                if lid and lid not in seen:
                    seen.add(lid)
                    got.append(it)

        # ① 默认收藏夹（不传 folder_id）
        off, guard = 0, 0
        while off < 300 and guard < 20:
            guard += 1
            r = api(fc, "/bbs/app/profile/fav/folder/v2/links",
                    {"userid": uid, "offset": str(off), "limit": "50"}, 120).get("result") or {}
            ls = r.get("links") or []
            _push(ls)
            if not ls or not r.get("has_next"):
                break
            off += len(ls)

        # ② 自建收藏夹
        try:
            fd = api(fc, "/bbs/app/profile/fav/folders", {"userid": uid}, 600).get("result") or {}
            for f in (fd.get("folders") or []):
                fid = f.get("id")
                if not fid:
                    continue
                off2, guard2 = 0, 0
                while off2 < 300 and guard2 < 20:
                    guard2 += 1
                    r2 = api(fc, "/bbs/app/profile/fav/folder/v2/links",
                             {"userid": uid, "folder_id": str(fid),
                              "offset": str(off2), "limit": "50"}, 180).get("result") or {}
                    ls2 = r2.get("links") or []
                    _push(ls2)
                    if not ls2 or not r2.get("has_next"):
                        break
                    off2 += len(ls2)
        except Exception:
            pass

        # ③ web 平铺列表兜底
        if not got:
            off3 = 0
            while off3 < 200:
                r3 = api(fc, "/bbs/web/profile/favours",
                         {"userid": uid, "offset": str(off3), "limit": "30"}, 45).get("result") or {}
                ls3 = (r3.get("list") if isinstance(r3, dict) else r3) or []
                if not ls3:
                    break
                _push(ls3)
                off3 += len(ls3)
                if len(ls3) < 30:
                    break

        return {"status": "ok", "links": _slim_links(got), "total": len(got)}

    if route == "/api/events":
        # 用户动态（moments）：转发、发帖、点赞等行为流
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/bbs/app/profile/events",
                {"userid": uid, "offset": g("offset", "0"),
                 "limit": g("limit", "20")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "moments": r.get("moments") or [],
                "user": r.get("user") or {}}

    # ── 写接口（真改服务器数据，调用前都要确认登录态）─────────
    if route == "/api/like":
        # 列表卡片点赞：action=add/cancel → award_type 1/0（实测 1=赞、0=取消）
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        lid = g("linkid")
        if not lid:
            return {"ok": False, "msg": "缺少 link_id"}
        atype = "0" if g("action") == "cancel" else "1"
        try:
            d = c.request("/bbs/app/profile/award/link",
                          {"link_id": lid, "award_type": atype}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", ""), "result": d.get("result")}

    if route == "/api/award":
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        lid = g("linkid")
        if not lid:
            return {"ok": False, "msg": "缺少 link_id"}
        try:
            d = c.request("/bbs/app/profile/award/link",
                          {"link_id": lid, "award_type": g("atype", "1")}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", ""), "result": d.get("result")}

    if route == "/api/support":
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        cid = g("commentid")
        if not cid:
            return {"ok": False, "msg": "缺少 comment_id"}
        try:
            d = c.request("/bbs/app/comment/support",
                          {"comment_id": cid, "support_type": g("stype", "1")}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", "")}

    if route == "/api/delcomment":
        # 删除自己的评论/回复：/bbs/app/comment/delete（body: comment_id）
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        cid = g("commentid")
        if not cid:
            return {"ok": False, "msg": "缺少 comment_id"}
        try:
            d = c.request("/bbs/app/comment/delete", {"comment_id": cid}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"), "msg": d.get("msg", "")}

    if route == "/api/comment":
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        lid = g("linkid")
        text = q.get("text", [""])[0]
        _imgs0 = (g("imgs", "") or "").strip()
        if not lid or (not text.strip() and g("is_cy", "0") != "1" and not _imgs0):
            return {"ok": False, "msg": "缺少 link_id 或内容"}
        # web 端抓包确认的 body 格式（普通评论 is_cy=0）：
        #   is_cy & link_id & reply_id=-1 & root_id=-1 & text
        body = {
            "is_cy": g("is_cy", "0") or "0",
            "link_id": lid,
            "reply_id": g("replyid", "-1") or "-1",
            "root_id": g("rootid", "-1") or "-1",
            "text": text,
        }
        # 带图评论：imgs 是分号分隔的图片地址（先走 /api/upload 拿到 url）
        _imgs = g("imgs")
        if _imgs:
            body["imgs"] = _imgs
        try:
            d = c.request("/bbs/app/comment/create", body, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", ""), "result": d.get("result")}

    if route == "/api/games":
        # 个人游戏记录
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/account/game_list/",
                {"userid": uid, "offset": g("offset", "0"),
                 "limit": g("limit", "20"), "sort": g("sort", "")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "games": r.get("game_list") or r.get("list") or r.get("games") or []}

    if route == "/api/mycomments":
        # 个人评测（短评）列表
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/account/my_comment_list",
                {"userid": uid, "platform": g("platform", "steam"),
                 "offset": g("offset", "0"), "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "comments": r.get("comment_list") or r.get("list") or []}

    if route == "/api/topicsearch":
        # 话题搜索（和 general/search 的 link/user 分开）
        d = api(c, "/bbs/app/api/search/topic",
                {"q": g("q"), "offset": g("offset", "0"),
                 "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "topics": r.get("topics") or []}

    if route == "/api/topicicon":
        # 按分区名查图标（帖子 topics 里常只有名字没有图标）
        nm = (g("name") or "").strip()
        if not nm:
            return {"status": "error", "pic": "", "alt": ""}
        d = api(c, "/bbs/app/topic/search", {"q": nm}, 3600)
        tops = (d.get("result") or {}).get("topics") or []

        def _find(pred):
            st = list(tops)
            while st:
                t = st.pop()
                if not isinstance(t, dict):
                    continue
                ch = t.get("children")
                if isinstance(ch, list):
                    st.extend(ch)
                if pred(t):
                    return t
            return None

        found = _find(lambda t: (t.get("name") or "").strip() == nm)
        if not found:
            found = _find(lambda t: (t.get("name") or "").strip() and
                          (nm in (t.get("name") or "") or (t.get("name") or "").strip() in nm))
        if not found:
            return {"status": d.get("status") or "not_found", "pic": "", "alt": ""}
        pic = found.get("small_pic_url") or found.get("pic_url") or ""
        alt = found.get("pic_url") or ""
        return {"status": d.get("status"), "pic": pic, "alt": alt}

    if route == "/api/gamesearch":
        # 契约文档里的 /bbs/app/api/search/game/search 已失效（各种变形都 404），
        # 退回通用搜索并限定类型
        d = api(c, "/bbs/app/api/general/search/v1",
                {"q": g("q"), "search_type": "game",
                 "offset": g("offset", "0"), "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "games": r.get("games") or r.get("game_list") or r.get("items") or [],
                "raw_keys": list(r.keys()) if isinstance(r, dict) else []}

    if route == "/api/creator":
        # 创作者内容列表 / 统计
        if g("link_id"):
            d = api(c, "/bbs/app/author/concept/article/data", {"link_id": g("link_id")}, 120)
            return {"status": d.get("status"), "data": d.get("result") or {}}
        d = api(c, "/bbs/app/author/concept/article/list",
                {"article_type": "all", "artilce_state": "all",
                 "sort_filter": "create_at", "offset": g("offset", "0"),
                 "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "articles": r.get("articles") or r.get("list") or []}

    if route == "/api/draft":
        # 草稿编辑数据
        d = api(c, "/bbs/app/link/edit/info", {"link_id": g("link_id")}, 30)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/mygamecomment":
        # 本人对某款游戏的评测（appid = steam appid）
        d = api(c, "/bbs/app/link/game/comment/mine", {"appid": g("appid")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "result": r,
                "exists": r.get("exists"), "score": r.get("impression_score")}

    if route == "/api/newpost":
        # 创建 / 修改短评（发帖）。edit=1 时带 link_id 表示改已有的
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        appid = g("appid")
        text = q.get("text", [""])[0]
        if not appid or not text.strip():
            return {"ok": False, "msg": "缺少 appid 或正文"}
        content = text.strip()
        # ① web 端发游戏评价必带 topic_ids：从该游戏评价列表第一条的 topics 取
        topic_id = g("topic_id", "")
        if not topic_id:
            try:
                td = api(c, "/bbs/app/link/game/comments",
                         {"appid": appid, "offset": "0", "limit": "1"}, 300)
                tlinks = (td.get("result") or {}).get("links") or []
                if tlinks:
                    tps = tlinks[0].get("topics") or []
                    if tps:
                        topic_id = str(tps[0].get("topic_id") or "")
            except Exception:
                topic_id = ""
        # ② web 写接口正文是富文本 JSON（PR 实测通过的格式）
        rich = json.dumps([{"checked": False, "text": content, "type": "text"}], ensure_ascii=False)
        body = {
            "link_tag": "3",
            "appid": appid,
            "score": g("score", "0") or "0",
            "text": rich,
            "title": content[:50],
            "desc": content[:200],
            "draft": "0",
        }
        if topic_id:
            body["topic_ids"] = topic_id
        if g("edit") == "1":
            body["edit"] = "1"
            body["link_id"] = g("link_id")
        try:
            d = c.request("/bbs/app/api/link/post", body, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", ""), "result": d.get("result")}

    if route == "/api/delpost":
        # 删除短评 / 帖子（不可逆，前端要二次确认）
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        lid = g("link_id")
        if not lid:
            return {"ok": False, "msg": "缺少 link_id"}
        body = {"link_id": lid}
        if g("draft") == "1":
            body["draft"] = "1"
        try:
            d = c.request("/bbs/app/link/delete", body, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", "")}

    if route == "/api/gamecomments":
        # 某款游戏的评测列表（短评）
        params = {"appid": g("appid"), "offset": g("offset", "0"),
                  "limit": g("limit", "10")}
        # 官方筛选：评价星数 / 游玩类型（玩过、想玩）
        if g("filter_star"):
            params["filter_star"] = g("filter_star")
        if g("filter_comtype"):
            params["filter_comtype"] = g("filter_comtype")
        # 排序：1 最新 / 2 有用 / 3 推荐（默认）/ 4 欢乐
        if g("sort_type"):
            params["sort_type"] = g("sort_type")
        d = api(c, "/bbs/app/link/game/comments", params, 60)
        r = d.get("result") or {}
        out = []
        for x in (r.get("links") or []):
            u = x.get("user") or {}
            out.append({
                "linkid": x.get("linkid"),
                "text": x.get("description") or "",
                "score": x.get("score"),
                "happy": int(x.get("happy") or 0),
                "up": int(x.get("up") or 0),
                "down": int(x.get("down") or 0),
                "cmt": int(x.get("comment_num") or 0),
                "create_at": x.get("create_at") or 0,
                "modify_at": x.get("modify_at") or 0,
                "userid": x.get("userid"),
                "username": u.get("username") or "",
                "avatar": u.get("avatar") or "",
                "level": (u.get("level_info") or {}).get("level") or 0,
                "medal": u.get("medal") or [],
                "play_state": x.get("play_state") or "",
                "usp": x.get("user_support_state") or {},
            })
        return {"status": d.get("status"), "list": out,
                "tabs": r.get("tabs") or [], "tags": r.get("semantic_tags") or [],
                "total_page": r.get("total_page") or 0,
                "comment_num": r.get("game_comment_num") or 0,
                "filters": r.get("filters") or []}

    if route == "/api/gamecommentup":
        # V245 · 评价卡片的 有用/没用：/bbs/app/link/game/comment/up + support_type 1/2/0
        if not CONFIG.get("cookie"):
            return {"ok": False, "status": "relogin", "msg": "请重新登录"}
        lid = g("linkid")
        if not lid:
            return {"ok": False, "msg": "缺少 link_id"}
        vote = g("vote", "up")
        stp = {"up": "1", "down": "2", "cancel": "0"}.get(vote)
        if stp is None:
            return {"ok": False, "msg": "未知操作"}
        try:
            d = c.request("/bbs/app/link/game/comment/up",
                          {"link_id": lid, "support_type": stp}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", ""), "result": d.get("result") or {}}

    if route == "/api/drafts":
        d = api(c, "/bbs/app/link/drafts",
                {"offset": g("offset", "0"), "limit": g("limit", "20")}, 30)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or [])}

    if route == "/api/recommend":
        d = api(c, "/bbs/app/profile/recommend/following",
                {"offset": g("offset", "0"), "limit": g("limit", "10")}, 180)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "users": r.get("recommend_list") or r.get("rec_users") or []}

    if route == "/api/x":
        # 探明的扩展接口统一出口，参数按需透传
        key = g("k")
        path = EXTRA_APIS.get(key)
        if not path:
            return {"ok": False, "msg": "未知接口 key", "keys": list(EXTRA_APIS)}
        params = {k: v[0] for k, v in q.items() if k not in ("k",)}
        try:
            d = api(c, path, params, 45)
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        return {"ok": d.get("status") == "ok", "path": path,
                "status": d.get("status"), "msg": d.get("msg", ""),
                "result": d.get("result")}

    if route == "/api/subtopics":
        # 分区列表：订阅 + 为你推荐 + 近期热门，合并去重，都带 small_pic_url 图标
        out, seen = [], set()

        def push(lst):
            for t in (lst or []):
                if not isinstance(t, dict):
                    continue
                tid = t.get("topic_id") or t.get("id")
                name = t.get("name") or t.get("topic_name") or ""
                if not tid or tid in seen:
                    continue
                seen.add(tid)
                out.append({
                    "id": tid,
                    "name": name,
                    "pic": t.get("small_pic_url") or t.get("pic_url") or t.get("pic") or "",
                    "pic_alt": t.get("pic_url") or "",
                })

        # 1) 订阅的分区（来自 banner，顺序就是用户自己的）
        db = api(c, "/bbs/app/feeds/banner", {}, 300)
        tb = ((db.get("result") or {}).get("topic_banner") or {})
        push(tb.get("subscribed_topics"))

        # 2) 分类接口里的「为你推荐」「近期热门」「全部分类」
        dc = api(c, "/bbs/app/topic/categories", {}, 300)
        rc = dc.get("result") or {}
        push(rc.get("subscribed_topics"))
        for key in ("recommend_for_user_topics", "latest_hot_topics"):
            grp = rc.get(key) or {}
            if isinstance(grp, dict):
                push(grp.get("children"))
        for cat in (rc.get("categories") or []):
            if isinstance(cat, dict):
                push(cat.get("children") or cat.get("topics") or cat.get("list"))
        return {"status": "ok", "topics": out, "count": len(out)}

    if route == "/api/banner":
        # 首页 banner（抓包发现）
        d = api(c, "/bbs/app/feeds/banner", {}, 300)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "banners": r.get("topic_banner") or r.get("banners") or r.get("list") or [],
                "raw_keys": list(r.keys()) if isinstance(r, dict) else []}

    if route == "/api/related":
        # 帖子相关推荐（抓包发现：参数 link_id + device_info + h_src）
        d = api(c, "/bbs/app/link/related/recommend_web",
                {"link_id": g("link_id"), "device_info": "Chrome",
                 "h_src": g("h_src", "")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "links": _slim_links(r.get("related_links") or r.get("links") or []),
                "topics": r.get("related_topics") or [],
                "raw_keys": list(r.keys()) if isinstance(r, dict) else []}

    if route == "/api/atsearch":
        # @ 用户搜索（发帖页抓到的）
        d = api(c, "/bbs/app/api/at/search",
                {"q": g("q"), "limit": g("limit", "10")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "users": r.get("users") or []}

    if route == "/api/topicselect":
        # 发帖时可选的话题 / 话题标签（编辑器抓到的）
        d = api(c, "/bbs/app/api/post_editor/topic_selection/index", {}, 300)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "topics": r.get("topic_list") or [],
                "hashtags": r.get("hashtag_list") or []}

    if route == "/api/posttasks":
        d = api(c, "/bbs/content_marketing/post/task_list", {}, 180)
        r = d.get("result") or {}
        return {"status": d.get("status"), "tasks": r.get("post_task_list") or []}

    if route == "/api/voicerooms":
        # 黑盒语音的房间（已加入 / 推荐 / 搜索）
        d = api(c, "/chatroom/mobile/search/joined_rooms",
                {"offset": g("offset", "0"), "limit": g("limit", "10")}, 180)
        r = d.get("result") or {}
        return {"status": d.get("status"),
                "mine": r.get("my_rooms") or [],
                "recommend": r.get("recommend_rooms") or [],
                "search": r.get("search_rooms") or []}

    # ── iOS 抓包新增 ─────────────────────────────────────
    if route == "/api/viewreport":
        lid = g("link_id")
        if not lid:
            return {"ok": False, "msg": "missing link_id"}
        try:
            d = report_view(c, lid, int(g("ms") or 8000))
            return {"ok": d.get("status") == "ok", "status": d.get("status"),
                    "msg": d.get("msg", "")}
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}

    if route == "/api/visit":
        # 云端浏览历史（比本地 localStorage 准，跨设备）
        d = api(c, "/bbs/app/profile/history/visit",
                {"offset": g("offset", "0"), "limit": g("limit", "30"),
                 "type": g("type", "link"), "need_func": "true"}, 30)
        r = d.get("result") or {}
        out = []
        for h in (r.get("history_visit") or []):
            ct = h.get("content") or {}
            u = ct.get("user") or {}
            out.append({
                "linkid": ct.get("linkid") or h.get("id"),
                "title": ct.get("title") or "",
                "description": ct.get("description") or "",
                "create_at": ct.get("create_at") or h.get("timestamp"),
                "user": u,
                "thumb": ct.get("thumb") or ct.get("pic") or "",
                "up": ct.get("link_award_num") or 0,
                "comment_num": ct.get("comment_num") or 0,
                "topics": ct.get("topics") or [],
                "view_ts": h.get("timestamp"),
            })
        return {"status": d.get("status"), "links": _slim_links(out)}

    if route == "/api/hashtag":
        # 话题标签下的帖子（如「热点计划」）
        d = api(c, "/bbs/app/hashtag/link/list",
                {"hashtag_id": g("hid"), "hashtag_name": g("name"),
                 "is_first": "1", "limit": g("limit", "30")}, 60)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or []),
                "hashtag": r.get("hashtag") or {}}

    if route == "/api/hotnews":
        d = api(c, "/bbs/app/hot_news/main_list",
                {"limit": g("limit", "30")}, 90)
        r = d.get("result") or {}
        return {"status": d.get("status"), "links": _slim_links(r.get("links") or [])}

    # PC 客户端接口白名单。?k=pinned / config / unread / library / msgcenter …
    if route == "/api/pc":
        key = g("k")
        if key not in PC_ROUTES:
            return {"ok": False, "msg": "未登记的 PC 接口", "keys": list(PC_ROUTES)}
        spec = PC_ROUTES[key]
        body = dict(spec.get("body") or {})
        if g("body"):
            try:
                body.update(json.loads(g("body")))
            except Exception:
                pass
        if g("page"):
            body["page"] = int(g("page"))
        qv = dict(spec.get("query") or {})
        # 群聊列表要 chat_group_id，从 /api/pc?k=talks 的返回里取
        if g("group_id"):
            qv["chat_group_id"] = g("group_id")
        d = pc_request(spec["path"], body, spec.get("method", "POST"),
                       version=spec.get("version"), ext_pkg=spec.get("ext_pkg"),
                       query=qv or None)
        st = d.get("status")
        return {"ok": st == "ok", "status": st, "msg": d.get("msg", ""),
                "result": d.get("result") or {},
                "need_pc_login": st == "login"}

    # 校验 PC cookie 到底有没有用。扫出来的 cookie 可能是无效的（实测见过），
    # 存下来不等于能用，所以单独给一个探测接口，登录后立刻调一次。
    if route == "/api/pcverify":
        if not CONFIG.get("pc_cookie"):
            return {"ok": False, "stage": "no_cookie", "msg": "还没有 PC cookie"}
        out = {"ok": False, "stage": "", "msg": ""}
        # 1) 这个 cookie 对网页接口是否算登录态（必须用 pc_cookie 本身，
        #    不能复用 c.request —— 那个客户端绑的是网页 cookie）
        try:
            p1 = "/bbs/app/user/msg_unread_num"
            ts = int(time.time())
            nonce = _gen_nonce()
            qs = {"app": "web", "os_type": "web", "x_app": "heybox_website",
                  "x_client_type": "web", "x_os_type": "Mac", "x_client_version": "",
                  "client_type": "web", "web_version": "3.0", "version": "999.0.4",
                  "hkey": _get_hkey(p1, ts, nonce), "_time": str(ts), "nonce": nonce}
            url = "https://api.xiaoheihe.cn" + p1 + "?" + urllib.parse.urlencode(qs)
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0", "Referer": "https://www.xiaoheihe.cn/",
                "Origin": "https://www.xiaoheihe.cn", "Accept": "application/json",
                "Cookie": CONFIG["pc_cookie"]})
            with urllib.request.urlopen(req, timeout=12) as r:
                dj = json.loads(r.read().decode("utf-8", "ignore"))
            out["web_status"] = dj.get("status")
            out["cookie_is_login"] = dj.get("status") == "ok"
        except Exception as e:
            out["web_status"] = "error"
            out["cookie_is_login"] = False
            out["web_error"] = str(e)[:80]
        # 2) /heyboxpc 认不认
        d = pc_request("/heyboxpc/account/info", {}, "GET")
        out["pc_status"] = d.get("status")
        out["pc_ok"] = d.get("status") == "ok"
        out["pc_result"] = d.get("result") or {}
        if out["pc_ok"]:
            out.update({"ok": True, "stage": "pc_login_ok", "msg": "PC 接口已可用"})
        elif out["cookie_is_login"]:
            out.update({"stage": "cookie_ok_but_pc_rejected",
                        "msg": "cookie 对网页有效，但 /heyboxpc 仍判定未登录"})
        else:
            out.update({"stage": "cookie_invalid",
                        "msg": "扫出来的 cookie 不是有效登录态，请重新扫码"})
        return out

    # 我的游戏库：优先走 PC 的 library（更全，含游玩时长），
    # 没做 PC 登录时回退到网页的 owned_game。
    if route == "/api/mygames":
        uid = CONFIG.get("heybox_id") or ""
        out, src = [], "web"
        if CONFIG.get("pc_cookie"):
            d = pc_request("/heyboxpc/library/my_app_list_v3", {"page": 1, "limit": 60}, "POST")
            if d.get("status") == "ok":
                r = d.get("result") or {}
                lst = r.get("apps") or r.get("list") or r.get("games") or []
                for it in lst:
                    g0 = it.get("app") or it
                    name = g0.get("name") or it.get("name") or ""
                    pic = g0.get("image") or g0.get("icon") or it.get("image") or ""
                    aid = g0.get("appid") or g0.get("steam_appid") or it.get("appid") or ""
                    if name:
                        out.append({"id": str(aid), "name": name, "pic": pic})
                src = "pc"
        if not out:
            src = "web"
            try:
                d = api(c, "/game/owned_game/game_list",
                        {"heybox_id": uid, "game_type": "steam", "limit": "60"}, 180)
                for it in ((d.get("result") or {}).get("game_list") or []):
                    info = it.get("info") or it
                    out.append({"id": str(info.get("steam_appid") or info.get("appid") or ""),
                                "name": info.get("name") or info.get("game_name") or "",
                                "pic": info.get("image") or info.get("pic") or ""})
            except Exception:
                pass
        return {"ok": True, "source": src, "games": out}

    # 热门评论：和主评论树是两套数据（主树按楼层/时间，这个按热度取前 30）。
    # 结构同样是 comments:[{comment:[...]}]，可以直接套 extract_floors。
    if route == "/api/hotcmt":
        lid = g("link_id")
        if not lid:
            return {"error": "缺少 link_id"}
        d = api(c, "/bbs/app/comment/hot/comments",
                {"link_id": lid, "page": g("page", "1")}, 60)
        st = d.get("status")
        if st != "ok":
            return {"status": st, "need_login": st == "show_captcha",
                    "msg": d.get("msg", "")}
        r = d.get("result") or {}
        return {"status": st, "floors": _norm_floors(c.extract_floors(r)),
                "num": r.get("comment_num") or 0,
                "sorts": r.get("sort_filter") or [],
                "has_more": r.get("has_more_floors")}

    # 订阅动态：我关注的人 / 我订阅的分区的最新帖子流（官方 PC 端"动态"用的就是它）。
    # 返回的 moments 每条就是一个完整 link 对象，卡片渲染可以直接复用。
    if route == "/api/subscribed":
        p = {"limit": g("limit", "20")}
        if g("lastval"):
            p["lastval"] = g("lastval")
        else:
            p["offset"] = g("offset", "0")
        d = api(c, "/bbs/app/profile/subscribed/events", p, 30)
        r = d.get("result") or {}
        ms = r.get("moments") or []
        if isinstance(ms, dict):
            ms = list(ms.values())
        return {"status": d.get("status"), "links": _slim_links(ms),
                "lastval": r.get("lastval") or ""}

    # 批量游戏信息：一次拿多个 appid 的基础数据，比逐个打 /app/game/{id} 省 N-1 次请求。
    if route == "/api/gameinfos":
        ids = g("appids")
        if not ids:
            return {"error": "缺少 appids"}
        d = api(c, "/game/get_game_infos", {"appids": ids}, 300)
        r = d.get("result") or {}
        return {"status": d.get("status"), "base_infos": r.get("base_infos") or []}

    if route == "/api/msgcenter":
        # 消息中心汇总（各类未读数 + 分类入口）
        d = api(c, "/msg/center/list", {"list_type": g("ltype", "2")}, 30)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/officialmsg":
        d = api(c, "/bbs/notify/official_msg_v2/list",
                {"sub_entry": g("entry", "act_msg_v1"),
                 "offset": g("offset", "0"), "limit": g("limit", "30")}, 30)
        r = d.get("result") or {}
        msgs = []
        for m in (r.get("messages") or []):
            pr = _parse_official_protocol(m.get("protocol"))
            msgs.append({
                "title": m.get("title") or "",
                "text": m.get("text") or "",
                "img": m.get("sender_avatar") or "",
                "sender": m.get("sender_name") or "",
                "thumb": m.get("thumb") or "",
                "create_at": m.get("timestamp") or 0,
                "linkid": pr.get("linkid", ""),
                "weburl": pr.get("weburl", ""),
                "official_type": m.get("official_type") or "",
            })
        return {"status": d.get("status"), "messages": msgs}

    if route == "/api/clearedgames":
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/account/cleared_game_list",
                {"userid": uid, "offset": g("offset", "0"),
                 "limit": g("limit", "30")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "games": r.get("game_list") or []}

    if route == "/api/collection":
        uid = g("userid") or CONFIG.get("heybox_id") or ""
        d = api(c, "/bbs/app/api/article_collection/get_collection_list",
                {"owner_id": uid, "offset": g("offset", "0"),
                 "limit": g("limit", "20")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "collections": r.get("collections") or []}

    if route == "/api/favour":
        # 收藏 / 取消收藏：favour_type 1=收藏 2=取消
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录"}
        lid = g("linkid")
        if not lid:
            return {"ok": False, "msg": "缺少 link_id"}
        body = {"favour_type": g("ftype", "1"), "link_id": lid,
                "userid": CONFIG.get("heybox_id") or ""}
        try:
            d = c.request("/bbs/app/link/favour", body, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", "")}

    # ── iOS 第二批抓包：游戏 / 百科 / 商城 ────────────────
    if route == "/api/gamedetail":
        # 游戏详情（web 端 /app/game/{appid} 是死链，只有 App 有这个接口）
        d = api(c, "/game/get_game_detail/",
                {"steam_appid": g("appid"), "wishlist_ver": "2"}, 120)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/gamewiki":
        # 游戏百科首页
        d = api(c, "/wiki/get_homepage_content/",
                {"wiki_id": g("appid"), "verison": "1.3.390", "is_share": "0"}, 180)
        return {"status": d.get("status"), "result": d.get("result") or {}}

    if route == "/api/ownedgames":
        # 我拥有的游戏（game_type=steam）
        uid = CONFIG.get("heybox_id") or ""
        d = api(c, "/game/owned_game/game_list",
                {"heybox_id": uid, "game_type": g("type", "steam"),
                 "limit": g("limit", "30")}, 180)
        r = d.get("result") or {}
        return {"status": d.get("status"), "games": r.get("game_list") or []}

    if route == "/api/screenshots":
        # 我的 Steam 截图
        uid = CONFIG.get("heybox_id") or ""
        d = api(c, "/game/steam/screenshot/list",
                {"user_id": g("userid") or uid, "steam_id": "",
                 "platform": "steam", "offset": g("offset", "0"),
                 "limit": g("limit", "12")}, 120)
        r = d.get("result") or {}
        return {"status": d.get("status"), "result": r,
                "screenshots": r.get("list") or r.get("screenshots") or []}

    if route == "/api/mall":
        # 小黑盒商城
        if g("sub") == "header":
            d = api(c, "/mall/header/", {"heybox_id": CONFIG.get("heybox_id") or ""}, 180)
        else:
            d = api(c, "/mall/list/",
                    {"heybox_id": CONFIG.get("heybox_id") or "",
                     "offset": g("offset", "0"), "limit": g("limit", "30"),
                     "inclue_filter": "1"}, 90)
        r = d.get("result") or {}
        return {"status": d.get("status"), "result": r,
                "items": r.get("list") or r.get("items") or []}

    if route == "/api/emojis":
        # 官方表情清单：4 个分组，每个表情带 code(名字) + img(完整 URL)
        d = api(c, "/bbs/app/api/emojis/list", {}, 86400)
        r = d.get("result") or {}
        mp = {}
        groups_out = []
        for grp in (r.get("emoji_groups") or []):
            gcode = grp.get("group_code") or ""
            gname = grp.get("expression_pack_name") or ""
            if not gname:
                gname = {"grandemoji": "大表情 1", "bigemoji": "大表情 2"}.get(gcode) or grp.get("group_name") or gcode or "表情"
            emojis = []
            for e in (grp.get("emojis") or []):
                code = e.get("code") or e.get("name")
                img = e.get("img")
                if code and img:
                    mp[str(code)] = img
                    if gcode:
                        mp[gcode + "_" + str(code)] = img
                    emojis.append({"code": str(code), "name": str(e.get("name") or code), "img": img})
            groups_out.append({"code": gcode, "name": gname, "emojis": emojis})
        return {"status": d.get("status"), "map": mp, "groups": groups_out,
                "version": r.get("emoji_version") or "",
                "count": len(mp)}

    if route == "/api/avatar":
        uid = g("userid")
        if not uid:
            return {"avatar": "", "msg": "no userid"}
        d = api(c, "/bbs/app/profile/user/profile", {"userid": uid}, 600)
        av = ((d.get("result") or {}).get("account_detail") or {}).get("avatar") or ""
        return {"avatar": av}

    # 取消关注：APK 里的接口是 /bbs/app/profile/follow/user/cancel，只要 following_id
    if route == "/api/unfollow":
        target = g("userid")
        me = CONFIG.get("heybox_id") or ""
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录后才能取消关注"}
        if not target:
            return {"ok": False, "msg": "缺少 userid"}
        try:
            d = c.request("/bbs/app/profile/follow/user/cancel",
                          {"following_id": target}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg") or ""}

    # 关注：唯一的写操作。接口要 following_id（对方）+ follower_id（自己）
    if route == "/api/follow":
        target = g("userid")
        me = CONFIG.get("heybox_id") or ""
        if not CONFIG.get("cookie"):
            return {"ok": False, "msg": "需要登录后才能关注"}
        if not target or target == me:
            return {"ok": False, "msg": "不能关注自己"}
        try:
            d = c.request("/bbs/app/profile/follow/user",
                          {"following_id": target, "follower_id": me}, method="POST")
        except Exception as e:
            return {"ok": False, "msg": str(e)[:120]}
        _cache.clear()
        return {"ok": d.get("status") == "ok", "status": d.get("status"),
                "msg": d.get("msg", "")}

    # ── 窗口控制（走 HTTP，不依赖 pywebview 的 js_api 注入）──
    if route == "/api/theme":
        global THEME_MODE
        THEME_MODE = g("mode", "dark")   # 只记录，由后台线程应用（HTTP 线程不碰 Win32）
        return {"ok": True, "mode": THEME_MODE}

    if route == "/api/win":
        return win_control(g("action"))

    # 前端异常上报：页面上的红条只看得见一次，写进 run.log 才能事后查
    if route == "/api/jslog":
        msg = (g("msg") or "")[:600]
        try:
            print("[js] " + msg, flush=True)
        except Exception:
            pass
        return {"ok": True}

    return {"status": "error", "msg": "未知接口 " + route}


# 探明可用的扩展接口（GET 空参数即返回 ok），统一由 /api/x?k=<key> 暴露
EXTRA_APIS = {
    "tasks":        "/task/list_v2/",
    "qastate":      "/task/push_bbs_qa_state/",
    "subscribed":   "/bbs/app/profile/subscribed/events",
    "newspick":     "/maxnews/app/detail/",
    "authinfo":     "/account/get_auth_info/",
    "versioninfo":  "/account/version_control_info/",
    "adsinfo":      "/account/get_ads_info/",
    "rollrooms":    "/store/get_all_active_roll_room/",
    "rolllist":     "/store/roll_room_v2/room_list",
    "prices":       "/game/get_game_global_prices/",
    "voicecheck":   "/chatroom/v2/settings/version/update/check",
    "voicecontent": "/chatroom/v2/settings/version/content",
    "followalert":  "/bbs/app/api/follow/alert",
    "notifyalert":  "/bbs/app/api/notify/alert",
}

# 以前是白名单，只放了黑盒自己的域名。但接口返回的图标有很多来自
# 第三方 CDN（shared.akamai.steamstatic.com 这类），白名单一拦就 404，
# 表现成「有些分区图片失效」。
# 改成黑名单思路：只挡内网 / 本机地址，其余 http(s) 一律放行。
_IMG_BLOCK_HOSTS = ("localhost", "127.", "0.0.0.0", "[::1]", "169.254.",
                    "10.", "192.168.", "172.16.", "172.17.", "172.18.",
                    "172.19.", "172.2", "172.30.", "172.31.")


def _img_url_ok(url):
    if not url or not url.lower().startswith(("http://", "https://")):
        return False
    try:
        host = (urllib.parse.urlparse(url).hostname or "").lower()
    except Exception:
        return False
    if not host:
        return False
    return not any(host.startswith(b) or host == b for b in _IMG_BLOCK_HOSTS)

# 图片代理缓存：一屏三四十张图全走代理，每次都要回源，
# 上游偶发失败就 404，前端表现为「有些图加载不出来」。
# 加一层内存缓存 + 失败重试，重复浏览也不再回源。
_IMG_CACHE = {}
_IMG_CACHE_MAX = 400          # 最多缓存多少张
_IMG_CACHE_BYTES_MAX = 220 * 1024 * 1024   # 约 220MB 上限
_IMG_CACHE_BYTES = [0]
_IMG_LOCK = threading.Lock()


def _img_cache_get(url):
    with _IMG_LOCK:
        v = _IMG_CACHE.get(url)
        if v:
            # 简易 LRU：命中后挪到末尾
            _IMG_CACHE.pop(url, None)
            _IMG_CACHE[url] = v
        return v


def _img_cache_put(url, data, ctype):
    if not data:
        return
    with _IMG_LOCK:
        if url in _IMG_CACHE:
            return
        _IMG_CACHE[url] = (data, ctype)
        _IMG_CACHE_BYTES[0] += len(data)
        while (_IMG_CACHE and
               (len(_IMG_CACHE) > _IMG_CACHE_MAX or _IMG_CACHE_BYTES[0] > _IMG_CACHE_BYTES_MAX)):
            k, (d, _c) = next(iter(_IMG_CACHE.items()))
            _IMG_CACHE.pop(k, None)
            _IMG_CACHE_BYTES[0] -= len(d)


def proxy_image(url):
    if not _img_url_ok(url):
        return None, None

    hit = _img_cache_get(url)
    if hit:
        return hit

    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0",
        "Referer": "https://www.xiaoheihe.cn/",
        "Accept": "image/avif,image/webp,image/*,*/*;q=0.8",
    })
    # 失败重试两次：上游偶发抖动很常见，单次失败就 404 会让前端破图
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                data = r.read()
                ctype = r.headers.get("Content-Type", "image/jpeg")
                _img_cache_put(url, data, ctype)
                return data, ctype
        except Exception:
            if attempt < 2:
                time.sleep(0.25 * (attempt + 1))
                continue
    return None, None


MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
}


# ── V277 · 实况照片（iOS Live Photo）：live_url 是 HEVC(hvc1) 的 .mov，
#    Windows Chrome/WebView2 解不了 HEVC → 用 ffmpeg 转 H.264 mp4 并按 URL 缓存 ──
_LIVE_DIR = os.path.join(os.environ.get("TEMP") or "/tmp", "heybox_live")


def _live_ffmpeg():
    import shutil
    cand = []
    env = os.environ.get("FFMPEG_BIN")
    if env:
        cand.append(env)
    for n in ("ffmpeg", "ffmpeg.exe"):
        p = shutil.which(n)
        if p:
            cand.append(p)
    cand.append(r"D:\Scoop\shims\ffmpeg.exe")
    cand.append(os.path.expanduser(r"~\scoop\shims\ffmpeg.exe"))
    for p in cand:
        if p and os.path.isfile(p):
            return p
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return ""


def live_mp4(src):
    """live_url → H.264 mp4 bytes（缓存）；没有 ffmpeg 或失败返回 None。"""
    if (not src) or ("max-c.com" not in src) or ("/live/" not in src):
        return None
    import subprocess
    import shutil
    try:
        os.makedirs(_LIVE_DIR, exist_ok=True)
        key = hashlib.md5(src.encode("utf-8")).hexdigest()
        # V279 · 带声音版本（aac），用 -a 后缀区分旧的无声缓存
        out = os.path.join(_LIVE_DIR, key + "-e.mp4")
        if os.path.isfile(out) and os.path.getsize(out) > 0:
            with open(out, "rb") as f:
                return f.read()
        ff = _live_ffmpeg()
        if not ff:
            return None
        mov = os.path.join(_LIVE_DIR, key + ".mov")
        if not os.path.isfile(mov):
            rq = urllib.request.Request(src, headers={
                "User-Agent": "Mozilla/5.0", "Referer": "https://www.xiaoheihe.cn/"})
            with urllib.request.urlopen(rq, timeout=30) as r, open(mov + ".part", "wb") as f:
                shutil.copyfileobj(r, f)
            os.replace(mov + ".part", mov)
        tmp = out + ".tmp.mp4"
        cmd = [ff, "-y", "-loglevel", "error", "-i", mov,
               "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
               "-vf", "scale='min(2400,iw*2)':'min(2400,ih*2)':force_original_aspect_ratio=decrease:force_divisible_by=2,unsharp=5:5:0.5:5:5:0.0",
               "-c:a", "aac", "-b:a", "128k", "-threads", "0",
               "-movflags", "+faststart", tmp]
        # V279 · Windows 隐藏 ffmpeg 控制台窗口
        cflags = 0x08000000 if os.name == "nt" else 0
        subprocess.run(cmd, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=cflags)
        if os.path.isfile(tmp) and os.path.getsize(tmp) > 0:
            os.replace(tmp, out)
            with open(out, "rb") as f:
                return f.read()
    except Exception:
        return None
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if os.environ.get("XHH_VERBOSE"):
            sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        extra = extra or {}
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        # extra 里给了 Cache-Control 就用它的，否则按类型给默认值。
        # 以前两行都发，浏览器收到的是 "no-store, must-revalidate, max-age=60"。
        if not any(k.lower() == "cache-control" for k in extra):
            self.send_header(
                "Cache-Control",
                "no-store" if ctype.startswith("application/json") else "max-age=60")
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_POST(self):
        """只服务前端的 /api/upload（图片 base64 上传），其余接口仍走 GET。"""
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/upload":
            return self._send(404, "404 not found", "text/plain; charset=utf-8")
        try:
            n = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(n) if n > 0 else b""
            d = json.loads(raw.decode("utf-8") or "{}")
            data = base64.b64decode(d.get("data") or "")
            out = upload_image(client_for(threading.get_ident()), data,
                               d.get("name") or "upload.png",
                               d.get("mime") or "image/png")
        except Exception as e:
            out = {"ok": False, "msg": str(e)[:120]}
        return self._send(200, json.dumps(out, ensure_ascii=False))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        q = urllib.parse.parse_qs(parsed.query)
        try:
            if path == "/video":
                # 视频源站回的是 application/octet-stream，浏览器不认这个类型，
                # <video> 直接播不了。这里转发并强制 video/mp4，透传 Range 支持拖动。
                vurl = q.get("url", [""])[0]
                lid = q.get("link_id", [""])[0]
                if not vurl and lid:
                    # 视频直链带 auth=<时间戳>-<token>&sign=...，会过期。
                    # 前端只传 link_id，这里每次现取新的，保证不会 403。
                    try:
                        cc = client_for(threading.get_ident())
                        dd = api(cc, "/bbs/app/link/tree",
                                 {"link_id": lid, "page": "1", "limit": "1"}, 25)
                        vurl = (((dd.get("result") or {}).get("link") or {}).get("video_url") or "")
                    except Exception:
                        vurl = ""
                if not vurl:
                    return self._send(404, b"", "text/plain")
                rng = self.headers.get("Range")
                hdrs = {"User-Agent": PC_UA, "Referer": "https://www.xiaoheihe.cn/"}
                if rng:
                    hdrs["Range"] = rng
                try:
                    req = urllib.request.Request(vurl, headers=hdrs)
                    resp = urllib.request.urlopen(req, timeout=30)
                except Exception:
                    return self._send(404, b"", "text/plain")
                try:
                    self.send_response(resp.status)
                    self.send_header("Content-Type", "video/mp4")
                    self.send_header("Accept-Ranges", "bytes")
                    cl = resp.headers.get("Content-Length")
                    cr = resp.headers.get("Content-Range")
                    if cl:
                        self.send_header("Content-Length", cl)
                    if cr:
                        self.send_header("Content-Range", cr)
                    self.end_headers()
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        try:
                            self.wfile.write(chunk)
                        except Exception:
                            break
                except Exception:
                    pass
                finally:
                    try:
                        resp.close()
                    except Exception:
                        pass
                return

            if path == "/img":
                url = q.get("url", [""])[0]
                data, ctype = proxy_image(url)
                if data is None:
                    return self._send(404, b"", "image/png")
                return self._send(200, data, ctype)

            if path == "/media":
                # 视频代理：Steam 的 webm/mp4 直连在 WebView2 里会被拒（ERR_FAILED），
                # 走服务端转发一次，顺带补 Referer/UA
                src = q.get("url", [""])[0]
                if not src.startswith("http"):
                    return self._send(404, b"", "text/plain")
                try:
                    import urllib.request as _u
                    rng = self.headers.get("Range")
                    hdrs = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                                          "AppleWebKit/537.36 Chrome/120 Safari/537.36",
                            "Referer": "https://steamcommunity.com/",
                            "Accept": "*/*"}
                    if rng:
                        hdrs["Range"] = rng
                    req = _u.Request(src, headers=hdrs)
                    resp = _u.urlopen(req, timeout=20)
                    body = resp.read()
                    ctype = resp.headers.get("Content-Type") or "video/mp4"
                    code = resp.status if hasattr(resp, "status") else 200
                    self.send_response(code)
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(body)))
                    if resp.headers.get("Content-Range"):
                        self.send_header("Content-Range", resp.headers.get("Content-Range"))
                    self.send_header("Accept-Ranges", "bytes")
                    self.end_headers()
                    self.wfile.write(body)
                    return
                except Exception:
                    return self._send(404, b"", "text/plain")

            if path == "/live":
                data = live_mp4(q.get("url", [""])[0])
                if data is None:
                    return self._send(404, b"", "text/plain")
                return self._send(200, data, "video/mp4", {"Cache-Control": "max-age=86400"})

            if path.startswith("/api/"):
                tid = threading.get_ident()
                c = client_for(tid)
                out = handle_api(c, path, q)
                return self._send(200, json.dumps(out, ensure_ascii=False))

            # 静态文件（兼容 /static/xxx 与 /xxx 两种写法）
            if path == "/" or path == "":
                path = "/index.html"
            rel = path.lstrip("/")
            if rel.startswith("static/"):
                rel = rel[len("static/"):]
            fp = os.path.normpath(os.path.join(STATIC, rel))
            if not fp.startswith(STATIC) or not os.path.isfile(fp):
                return self._send(404, "404 not found", "text/plain; charset=utf-8")
            ext = os.path.splitext(fp)[1].lower()
            st = os.stat(fp)
            # ETag 由 mtime + size 组成：文件一动 ETag 就变，浏览器自动失效，
            # 既不用像 no-store 那样每次重下全量，也不会像 max-age 那样改了看不到。
            etag = '"%x-%x"' % (int(st.st_mtime), st.st_size)
            inm = self.headers.get("If-None-Match")
            if inm and inm == etag:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                return
            with open(fp, "rb") as f:
                data = f.read()
            ctype = MIME.get(ext, "application/octet-stream")
            hdrs = {"Cache-Control": "no-cache", "ETag": etag}
            # 文本类资源做 gzip（woff2/图片本身已压缩，跳过）
            if ext in (".js", ".css", ".html", ".json", ".svg", ".txt") and len(data) > 1024:
                if "gzip" in (self.headers.get("Accept-Encoding") or ""):
                    data = gzip.compress(data, 6)
                    hdrs["Content-Encoding"] = "gzip"
                    hdrs["Vary"] = "Accept-Encoding"
            return self._send(200, data, ctype, hdrs)

        except Exception as e:
            import traceback
            traceback.print_exc()
            return self._send(500, json.dumps({"error": str(e)[:300]}, ensure_ascii=False))


class XhhServer(ThreadingHTTPServer):
    """默认 backlog 只有 5，WebView2 打开页面会同时发十几个请求，
    超出部分直接被拒（浏览器表现为「拒绝连接」）。这里放大到 128。"""
    daemon_threads = True
    request_queue_size = 128
    allow_reuse_address = True


def make_server(host, port):
    return XhhServer((host, port), Handler)


def main():
    port = CONFIG["port"]
    for i, a in enumerate(sys.argv):
        if a == "--port" and i + 1 < len(sys.argv):
            port = int(sys.argv[i + 1])
    host = CONFIG.get("host", "127.0.0.1")
    srv = make_server(host, port)
    print("=" * 62)
    print("  小黑盒只读客户端")
    print(f"  地址: http://{host}:{port}")
    print(f"  登录态: {'已配置 (' + CONFIG['heybox_id'] + ')' if CONFIG['cookie'] else '未配置（详情页不可用）'}")
    print("=" * 62)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")


if __name__ == "__main__":
    main()
