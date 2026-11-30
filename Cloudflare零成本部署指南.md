# monanemail 迁移到 Cloudflare（零成本 · 不要卡 · 不要手机号）

> 全程只需一个**邮箱**。Cloudflare 免费版官方明确 "no credit card required"。
> 部署完成后：静态站点走全球 CDN、API 在边缘运行、自带免费 HTTPS、可绑自己的域名。

---

## 〇、这套方案能做什么 / 不能做什么（务必先看）

已完整迁移：
- ✅ 获取邮箱（HioMail 真实 Outlook / Gmail，已实测纯 JS 可生成可收信）
- ✅ 获取邮件、红绿灯、历史切换
- ✅ 小牌自定义邮箱（5 个域名）
- ✅ 登录 / 云端同步、独立后台、公告、App 远程配置与更新
- ✅ 300 条线路显示照旧

一个取舍：
- ⚠️ **Temphotmail「国际线」无法迁移**——它靠真实浏览器绕过反爬，Cloudflare 边缘跑不了浏览器。但这 150 条线路**显示照旧**，切换时会自动走 HioMail 真实通道生成 @outlook.com / @gmail.com，收信不受影响。用户无感。

---

## 一、注册 Cloudflare（只需邮箱）

1. 打开 <https://dash.cloudflare.com/sign-up>
2. 填邮箱 + 密码，验证邮箱即可。**不需要信用卡、不需要手机号。**
3. 免费版（Free）就是默认，不用选套餐。

## 二、创建 KV 数据库（存用户/邮箱/配置）

1. 控制台左侧 → **Workers 和 Pages** → **KV** → **创建命名空间**
2. 名称填 `monanemail-kv`，创建
3. 记下这个命名空间，下一步要绑定
4. 进入命名空间 → **添加记录**，写入 4 条（值见 `kv-seed/` 目录）：

| Key | Value |
|---|---|
| `db` | `{"users": {}, "tokens": {}}` |
| `app_config` | 打开 `kv-seed/app_config.json`，**把 `REPLACE_ME.pages.dev` 全部替换成你的实际域名**后，整段内容贴进去 |
| `announcements` | `[]` |
| `extra_lines` | `[]` |

> 这 4 条是初始化数据。以后在后台改公告、改配置、加线路，都是自动写进 KV，不用手动改。

## 三、部署 Pages（上传网站）

1. 控制台 → **Workers 和 Pages** → **Pages** → **创建** → **上传资产**（Drag and drop）
2. 项目名填 `monanemail`（生成的域名就是 `monanemail.pages.dev`）
3. 把 `monanemail-cloudflare.tar.gz` 解压，把里面**所有文件**（含 `functions` 文件夹）一起拖进上传框
   - ⚠️ 必须包含 `functions/api/[[path]].js`，这是后端 API；漏了就只有静态页没有功能
4. 点**部署**。等几十秒，得到 `https://monanemail.pages.dev`
5. 绑定 KV：项目 → **设置** → **函数** → **KV 绑定** → 添加绑定
   - 变量名（Variable name）填：`MONAN_KV`
   - KV 命名空间选刚才建的 `monanemail-kv`
   - 保存
6. **重新部署一次**（设置 → 部署 → 重试），让 KV 绑定生效

> 部署完成后，先测：打开 `https://monanemail.pages.dev/api/lines`，能看到 300 条线路 JSON 就成功了。

## 四、（可选）绑自己的域名

用免费的 `eu.org`（只需邮箱，不要卡不要手机）：

1. 打开 <https://nic.eu.org/> → Register 注册（邮箱验证）
2. 登录后 → New Domain → 申请 `monan.eu.org`
3. 用途填英文：`personal email tool`
4. **NS 一栏**：先在 Cloudflare 项目 → 设置 → 自定义域名 → 添加 `monan.eu.org`，Cloudflare 会给两条 NS（如 `xxx.ns.cloudflare.com`），把它们填到 eu.org 的申请里
5. 提交后人工审核，几天到几周
6. 审核通过后，在 Cloudflare 项目 → 设置 → 自定义域名，确认域名状态为活动，自动签发免费 HTTPS

> 不想等审核就先用 `monanemail.pages.dev`，一样能用。

## 五、让已安装的 App 切换到新域名（关键）

App 内置了旧域名，但支持**远程切换**：

1. 部署完成后，登录后台 `https://你的域名/admin`（密码 `CHANGE_ME__SET_YOUR_ADMIN_PASSWORD`）
2. 找到「远程配置」/「App 配置」，把 `baseUrl` 改成 `https://你的域名`
3. 把 `update.apkUrl` 改成 `https://你的域名/app/monanemail.apk`
4. 保存
5. 老用户打开 App 时会自动拉取新配置，指向新域名，**无需重装**

> 也可以直接改 KV 里的 `app_config` 记录，效果一样。

## 六、常见问题

- **/api/lines 返回 404 / 500**：Functions 没生效。检查 `functions/api/[[path]].js` 是否上传、KV 是否绑定、是否重新部署。
- **生成邮箱失败**：HioMail 偶发限流，前端会自动重试备用线路。若持续失败，等几分钟再试。
- **收不到邮件**：小牌邮箱和 HioMail 都是公共邮箱，验证码可能延迟几秒到几十秒，多点几次刷新。
- **后台进不去**：确认密码 `CHANGE_ME__SET_YOUR_ADMIN_PASSWORD`，确认 KV 里 `db` 记录存在。
- **免费额度**：每天 10 万次请求，个人用完全够。超出不会扣钱，只是当天暂时不可用，UTC 零点恢复。

---

## 附：本次交付文件

| 文件 | 用途 |
|---|---|
| `monanemail-cloudflare.tar.gz` | 完整站点，解压后整体上传到 Pages |
| 内的 `functions/api/[[path]].js` | 后端 API（31 个接口全部移植） |
| 内的 `kv-seed/app_config.json` | KV 初始化配置（记得替换域名） |
| 内的 `kv-seed/db.json` | KV 初始化用户库 |
| `Cloudflare零成本部署指南.md` | 本文档 |
