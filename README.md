# monanemail · 无限临时邮箱网站

一个 M3 风格的**无限临时邮箱网站**：网页版 + 原生 Android App + 一键内网部署脚本。

邮箱可以无限生成，大牌线路（Outlook / Gmail 真实后缀）+ 小牌线路（5 个可自定义前缀域名），秒级收信。

## 一键部署到内网（推荐）

只要装了 Python 3，**一个命令**就能把网站跑在局域网：

```bash
python app.py
```

然后浏览器打开 `http://127.0.0.1:3000`。同一 WiFi 下的手机、电脑用脚本打印出的**局域网地址**（如 `http://192.168.1.10:3000`）即可访问。

`app.py` 会自动完成：
- 检查并安装依赖（fastapi / uvicorn / httpx，走国内镜像）
- 监听 `0.0.0.0`，供局域网设备访问
- 打印本机 + 局域网访问地址
- 自动打开浏览器

> 无需域名、无需服务器、无需信用卡。按 `Ctrl+C` 停止。

**手动等价命令**（不想用一键脚本时）：

```bash
pip install fastapi uvicorn httpx
python -m uvicorn server:app --host 0.0.0.0 --port 3000
```

## 功能

- 无限生成临时邮箱：大牌线路 300 条（真实 outlook/gmail）+ 小牌 5 个自定义前缀域名
- 秒级收信：前端轮询 + 窗口聚焦即时刷新
- 用户系统：可选登录，登录后邮箱云端保留、多设备同步
- 独立后台：线路增删、用户管理、公告、App 更新配置
- 红绿灯：实时检测各线路延迟
- 原生 Android App：纯 Java 连接服务器（非 WebView）

## 目录结构

```
├── app.py                     ★ 一键部署脚本（内网/局域网）
├── server.py                  FastAPI 后端 + 静态托管
├── index.html / app.js / styles.css / icons.js   网页前端
├── admin.html / admin.css / admin.js             独立后台
├── portal.html               导航主站
├── app/monanemail.apk        Android 安装包
├── android/java/             Android 原生源码
└── 邮箱运作原理.md           架构说明文档
```

## 安全配置（重要）

部署前修改默认后台密码：源码 `server.py` / `admin.js` 中的 `ADMIN_PASSWORD`，默认值 `CHANGE_ME__SET_YOUR_ADMIN_PASSWORD`，请改成你自己的密码（后台入口 `/admin`）。

> 本项目用于学习交流。临时邮箱请勿用于注册重要账号或接收敏感信息。
