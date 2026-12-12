# 盒 · 小黑盒只读客户端

一个跑在本地的网页客户端。深色界面，看推荐流、话题、资讯、游戏推荐，点进帖子看全文和楼层评论。

- **纯标准库**：Python 3.9+，零第三方依赖
- **只读**：不点赞、不评论、不发帖、不签到，一个写操作都没有
- **本地运行**：服务只监听 `127.0.0.1`，数据不经过任何第三方
- **自签名**：内置 hkey 算法，每次请求自动生成签名

## 启动

```bash
# 方式一：环境变量（推荐，Cookie 不落盘）
set XHH_COOKIE=你的完整Cookie
set XHH_UID=你的heybox_id
python p4/client/server.py

# 方式二：配置文件
copy p4/client/config.json.example p4/client/config.json
# 编辑 config.json 填入 cookie 和 heybox_id
python p4/client/server.py

# 换端口
python p4/client/server.py --port 9000
```

然后浏览器打开 **http://127.0.0.1:8765**

> 不填 Cookie 也能启动：推荐流、话题、资讯、游戏推荐全部可用，只有点开帖子时会提示需要登录（详情接口对未登录请求返回人机验证）。

### 怎么拿 Cookie

1. 浏览器登录 `xiaoheihe.cn`
2. F12 → Application/应用 → Cookies → `https://www.xiaoheihe.cn`
3. 全选复制成 `k1=v1; k2=v2; ...` 格式
4. 确认里面包含 `pkey` 和 `x_xhh_tokenid`

**Cookie 等价于账号密码**，别提交到 git、别发给别人。用完可以在网页端点一次退出登录让它失效。

## 界面

```
┌─────────────────────────────────────────────┐
│ 盒 只读客户端   推荐 话题 资讯 游戏   ● 已登录 │
├─────────────────────────────────────────────┤
│  ┌────────┐ ┌────────┐ ┌────────┐           │
│  │ 图文卡片 │ │ 图文卡片 │ │ 图文卡片 │  无限滚动  │
│  │ 标题/摘要│ │         │ │         │           │
│  │ 作者 💬👍 │ │         │ │         │           │
│  └────────┘ └────────┘ └────────┘           │
└─────────────────────────────────────────────┘
```

- **推荐**：首页信息流，滚动自动加载下一页
- **话题**：话题分类 → 点标签切话题流
- **资讯**：官方资讯流
- **游戏**：游戏推荐位
- **点卡片**：进详情页，正文 + 楼层 + 楼中楼（点「加载更多回复」跟游标翻页）

## 后端接口

| 端点 | 作用 | 缓存 |
|---|---|---|
| `GET /api/status` | 登录状态、昵称 | — |
| `GET /api/feeds?offset=` | 信息流 | 20s |
| `GET /api/topic?id=&offset=&lastval=` | 话题流 | 20s |
| `GET /api/news?offset=` | 资讯 | 60s |
| `GET /api/game?offset=` | 游戏推荐 | 120s |
| `GET /api/topics` | 话题分类 | 600s |
| `GET /api/search` | 搜索热词 | 300s |
| `GET /api/post?link_id=&page=&limit=` | 帖子全文 + 楼层（需登录） | 20s |
| `GET /api/floors?link_id=&page=&limit=` | 只取楼层 | 20s |
| `GET /api/sub?root_id=&lastval=` | 楼中楼 | 20s |
| `GET /api/user?userid=` | 用户资料 | 60s |
| `GET /api/userposts?userid=` | 用户帖子 | 30s |
| `GET /img?url=` | 图片代理（加 Referer 绕防盗链） | 60s |

## 实现要点

**签名**：每次请求现算 `hkey = f(path, _time, nonce)`，算法移植自 `xhhBackCrack`，与 JS 原版 60/60 向量一致。

**图片防盗链**：`imgheybox1.max-c.com` 校验 Referer，前端直接把图片 URL 塞给 `/img?url=` 由后端带 `Referer: https://www.xiaoheihe.cn/` 转发。

**正文渲染**：帖子的 `text` 字段是 `[{"text":"<p>…</p>"}]` 这种双重 JSON 包裹的 HTML，前端解析两层后插入，顺带剥掉 `<script>`、`on*=` 属性和 `javascript:` 协议。

**评论树结构**：`result.comments` 是 `[{"comment":[...]}]` 嵌套，后端用 `extract_floors()` 展开成扁平楼层再给前端。

**楼层翻页**：`page` + `limit` 必须同时传，单独传 `page` 无效（这是 P0 踩过的坑）。`limit=50` 一次拿最多。

**并发**：每个 HTTP 线程独立持有 XhhClient，避免 urllib 句柄冲突；全局 0.35s 间隔限速。

## 已知限制

- 只读，没有任何写操作入口
- 用户发帖列表接口（`profile/user/link/list`）对多数账号返回 null，页面上用户页暂时只展示资料
- 正文里的视频/动图不会播放（只渲染图片）
- 没有搜索输入框（只用了热词接口），要搜索得走 CLI 的 `raw`
- Cookie 过期后详情页会提示需要登录，重新粘一份即可

## 文件

```
p4/client/
├── server.py               HTTP 服务 + API 代理 + 图片代理
├── config.json.example     配置模板
├── static/index.html       单文件前端（HTML + CSS + JS）
└── README.md
```
