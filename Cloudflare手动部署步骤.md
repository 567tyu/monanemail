# Cloudflare 手动部署 · 一步一步照着点

> 目标：把 monanemail 邮箱站放到你自己的 Cloudflare 免费账号上，拿到 `xxx.pages.dev` 网址。
> 全程只要邮箱注册的账号，**不要卡、不要手机号**。
> 建议用**电脑浏览器**操作（要上传一个文件夹，手机做不到）。卡在任何一步，把报错截图发我。

---

## 第 0 步：准备（2 分钟）

1. 电脑上登录 https://dash.cloudflare.com （用你刚注册的 GitHub 账号登录）
2. 把安装包 `monanemail-cloudflare.tar.gz` 解压，得到一个文件夹（里面有 `index.html`、`functions` 等）
   - Windows：装个 WinRAR 或 7-Zip，右键"解压到当前文件夹"
   - Mac：双击直接解压
3. 记住解压后的**文件夹路径**，等下要上传

---

## 第 1 步：创建 KV 数据库（3 分钟）

网站的账号、邮箱、配置都存在这里。

1. 左侧菜单点 **Workers 和 Pages**（或 "Workers & Pages"）→ 上方选 **KV**
2. 点 **创建命名空间**（Create namespace）
3. 名称填：`monanemail-kv` → 点创建
4. 创建完成后，点进这个命名空间 → 点 **添加条目**（Add entry）
5. 依次添加 **4 条**记录（Key 填左边，Value 填右边，一条一条加）：

| Key（键） | Value（值） |
|---|---|
| `db` | `{"users": {}, "tokens": {}}` |
| `app_config` | 见下方【app_config 内容】，整段复制进去 |
| `announcements` | `[]` |
| `extra_lines` | `[]` |

**app_config 内容**（整段复制，网址那个 `REPLACE_ME` 不用改，网站会自动识别成你的域名）：

```json
{
  "version": 12,
  "appName": "monanemail",
  "baseUrl": "https://REPLACE_ME.pages.dev",
  "slogan": "临时邮箱 · 保护你的隐私",
  "theme": {
    "primary": "#6750A4",
    "onPrimary": "#FFFFFF",
    "primaryContainer": "#EADDFF",
    "onPrimaryContainer": "#21005D",
    "surface": "#FFFBFE",
    "onSurface": "#1C1B1F",
    "error": "#B3261E"
  },
  "functions": {
    "showAnnouncement": true,
    "showPing": true,
    "showHistory": true,
    "showAppUpdate": true,
    "autoRefreshSec": 3
  },
  "update": {
    "apkUrl": "https://REPLACE_ME.pages.dev/app/monanemail.apk",
    "versionCode": 12,
    "versionName": "12.0",
    "force": false,
    "note": "已迁移至 Cloudflare，更稳更快。"
  },
  "tips": [
    "邮箱数据保存在你的设备上，登录后可云端保留",
    "线路红绿灯显示实时快慢，点切换邮箱可选择线路"
  ]
}
```

> ✅ 添加完 4 条后，KV 这步就完成了。

---

## 第 2 步：创建 Pages 项目并上传网站（5 分钟）

1. 左侧 **Workers 和 Pages** → 点 **创建**（Create）→ 选 **Pages** → 选 **上传资产**（Upload assets）
2. 项目名称填：`monanemail`（这个会决定你的网址前缀，比如 `monanemail.pages.dev`；被占用就换别的）
3. 把第 0 步解压的**整个文件夹拖进上传框**（或点"选择文件夹"选中它）
   - ⚠️ 要上传解压后文件夹**里面的内容**（能看到 `index.html`、`functions` 文件夹），不要套一层外层文件夹
4. 点 **部署站点**（Deploy site）
5. 等 1-2 分钟，出现 **Success** 就部署好了，点开给你的 `https://monanemail.pages.dev` 链接

> 此时打开网站可能报错（因为还没绑定 KV），**正常**，继续第 3 步。

---

## 第 3 步：把 KV 绑定到网站（关键，2 分钟）

1. 进入刚创建的 `monanemail` 项目 → 上方切到 **设置**（Settings）→ 左侧 **函数**（Functions）
2. 找到 **KV 命名空间绑定**（KV namespace bindings）→ 点 **添加绑定**（Add binding）
3. 填写：
   - **变量名称**（Variable name）：`MONAN_KV` ← **必须一模一样，全大写**
   - **KV 命名空间**：选第 1 步建的 `monanemail-kv`
4. 点保存

---

## 第 4 步：重新部署让绑定生效（1 分钟）

1. 项目里切到 **部署**（Deployments）标签
2. 找到最上面那次部署 → 右边三个点 → **重试部署**（Retry deployment）
   - 有的版本叫"重新部署"或"Redeploy"
3. 等它跑完变绿

---

## 第 5 步：验证成功 ✅

在浏览器打开下面几个地址，逐个检查：

| 地址 | 应该看到 |
|---|---|
| `https://monanemail.pages.dev/` | 邮箱网站首页，能显示邮箱地址 |
| `https://monanemail.pages.dev/api/lines` | 一堆线路数据，共 300 条 |
| `https://monanemail.pages.dev/api/app/config` | 配置 JSON，里面 `baseUrl` 自动是你的域名 |

三个都正常 = **完全成功了**。你的网站已经跑在 Cloudflare 上，不再依赖平台临时实例。

---

## 常见问题

**Q：打开网站显示 "Error 500 / 函数报错"？**
A：99% 是第 3 步 KV 绑定没做或变量名称写错。回去确认变量名称是 `MONAN_KV`（全大写、下划线），然后重新部署。

**Q：线路接口返回 0 条 / 空？**
A：正常，大牌线路是代码内置的，不用 KV。如果 `/api/lines` 报 500，还是 KV 绑定问题。

**Q：生成的邮箱收不到信？**
A：HioMail 线路（微软 Outlook）可正常收信；Temphotmail 国际线路在 Cloudflare 上会自动走 HioMail，仍能收信。

**Q：想绑自己的域名（如 monan.eu.org）？**
A：先把上面跑通。之后在项目 **Settings → Domains → Add custom domain** 填你的域名，按提示加一条 CNAME 解析即可。这一步等你网站跑起来再做。

---

## 卡片信息（部署成功后发我，我帮你做最终确认）

把这三个地址发我：
1. 你的 `pages.dev` 网址
2. `/api/lines` 打开后第一行内容
3. `/api/app/config` 打开后 `baseUrl` 那一行

> 🔒 安全提示：任何环节都**不要把账号密码、GitHub 密码发给我或任何人**。API Token 如果生成了，用完记得在 Cloudflare 后台撤销。
