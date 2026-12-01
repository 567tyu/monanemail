# monanemail · 无限临时邮箱网站

M3 风格的**无限临时邮箱网站**：网页版 + 原生 Android App + Windows/Mac/Linux 桌面版 + 一键内网部署脚本。

## 亮点

- **大牌 1000 条线路**：Outlook / Gmail 真实后缀各 500 条，按「微软/谷歌 × 直连/国际」4 大分类
- **小牌 26 个域名**：fmail 官方全集结，可自定义前缀
- **秒级收信**：前端轮询 + 窗口聚焦即时刷新 + 3 秒缓存
- **用户系统**：可选登录，登录后邮箱云端保留、多设备同步
- **独立后台**：线路增删、用户管理、公告、App 更新配置
- **红绿灯**：实时检测各线路延迟
- **多端**：安卓 App（纯 Java 非 WebView）、Windows/Mac/Linux 桌面版

## 一键部署到内网（推荐）

```bash
python app.py
```

浏览器打开 `http://127.0.0.1:3000`，同一 WiFi 下的设备用脚本打印的局域网地址访问。`Ctrl+C` 停止。

`app.py` 自动装依赖、监听 `0.0.0.0`、打印访问地址、开浏览器。无需域名/服务器/信用卡。

手动等价：`pip install fastapi uvicorn httpx && python -m uvicorn server:app --host 0.0.0.0 --port 3000`

## 桌面版

`desktop-app/` 是 Electron 桌面版源码（Windows 免安装版 / macOS zip / Linux tar.gz+AppImage），自动启动内置 Python 服务，也可在菜单连接远程服务器。

```bash
cd desktop-app && npm install && npm run dist:all
```

## 目录结构

```
├── app.py                     ★ 一键部署脚本（内网/局域网）
├── server.py                  FastAPI 后端 + 静态托管（可直接 python server.py）
├── index.html / app.js / styles.css / icons.js   网页前端（v2 现代 UI）
├── admin.html / admin.css / admin.js             独立后台
├── portal.html               导航主站
├── app/monanemail.apk        Android 安装包
├── android/java/             Android 原生源码
├── desktop-app/              Electron 桌面版源码
└── 邮箱运作原理.md           架构说明
```

## 安全配置

部署前把 `server.py` / `admin.js` 里的 `ADMIN_PASSWORD` 默认值 `CHANGE_ME__SET_YOUR_ADMIN_PASSWORD` 改成你自己的密码（后台 `/admin`）。

> 本项目用于学习交流。临时邮箱请勿用于注册重要账号或接收敏感信息。
