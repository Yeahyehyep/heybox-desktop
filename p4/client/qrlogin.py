# -*- coding: utf-8 -*-
"""扫码登录：取二维码 + 轮询状态 + 落 Cookie。

接口（据 xiaoheihehe/docs/01-接口表.md §5）：
    取码  GET /account/get_qrcode_url/   → result.qr_url, result.expire（实测 120s）
    轮询  GET /account/qr_state/?qr=<uuid>&app=web + 公共参数 + 同 device_id
          成功标志：响应头 Set-Cookie 出现 user_pkey
"""
import io
import os
import sys
import json
import time
import random
import base64
import urllib.parse
import urllib.request
import urllib.error

import qrcode
from qrcode.constants import ERROR_CORRECT_M

# 登录接口同样需要 hkey 签名
_HERE = os.path.dirname(os.path.abspath(__file__))
_P1 = os.path.join(os.path.dirname(os.path.dirname(_HERE)), "p1")
if _P1 not in sys.path:
    sys.path.insert(0, _P1)
from xhh import get_hkey, gen_nonce  # noqa: E402

HOST = "https://api.xiaoheihe.cn"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")

# 参数必须和官网网页端一致（抓包 www.xiaoheihe.cn 登录所得）。
# 关键差异：app=web 才会返回 app=web 的 qr_url —— 那条码是「网页扫码登录」，
# App 扫到后走确认登录流程；app=heybox 的码走的是另一套业务，App 会判定失败。
BASE_PARAMS = {
    "app": "web", "os_type": "web", "x_app": "heybox_website",
    "x_client_type": "web", "x_os_type": "Mac", "x_client_version": "",
    "client_type": "web", "web_version": "3.0", "version": "999.0.4",
}

# 当前会话状态
_state = {"qr": "", "created": 0, "expire": 120, "cookie": "", "heybox_id": ""}

_RND_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"


def _trace(rec):
    """把每次轮询的原始状态追加到 qr.log（只记结构，不记 cookie 值）"""
    try:
        import os as _os
        p = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "qr.log")
        with open(p, "a", encoding="utf-8") as f:
            f.write(time.strftime("%H:%M:%S ") + json.dumps(rec, ensure_ascii=False) + "\n")
    except Exception:
        pass


def _rnd():
    """官网每次请求都带 _rnd=16:<10位随机串>，照抄"""
    return "16:" + "".join(random.choice(_RND_CHARS) for _ in range(10))


def _get(path, params=None, want_headers=False):
    # 每次请求现算签名（hkey 绑定 path + _time + nonce，有效期约 1 小时）
    ts = int(time.time())
    nonce = gen_nonce()
    q = dict(BASE_PARAMS)
    q.update({"hkey": get_hkey(path, ts, nonce), "_time": str(ts), "nonce": nonce,
              "_rnd": _rnd()})
    if params:
        q.update({k: v for k, v in params.items() if v is not None})
    url = f"{HOST}{path}"
    if q:
        url += "?" + urllib.parse.urlencode(q)
    req = urllib.request.Request(url, headers={
        "User-Agent": UA, "Referer": "https://www.xiaoheihe.cn/",
        "Origin": "https://www.xiaoheihe.cn",
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "zh-CN,zh;q=0.9",
    })
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            body = json.loads(r.read().decode("utf-8", "ignore"))
            if want_headers:
                return body, r.headers.get_all("Set-Cookie") or []
            return body
    except urllib.error.HTTPError as e:
        if want_headers:
            return {"status": f"http_{e.code}"}, e.headers.get_all("Set-Cookie") or []
        return {"status": f"http_{e.code}", "msg": str(e)}
    except Exception as e:
        if want_headers:
            return {"status": "error", "msg": str(e)[:120]}, []
        return {"status": "error", "msg": str(e)[:120]}


def make_qr_png(text, box=6):
    qr = qrcode.QRCode(version=None, error_correction=ERROR_CORRECT_M, box_size=box, border=2)
    qr.add_data(text)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#1a1d23", back_color="#ffffff").convert("RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def get_qr(app="web"):
    """取二维码，返回 {ok, image(base64 png), expire, qr}

    app="web"   → 网页/App 扫码登录（现在一直在用的）
    app="heybox_pc" → PC 客户端专用登录，换取的是 /heyboxpc/* 那套 cookie
    """
    body = _get("/account/get_qrcode_url/", {"app": app} if app != "web" else None)
    r = body.get("result") or {}
    qr_url = r.get("qr_url") or ""
    expire = int(r.get("expire") or 120)
    if not qr_url:
        return {"ok": False, "msg": body.get("msg") or "取码失败", "raw": body}
    # qr_url 形如 https://api.xiaoheihe.cn/account/qr_login/?qr=<uuid>&app=heybox_pc
    parsed = urllib.parse.urlparse(qr_url)
    qs = urllib.parse.parse_qs(parsed.query)
    qr_token = (qs.get("qr") or [""])[0]
    # 以服务端返回的 app 为准，避免参数传了没生效
    got_app = (qs.get("app") or [app])[0]
    _state.update({"qr": qr_token, "app": got_app, "created": time.time(), "expire": expire})
    png = make_qr_png(qr_url)
    return {
        "ok": True,
        "qr": qr_token,
        "app": got_app,
        "expire": expire,
        "qr_url": qr_url,
        "image": "data:image/png;base64," + base64.b64encode(png).decode(),
    }


def poll_state(qr_token=None):
    """轮询扫码状态。返回 {state: wait|scanned|ok|expired|error, cookie?, heybox_id?}"""
    token = qr_token or _state.get("qr")
    if not token:
        return {"state": "error", "msg": "没有可用的二维码，请先取码"}
    if _state.get("created") and time.time() - _state["created"] > _state.get("expire", 120) + 5:
        return {"state": "expired"}

    body, cookies = _get("/account/qr_state/",
                         {"qr": token, "app": _state.get("app", "heybox")}, want_headers=True)
    r = body.get("result") or {}
    err = r.get("error") or ""
    msg = r.get("error_msg") or body.get("msg") or ""

    # 把原始响应记下来，方便排查"扫了但没登录"这类问题
    try:
        _trace({"qr": token, "app": _state.get("app"), "err": err, "msg": msg,
                "status": body.get("status"),
                "has_account": bool(r.get("account_detail")),
                "cookies": [c.split(";")[0].split("=")[0] for c in cookies if "=" in c]})
    except Exception:
        pass

    pkey = ""
    parts = []
    for c in cookies:
        first = c.split(";")[0]
        if "=" in first:
            k, v = first.split("=", 1)
            parts.append(first)
            if k.strip() in ("user_pkey", "pkey", "x_pkey"):
                pkey = v

    # 服务端用 error 字段表达状态，取值是：
    #   wait  → 还没扫
    #   ready → 已扫码，等待手机上点确认
    #   ok    → 登录成功（注意成功也是"有 error 值"的！）
    # 所以不能简单用 if err: 拦掉，只能拦明确的非成功态，其余交给 cookie 判断。
    if err == "wait":
        return {"state": "wait"}
    if err in ("ready", "scanned", "confirm", "scan"):
        return {"state": "scanned", "msg": msg or "已在手机确认"}
    if err in ("expired", "timeout", "cancel"):
        return {"state": "expired", "msg": msg}

    if pkey:
        cookie_str = "; ".join(parts)
        account = r.get("account_detail") or {}
        uid = str(account.get("userid") or "")
        _state["cookie"] = cookie_str
        _state["heybox_id"] = uid
        return {"state": "ok", "cookie": cookie_str, "heybox_id": uid,
                "username": account.get("username", "")}

    return {"state": "wait", "raw_error": err, "msg": msg}


def state():
    return dict(_state)
