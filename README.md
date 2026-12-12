# 大黑盒桌面端（Heybox Desktop Client）

用 **Python + pywebview + 原生 JS** 复刻小黑盒桌面客户端的界面与功能，
所有数据来自小黑盒公开接口，本地起一个 HTTP 服务把页面喂给 WebView。

## 功能

- **社区**：关注 / 推荐 / 内容三个信息流，支持分区、排序、帖子详情、评论
- **游戏库**：个人游戏列表、游玩时长、成就进度、Steam 数据
- **游戏详情页**：与 App 对齐的头部媒体、价格条、评分、简介、信息表
- **游戏榜单**（`榜单` 页签）
  - 平台：PC / Xbox / PSN / Switch
  - 排序：最受欢迎、优惠促销、最新折扣、即将截止、折扣力度、最受期待、
    商城热销、当前在线、近期上涨/下降、历史最高、即将推出、最高评分
  - 筛选：付费状态、游戏类型、折扣区间、评分
  - 滚动加载、双列响应式布局
- **账号**：二维码登录、资料页、Steam 展柜、好友、消息、收藏、历史

## 目录

```
p4/
├── client/          本地服务 + 前端
│   ├── server.py    路由 / 接口代理 / 缓存
│   ├── qrlogin.py   二维码登录
│   └── static/      index.html / app.js / app.css
└── desktop/         pywebview 启动脚本与打包脚本
```

## 运行

```bash
python -m venv .venv
.venv\Scripts\pip install -r p4/client/requirements.txt   # pywebview / qrcode / pillow
cp p4/client/config.json.example p4/client/config.json    # 填入自己的 cookie
python p4/client/server.py
```

或双击 `p4/desktop/启动.bat`（用 pywebview 开一个原生窗口）。

## 打包成单文件 exe

```bat
p4\desktop\build_exe.bat
```

产物 `dist\大黑盒.exe`（约 53 MB），双击即用，目标机不需要装 Python。

- 静态资源在 `sys._MEIPASS` 解包目录，通过 `XHH_HOME` 传给后端
- `config.json` / 缓存放 **exe 同级目录**（`XHH_DATA`）
- 打包脚本会先剔除 `config.json` 再打包并断言，**不会把登录态打进 exe**

## 说明

`config.json` 存放登录 cookie，已在 `.gitignore` 中排除。
接口均为小黑盒公开接口，本项目仅用于学习与研究。
