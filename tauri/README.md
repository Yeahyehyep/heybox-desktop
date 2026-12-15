# 大黑盒 Tauri 2 版

## 构建

```
python sync_frontend.py        # 把 p4/client/static 同步成 dist/（注入 Tauri 桥）
cd src-tauri
cargo build --release
# 产物：src-tauri/target/release/daheibox.exe
```

需要 Rust 工具链（stable，x86_64-pc-windows-msvc）+ VS Build Tools。
首次运行需要 `config.json` 放在 exe 同目录（或 `XHH_CONFIG` 指向它）。
cookie / pc_cookie / app_cookie 用 Windows DPAPI 加密存成 `secrets_dpapi`，明文自动清空。

## 路由覆盖

Python 版 `server.py` 的 **116 个路由全部迁移完毕**（`/api/win` 走 Tauri 命令 `win_action`）：

- 信息流 / 搜索 / 榜单 / 日报：status feeds topic news game searchfound hot topics search suggest searchwelcome gamerank daily
- 帖子：post floors sub support award comment favour hotcmt posttree linktime related viewreport
- 用户：user userfull userposts userposts_v2 userfollow following followers userfans friendlist avatar events recommend myposts mycomments collection clearedgames
- 账号 / 登录：qr qrstate logout accounthome unreadnum msgcenter messages officialmsg favcount favfolders favours favours favour
- 游戏详情：gameinfo gamedetail gameinfos gamewiki gameextra gamestats gamefilter morelike consolegame gameservers gamertt prices playtime firm mc steamreview dimlabels usergames games mygames ownedgames gamesearch gamecomments myreview mygamecomment gameach gameachall gameachlist gamedlc steamoverview steamfriends steambg wikirecent screenshots mall
- 杂项：pc pcverify subtopics topicselect hashtag hotnews banner related atsearch topicsearch emojis x posttasks voicerooms emojis newpost delpost drafts draft creator steamreview

## 说明

- `hkey` 签名 + POST HMAC：`hkey.rs`，与 Python 版逐字节对齐（自检 `01T1S58`）
- 请求：reqwest 连接池 + gzip，GET 缓存（TTL），命中 show_captcha 全局冷却 180s
- 图片代理：自定义协议 `xhhimg`（`http://xhhimg.localhost/?url=...`）+ 内存缓存
- 窗口：`win_action`（min/max/close）与 `drag_window`
- 前端桥：`frontend/tauri-shim.js`，把 `fetch('/api/*')` 转 `invoke('api_route')`
- 调试：`XHH_SELFTEST=1..6` 走 CLI 自测；JS 异常写到 exe 旁 `tauri.log`
- 少数接口需要额外凭据：`gameachlist` 需要 config 里的 `app_cookie`（App 登录态）
