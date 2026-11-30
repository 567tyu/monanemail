# monanemail · 临时邮箱

一个 M3 风格的临时邮箱服务，包含网页版、原生 Android App 和 Cloudflare 免费部署方案。

## 功能

- **临时邮箱生成**：大牌线路（Outlook / Gmail 真实后缀，300 条）+ 小牌线路（5 个可自定义前缀域名）
- **秒级收信**：前端轮询 + 窗口聚焦即时刷新
- **用户系统**：可选登录，登录后邮箱云端保留、多设备同步
- **独立后台**：线路增删、用户管理、公告、App 更新配置
- **红绿灯**：实时检测各线路延迟
- **原生 Android App**：纯 Java 连接服务器（非 WebView），支持远程配置、公告、APK 更新提示

## 目录结构

```
├── server.py                  FastAPI 后端（本地/自建服务器部署）
├── index.html / app.js / styles.css / icons.js   网页前端
├── admin.html / admin.css / admin.js             独立后台
├── portal.html               导航主站
├── app/monanemail.apk        Android 安装包
├── deploy/install.sh         自建服务器一键部署脚本
├── cloudflare/               Cloudflare Pages 免费部署方案
│   ├── api.js                Pages Function 后端（全部 API 移植为 JS）
│   ├── kv-app_config.json    KV 初始配置
│   └── kv-db.json            KV 初始数据库
├── android/java/             Android 原生源码
└── *.md                      部署与原理文档
```

## 快速开始

### 方案 A：Cloudflare 免费部署（无需服务器、无需信用卡）

见 [Cloudflare手动部署步骤.md](Cloudflare手动部署步骤.md) 和 [Cloudflare零成本部署指南.md](Cloudflare零成本部署指南.md)。
只需邮箱注册 Cloudflare，上传站点、建 KV、绑定即可，得到 `xxx.pages.dev` 网址。

### 方案 B：自建服务器部署

见 [邮箱服务器分流与域名指南.md](邮箱服务器分流与域名指南.md)。
把 `server.py` 和前端文件放到一台Python服务器上，运行 `deploy/install.sh` 一键配置。

## 安全配置（重要）

部署前请修改以下默认凭据：

1. **后台密码**：源码中 `ADMIN_PASSWORD` / `ADMIN_PASSWORD` 默认值为 `CHANGE_ME__SET_YOUR_ADMIN_PASSWORD`，请改成你自己的密码（后台入口 `/admin`）。
2. **KV 配置**：`cloudflare/kv-app_config.json` 中的 `baseUrl`、`apkUrl` 含 `REPLACE_ME.pages.dev` 占位符，接口会按实际访问域名自动替换；如需固定域名可手动改。

> 本项目用于学习交流。临时邮箱请勿用于注册重要账号或接收敏感信息。
