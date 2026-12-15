# build / run

```
python sync_frontend.py        # 把 p4/client/static 同步成 dist/（注入 Tauri 桥）
cd src-tauri
cargo build --release
# 产物：src-tauri/target/release/daheibox.exe（约 17MB）
```

首次运行需要把 `config.json` 放到 exe 同目录（或设 `XHH_CONFIG` 指向它）。
cookie 会被 DPAPI 加密后写入 `secrets_dpapi`，明文 cookie 会被清空。

## 已迁移到 Rust 后端（Tauri command `api_route`）的路由

status / theme / jslog / visit / feeds / topic / news / game / searchfound / hot / topics /
community / community_feeds / community_news / post / floors / sub / linktime /
user / userfull / userposts_v2 / userfollow / following / followers / userfans / friendlist /
search / suggest / searchwelcome / favcount / unreadnum / favfolders /
follow / unfollow / favour / award / comment / subscribed / gamerank / daily

图片代理：自定义协议 `xhhimg://`（http://xhhimg.localhost/?url=...）

## 尚未迁移（前端会显示「该接口尚未迁移到 Rust 后端」）

qr / qrstate / logout / upload / newpost / delpost / messages / accounthome / favours /
mycomments / myposts / myreview / usergames / mygames / gamesearch / gamestats / gameextra /
gameachlist / gameach / gamedlc / gameinfo / prices / steamoverview / steamreview / firm / mc /
consolegame / gameservers / gamertt / gameachall / wikirecent / steamfriends / morelike /
community 的 pc_request 系列（pc / pcverify / win 的窗口控制已走 Tauri 命令）等

## 后端特性

- hkey 签名 + POST HMAC（`hkey.rs`，与 Python 版逐字节对齐，已对拍 `01T1S58`）
- reqwest 连接池 + gzip；GET 缓存（带 TTL）；命中 show_captcha 自动冷却 180s
- 窗口控制走 Tauri command（win_action / drag_window），
- 图片走自定义协议 + 内存缓存（最多 400 张）
- JS 异常写入 exe 同目录 `tauri.log`（`js_log` 命令）
