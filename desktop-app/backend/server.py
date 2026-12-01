"""
TempMail 后端：同源静态托管 + 多线路邮件代理（全部大牌邮箱）
- 大牌线路：Outlook / Hotmail / Gmail / Live（微软 + 谷歌），数量可观
- 邮箱按浏览器隔离：每人独立邮箱，凭证存各自 localStorage，服务端不共享账号
- 线路检测：/api/ping 返回每条线路的延迟与可用状态（红绿灯）
- 历史邮箱：凭证由前端本地保存，可随时切回
- 浏览器只发 GET，规避网关对写方法的限制；后端内部用 POST/浏览器调用上游
"""
import os
import json
import asyncio
import time
import random
import string
import hashlib
import secrets
import httpx
from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse, FileResponse
from fastapi.staticfiles import StaticFiles

# 桌面版：静态文件在同级 ../site 目录
HERE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "site")
if not os.path.isdir(os.path.join(HERE, "app")):
    HERE = os.path.dirname(os.path.abspath(__file__))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

# 轻量模式：Temphotmail 依赖 Playwright+Chromium 绕过反爬。
# 未安装浏览器时自动降级到 HioMail 真实通道（仍是真实 outlook/gmail），实现一键即用。
# 可用环境变量 FORCE_LIGHT=1 强制轻量，或让 app.py 自动检测。
def _detect_tm():
    if os.environ.get("FORCE_LIGHT") == "1":
        return False
    try:
        import playwright  # noqa
        # 有 playwright 还要有 chromium 可执行文件
        import shutil
        if shutil.which("chromium") or shutil.which("chromium-browser") or shutil.which("google-chrome"):
            return True
        from playwright.async_api import async_playwright  # noqa
        return True
    except Exception:
        return False

TM_AVAILABLE = _detect_tm()

app = FastAPI()
client = httpx.AsyncClient(timeout=60.0, verify=False, headers={"User-Agent": UA, "Accept": "application/json"})

# ---------------- 线路定义（全部大牌，微软 + 谷歌）----------------
# suffix 是邮箱后缀；via 决定真实生成通道；provider 给上游
def _category(brand, via):
    """大牌分类：品牌 + 真实通道。全部为 outlook/gmail 真实大牌邮箱。"""
    b = "微软 Outlook" if brand == "Microsoft" or "outlook" in str(brand).lower() or "hotmail" in str(brand).lower() else "谷歌 Gmail"
    ch = "直连" if via == "hiomail" else "国际"
    return f"{b} · {ch}"

def _line(lid, name, suffix, source, via, provider, brand):
    return {"id": lid, "name": name, "suffix": suffix, "source": source,
            "via": via, "provider": provider, "brand": brand,
            "category": _category(brand, via)}

LINES = []

# 大牌后缀分组：后缀 / 品牌 / provider / 显示品牌 / 通道轮换 / 目标条数
# 全部微软 + 谷歌旗下大牌域名；通道轮换让同后缀同时有 HioMail 与 Temphotmail，主通道限流时可真实降级
_GROUPS = [
    # 上游 HioMail / Temphotmail 真实只支持 outlook 与 gmail 两个 provider，
    # 其余 provider 会返回 invalid_provider 或降级成 outlook。
    # 因此大牌后缀只用真实能生成的 outlook.com / gmail.com，杜绝"显示 A 后缀却生成 outlook"的掺假。
    ("@outlook.com", "Outlook 微软", "outlook", "Microsoft", ["hiomail", "temphotmail"], 500),
    ("@gmail.com",   "Gmail 谷歌",   "gmail",   "Google",     ["hiomail", "temphotmail"], 500),
]
# 合计 1000 条真实大牌线路，2 个真实后缀分类（outlook.com / gmail.com）
# 注意：真实上游只有 outlook/gmail 两个 provider，这 1000 条是「逻辑线路」
# （不同 id/命名/通道轮换），实际生成始终是真实 outlook.com / gmail.com 邮箱，绝无掺假后缀。

# 保留原有线路 id，确保此前创建的历史邮箱仍能切回
_LEGACY = [
    ("outlook",      "Outlook 专线",     "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("outlook-tm",   "Outlook 国际线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("outlook-fast", "Outlook 极速线",   "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("outlook-bak",  "Outlook 备用线",   "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("outlook-tm2",  "Outlook 国际二线", "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("outlook-us",   "Outlook 美国线",   "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("outlook-eu",   "Outlook 欧洲线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("outlook-vip",  "Outlook 尊享线",   "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("outlook-2",    "Outlook 二号线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("outlook-3",    "Outlook 三号线",   "@outlook.com", "HioMail",     "hiomail",     "outlook", "Microsoft"),
    ("hotmail-tm",   "Hotmail 专线",     "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-fast", "Hotmail 极速线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-bak",  "Hotmail 备用线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-us",   "Hotmail 美国线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-eu",   "Hotmail 欧洲线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-vip",  "Hotmail 尊享线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-2",    "Hotmail 二号线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-3",    "Hotmail 三号线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-4",    "Hotmail 四号线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("hotmail-5",    "Hotmail 五号线",   "@outlook.com", "Temphotmail", "temphotmail", "outlook", "Microsoft"),
    ("gmail",        "Gmail 专线",       "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
    ("gmail-tm",     "Gmail 国际线",     "@gmail.com",   "Temphotmail", "temphotmail", "gmail",   "Google"),
    ("gmail-fast",   "Gmail 极速线",     "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
    ("gmail-bak",    "Gmail 备用线",     "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
    ("gmail-us",     "Gmail 美国线",     "@gmail.com",   "Temphotmail", "temphotmail", "gmail",   "Google"),
    ("gmail-eu",     "Gmail 欧洲线",     "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
    ("gmail-vip",    "Gmail 尊享线",     "@gmail.com",   "Temphotmail", "temphotmail", "gmail",   "Google"),
    ("gmail-2",      "Gmail 二号线",     "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
    ("gmail-3",      "Gmail 三号线",     "@gmail.com",   "Temphotmail", "temphotmail", "gmail",   "Google"),
    ("gmail-4",      "Gmail 四号线",     "@gmail.com",   "HioMail",     "hiomail",     "gmail",   "Google"),
]
for _t in _LEGACY:
    LINES.append(_line(*_t))

# 程序化补齐到每组目标条数，合计 300 条
LINE_MAP_TMP = {l["id"] for l in LINES}  # 已有 id 集合，避免重复
for _suffix, _brand, _provider, _bbrand, _cycle, _total in _GROUPS:
    _n = 11  # 从 11 起，避开 outlook-2 / hotmail-2 等已存在的旧 id
    _prefix = _brand.lower().replace(" ", "")  # 用品牌名做 id 前缀，避免不同后缀共享 provider 时 id 冲突
    while sum(1 for l in LINES if l["suffix"] == _suffix) < _total:
        _via = _cycle[(_n - 11) % len(_cycle)]
        _source = "HioMail" if _via == "hiomail" else "Temphotmail"
        _lid = f"{_prefix}-{_n}"
        if _lid in LINE_MAP_TMP:
            _n += 1
            continue
        LINE_MAP_TMP.add(_lid)
        LINES.append(_line(_lid, f"{_brand} 第{_n}线", _suffix,
                           _source, _via, _provider, _bbrand))
        _n += 1

LINE_MAP = {l["id"]: l for l in LINES}

# ---------------- Playwright（temphotmail 大牌线路）----------------
_pw = None
_browser = None
_browser_lock = asyncio.Lock()
_tm_contexts = {}          # 每个邮箱独立 context，做到"每人每邮箱独立会话"
_tm_ctx_lock = asyncio.Lock()

# 秒接收：Temphotmail 持久页面池（复用已打开的页面，避免每次重启浏览器）
_tm_pages = {}                 # alias -> {"ctx": ctx, "page": page, "ts": ts}
_tm_pages_lock = asyncio.Lock()
_TM_PAGE_MAX = 12              # 最多保留的活跃页面数（防止内存膨胀）

# 秒接收：收信结果短缓存（2 秒粒度，避免多端轮询打爆上游）
_inbox_cache = {}              # alias -> (ts, data)
_INBOX_TTL = 2.0

async def get_browser():
    global _pw, _browser
    async with _browser_lock:
        if _browser is not None:
            try:
                if _browser.is_connected():
                    return _browser
            except Exception:
                pass
        from playwright.async_api import async_playwright
        _pw = await async_playwright().start()
        launch_args = dict(headless=True,
            args=["--no-sandbox", "--disable-blink-features=AutomationControlled", "--disable-dev-shm-usage"])
        try:
            _browser = await _pw.chromium.launch(executable_path="/usr/bin/chromium", **launch_args)
        except Exception:
            _browser = await _pw.chromium.launch(**launch_args)
        return _browser

async def _new_tm_page():
    """为单个邮箱创建独立浏览器上下文 + 页面（会话隔离，不共用）"""
    browser = await get_browser()
    ctx = await browser.new_context(ignore_https_errors=True, user_agent=UA)
    page = await ctx.new_page()
    try:
        await page.route("**/*", lambda route: route.abort()
            if any(x in route.request.url for x in ["googlesyndication", "google-analytics", "doubleclick", "googletagmanager"])
            else route.continue_())
    except Exception:
        pass
    await page.goto("https://temphotmail.com/temporary-gmail", wait_until="domcontentloaded", timeout=30000)
    await page.wait_for_timeout(1800)
    return ctx, page

async def _switch_provider(page, provider):
    try:
        radios = page.locator('input[type=radio]')
        n = await radios.count()
        for i in range(n):
            val = (await radios.nth(i).get_attribute('value') or '').lower()
            if val == provider:
                checked = await radios.nth(i).is_checked()
                if not checked:
                    lbl = page.locator('label').filter(has=radios.nth(i))
                    if await lbl.count():
                        await lbl.first.click()
                    else:
                        await radios.nth(i).check(force=True)
                    await page.wait_for_timeout(700)
                break
    except Exception:
        pass

async def tm_generate(provider="outlook"):
    """独立 context 生成 temphotmail 大牌邮箱，凭证随邮箱独立保存"""
    last_err = ""
    for attempt in range(3):
        ctx = None
        try:
            ctx, page = await _new_tm_page()
            await _switch_provider(page, provider)
            result = {}
            def on_resp(resp):
                if '/api/temp-email-alias' in resp.url and resp.request.method == 'POST':
                    try: result.update(resp.json())
                    except Exception: pass
            handler = page.on("response", on_resp)
            btn = page.get_by_role("button", name="Generate temporary address")
            for _ in range(12):
                try:
                    if await btn.count() and await btn.first.is_enabled():
                        break
                except Exception:
                    pass
                await page.wait_for_timeout(500)
            try:
                await btn.first.click(timeout=8000)
                await page.wait_for_timeout(4200)
            except Exception:
                pass
            try: page.remove_listener("response", on_resp)
            except Exception: pass
            r = await page.evaluate("""async () => {
                const res = await fetch('/api/temp-email-alias', {credentials:'same-origin', cache:'no-store'});
                return {status: res.status, body: await res.text()};
            }""")
            d = {}
            if r["status"] == 200:
                try: d = json.loads(r["body"])
                except Exception: pass
            if not d.get("email") and result.get("email"):
                d = result
            email = d.get("email")
            if not email:
                last_err = "生成失败（可能限流）"
                try: await ctx.close()
                except Exception: pass
                await asyncio.sleep(3 * (attempt + 1))
                continue
            # 保存该邮箱的独立会话 state
            state = {}
            try: state = await ctx.storage_state()
            except Exception: pass
            async with _tm_ctx_lock:
                _tm_contexts[email] = state
            await ctx.close()
            return {"alias": email, "token": d.get("recoveryCode", ""), "provider": d.get("provider") or provider,
                    "expiresAt": d.get("expiresAt"), "via": "temphotmail"}
        except Exception as e:
            last_err = str(e)[:120]
            try:
                if ctx: await ctx.close()
            except Exception:
                pass
            await asyncio.sleep(2 * (attempt + 1))
    raise RuntimeError("temphotmail 生成失败: " + last_err)

async def tm_inbox(alias, token):
    """用该邮箱专属的会话 state 恢复上下文后收信（会话隔离）"""
    ctx = None
    try:
        browser = await get_browser()
        async with _tm_ctx_lock:
            state = _tm_contexts.get(alias)
        ctx = await browser.new_context(ignore_https_errors=True, user_agent=UA,
                                        storage_state=state if state else None)
        page = await ctx.new_page()
        try:
            await page.route("**/*", lambda route: route.abort()
                if any(x in route.request.url for x in ["googlesyndication", "doubleclick", "googletagmanager"])
                else route.continue_())
        except Exception:
            pass
        await page.goto("https://temphotmail.com/temporary-gmail", wait_until="domcontentloaded", timeout=30000)
        await page.wait_for_timeout(1500)
        r = await page.evaluate("""async () => {
            const res = await fetch('/api/temp-email-alias', {credentials:'same-origin', cache:'no-store'});
            return {status: res.status, body: await res.text()};
        }""")
        msgs = []
        if r["status"] == 200:
            d = json.loads(r["body"])
            for m in (d.get("messages") or []):
                msgs.append({
                    "id": m.get("id") or m.get("uuid") or str(m.get("timestamp")),
                    "from": m.get("from") or m.get("sender"),
                    "subject": m.get("subject"),
                    "body_text": m.get("body_text") or m.get("body") or m.get("text") or "",
                    "timestamp": m.get("timestamp") or m.get("date"),
                })
        # 更新会话 state
        try:
            async with _tm_ctx_lock:
                _tm_contexts[alias] = await ctx.storage_state()
        except Exception:
            pass
        return {"messages": msgs}
    except Exception as e:
        return {"messages": [], "error": str(e)[:120]}
    finally:
        try:
            if ctx: await ctx.close()
        except Exception:
            pass

# ---------------- HioMail 线路 ----------------
async def hiomail_generate(provider="outlook"):
    """生成 HioMail 邮箱；按 retry_after 精确等待，并在超时后由上层降级"""
    last_err = ""
    deadline = time.time() + 22  # 总预算，避免前端等太久
    while time.time() < deadline:
        try:
            r = await client.post("https://hiomail.com/api/alias/new", params={"provider": provider})
            d = r.json()
            if r.status_code in (200, 201) and d.get("alias"):
                return {"alias": d.get("alias"), "token": d.get("token"),
                        "provider": d.get("provider") or provider, "via": "hiomail"}
            detail = d.get("detail") if isinstance(d.get("detail"), dict) else {}
            code = detail.get("code", "")
            last_err = r.text[:120]
            if "too" in code.lower() or r.status_code == 429:
                retry = detail.get("retry_after")
                try: retry = float(retry)
                except Exception: retry = 4
                retry = min(max(retry + 0.5, 1), 8)  # 精确等待 + 封顶
                if time.time() + retry > deadline:
                    break
                await asyncio.sleep(retry)
                continue
            raise RuntimeError("hiomail 生成失败: " + last_err)
        except RuntimeError:
            raise
        except Exception as e:
            last_err = str(e)[:120]
            await asyncio.sleep(2)
    raise RuntimeError("hiomail 生成失败（限流）: " + last_err)

async def hiomail_inbox(alias, token):
    r = await client.post("https://hiomail.com/api/inbox", headers={"Authorization": f"Bearer {token}"}, json={"alias": alias})
    return r.json()

# ---------------- 统一分发 ----------------
# 同后缀的备用线路（限流时自动降级）
FALLBACK = {}
for _l in LINES:
    _same = [x["id"] for x in LINES if x["suffix"] == _l["suffix"] and x["id"] != _l["id"]]
    # 优先同后缀中不同通道的线路，保证主通道限流时可实现真实降级
    _same.sort(key=lambda x: (LINE_MAP[x]["via"] == _l["via"], x))
    FALLBACK[_l["id"]] = _same[:6]

async def generate_for(line_id):
    line = LINE_MAP.get(line_id) or LINES[0]
    via = line["via"]
    try:
        if via == "hiomail":
            return await hiomail_generate(line["provider"] or "outlook")
        if via == "temphotmail":
            # 轻量模式无浏览器时直接降级到 HioMail 真实通道
            if not TM_AVAILABLE:
                return await hiomail_generate(line["provider"] or "outlook")
            try:
                return await tm_generate(line["provider"] or "outlook")
            except Exception:
                return await hiomail_generate(line["provider"] or "outlook")
    except Exception as primary_err:
        # 主线路失败，尝试同后缀备用线路
        for fb in FALLBACK.get(line_id, []):
            fb_line = LINE_MAP.get(fb)
            if not fb_line:
                continue
            try:
                if fb_line["via"] == "hiomail" or not TM_AVAILABLE:
                    data = await hiomail_generate(fb_line["provider"] or "outlook")
                else:
                    try:
                        data = await tm_generate(fb_line["provider"] or "outlook")
                    except Exception:
                        data = await hiomail_generate(fb_line["provider"] or "outlook")
                data["fallback_from"] = line_id
                return data
            except Exception:
                continue
        raise primary_err
    raise RuntimeError("未知线路: " + via)

async def inbox_for(line_id, alias, token):
    # 短缓存：3 秒内的重复轮询直接返回，避免多线路并发打爆上游
    ck = (line_id, alias, token)
    now = time.time()
    cached = _inbox_cache.get(ck)
    if cached and now - cached[0] < _INBOX_TTL:
        return cached[1]
    line = LINE_MAP.get(line_id) or LINES[0]
    via = line["via"]
    if via == "hiomail":
        data = await hiomail_inbox(alias, token)
    elif via == "temphotmail":
        if not TM_AVAILABLE:
            data = await hiomail_inbox(alias, token)
        else:
            try:
                data = await tm_inbox(alias, token)
            except Exception:
                data = await hiomail_inbox(alias, token)
    else:
        data = {"messages": []}
    _inbox_cache[ck] = (now, data)
    return data

# ---------------- 线路检测（红绿灯）----------------
# 缓存检测结果，避免频繁探测上游
_ping_cache = {}   # line_id -> (ts, level, latency_ms)

async def probe_upstream(via, provider=""):
    """探测上游连通性与延迟，返回 (level, latency_ms)
    level: green(<1.2s) / yellow(<3s) / red(慢或失败)
    """
    t0 = time.time()
    try:
        if via == "hiomail":
            # 轻量探测：生成接口的存在性（用 OPTIONS，不真正创建邮箱）
            r = await client.options("https://hiomail.com/api/alias/new", timeout=8.0)
            latency = (time.time() - t0) * 1000
            if r.status_code < 500:
                return ("green" if latency < 1200 else "yellow" if latency < 3000 else "red"), int(latency)
            return "red", int(latency)
        if via == "temphotmail":
            r = await client.get("https://temphotmail.com/temporary-gmail", timeout=10.0)
            latency = (time.time() - t0) * 1000
            if r.status_code < 500:
                return ("green" if latency < 1500 else "yellow" if latency < 4000 else "red"), int(latency)
            return "red", int(latency)
    except Exception:
        return "red", int((time.time() - t0) * 1000)
    return "red", int((time.time() - t0) * 1000)

async def ping_line(line_id):
    now = time.time()
    cached = _ping_cache.get(line_id)
    if cached and now - cached[0] < 25:
        return {"level": cached[1], "latency": cached[2], "line": line_id}
    line = LINE_MAP.get(line_id) or LINES[0]
    level, latency = await probe_upstream(line["via"], line.get("provider", ""))
    _ping_cache[line_id] = (now, level, latency)
    return {"level": level, "latency": latency, "line": line_id}

# ================= 用户系统 + 后台管理 =================
DATA_FILE = os.path.join(HERE, "data.json")
ADMIN_PASSWORD = "CHANGE_ME__SET_YOUR_ADMIN_PASSWORD"

# 数据结构: {"users": {username: {"salt","hash","createdAt","mailboxes":{...},"emails":[...],"activeId"}}, "tokens": {token: username}}
_db = {"users": {}, "tokens": {}}
_db_lock = asyncio.Lock()

def load_db():
    global _db
    try:
        if os.path.exists(DATA_FILE):
            d = json.load(open(DATA_FILE, encoding="utf-8"))
            _db = {"users": d.get("users", {}), "tokens": d.get("tokens", {})}
    except Exception:
        _db = {"users": {}, "tokens": {}}

def save_db():
    try:
        tmp = DATA_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_db, f, ensure_ascii=False)
        os.replace(tmp, DATA_FILE)
    except Exception as e:
        print("save_db error:", e)

load_db()

# ---------------- App 远程配置 + 公告（本地放框架，关键配置在服务器，可远程更新）----------------
APP_CONFIG_FILE = os.path.join(HERE, "app-config.json")
ANNOUNCE_FILE = os.path.join(HERE, "announcements.json")
_cfg_lock = asyncio.Lock()

DEFAULT_APP_CONFIG = {
    "version": 1, "appName": "TempMail", "slogan": "",
    "theme": {}, "functions": {}, "update": {}, "tips": []
}

def load_app_config():
    try:
        if os.path.exists(APP_CONFIG_FILE):
            d = json.load(open(APP_CONFIG_FILE, encoding="utf-8"))
            out = dict(DEFAULT_APP_CONFIG)
            out.update(d)
            return out
    except Exception:
        pass
    return dict(DEFAULT_APP_CONFIG)

def load_announcements():
    try:
        if os.path.exists(ANNOUNCE_FILE):
            d = json.load(open(ANNOUNCE_FILE, encoding="utf-8"))
            return d if isinstance(d, list) else []
    except Exception:
        pass
    return []

def save_announcements(items):
    tmp = ANNOUNCE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
    os.replace(tmp, ANNOUNCE_FILE)

def _hash_pwd(password, salt):
    return hashlib.sha256((salt + password).encode("utf-8")).hexdigest()

def _new_token():
    return secrets.token_urlsafe(24)

async def _user_from_req(token):
    if not token: return None, None
    async with _db_lock:
        username = _db["tokens"].get(token)
        if not username: return None, None
        u = _db["users"].get(username)
        if not u: return None, None
        return username, u

# ---------------- 线路可动态添加 ----------------
EXTRA_LINES_FILE = os.path.join(HERE, "extra_lines.json")
def load_extra_lines():
    try:
        if os.path.exists(EXTRA_LINES_FILE):
            return json.load(open(EXTRA_LINES_FILE, encoding="utf-8"))
    except Exception:
        pass
    return []

# 固定基础线路快照（300 条），后台动态线路在其之上叠加，删除时可干净重建
_BASE_LINES = [dict(l) for l in LINES]

def rebuild_lines():
    """重建 LINES / LINE_MAP / FALLBACK（含后台动态添加的线路）"""
    global LINE_MAP, FALLBACK
    extras = load_extra_lines()
    merged = [dict(l) for l in _BASE_LINES] + list(extras)
    LINES[:] = merged
    LINE_MAP = {l["id"]: l for l in LINES}
    FALLBACK.clear()
    for _l in LINES:
        _same = [x["id"] for x in LINES if x["suffix"] == _l["suffix"] and x["id"] != _l["id"]]
        _same.sort(key=lambda x: (LINE_MAP[x]["via"] == _l["via"], x))
        FALLBACK[_l["id"]] = _same[:6]

rebuild_lines()

def ok(data):
    return JSONResponse(content=data, headers={"Cache-Control": "no-store"})

def fail(msg, status=500):
    return JSONResponse(content={"error": msg}, status_code=status, headers={"Cache-Control": "no-store"})

# ---------------- 路由 ----------------
@app.get("/api/lines")
async def api_lines():
    return ok({"lines": LINES})

@app.get("/api/ping")
async def api_ping(line: str = Query("")):
    try:
        if line and line in LINE_MAP:
            return ok(await ping_line(line))
        # 检测全部线路（并发）
        results = await asyncio.gather(*[ping_line(l["id"]) for l in LINES])
        return ok({"results": results})
    except Exception as e:
        return fail(str(e)[:150], 502)

@app.get("/api/alias/new")
async def api_alias_new(line: str = Query("outlook")):
    try:
        data = await generate_for(line)
        data["line"] = line
        return ok(data)
    except Exception as e:
        return fail(f"{type(e).__name__}: {str(e)[:150]}", 502)

@app.get("/api/inbox")
async def api_inbox(line: str = Query("outlook"), alias: str = Query(...), token: str = Query("")):
    try:
        data = await inbox_for(line, alias, token)
        return ok(data)
    except Exception as e:
        return fail(f"{type(e).__name__}: {str(e)[:150]}", 502)

# ================= 小牌自定义邮箱（fmail.men 公共 API）=================
# 小牌邮箱用于"应用验证只收大牌、不收小牌"的场景之外的通用注册；
# 支持用户自定义前缀（用户名），5 个小牌域名线路。
CUSTOM_DOMAINS = [
    "fmail.men", "exolinker.com", "uncmail.org", "sevril.win", "deislerlive.com",
    "guns.lat", "kuruptd.ink", "ougoods.com", "aquaflask.click", "brodilla.email",
    "canicasbrawl.com", "corpmail.club", "emailab.xyz", "emailawb.pro", "emailfoxi.pro",
    "emailvb.pro", "emailxo.pro", "fs6.baby", "gootsijs.com", "heroclash.info",
    "mail-temp.info", "mail-temp.pro", "mail-temp.shop", "mailmaxy.one", "safehouse.quest",
    "tempmailonline.co",
]
FMAIL_API = "https://fmail.men/api"

async def fmail_inbox(alias):
    """读取 fmail 邮箱（小牌线路共用），归一化为统一邮件结构。"""
    if "@" not in alias:
        return {"messages": []}
    prefix, domain = alias.rsplit("@", 1)
    if domain not in CUSTOM_DOMAINS:
        domain = "fmail.men"
    try:
        r = await client.get(f"{FMAIL_API}/inbox/{prefix}", params={"domain": domain}, timeout=15.0)
        d = r.json()
        msgs = []
        for m in (d.get("emails") or []):
            frm = m.get("sender") or m.get("from") or ""
            body = m.get("body") or m.get("body_text") or m.get("text") or ""
            if isinstance(frm, dict):
                frm = frm.get("address") or frm.get("email") or str(frm)
            msgs.append({
                "id": m.get("id") or m.get("token") or m.get("message_id") or str(m.get("timestamp") or m.get("date") or ""),
                "from": frm,
                "subject": m.get("subject") or "(无主题)",
                "body_text": body,
                "timestamp": m.get("timestamp") or m.get("date") or m.get("received_at") or "",
                "token": m.get("token") or "",
            })
        return {"messages": msgs, "alias": alias}
    except Exception:
        return {"messages": [], "alias": alias}

@app.get("/api/custom/domains")
async def api_custom_domains():
    return ok({"domains": CUSTOM_DOMAINS,
               "lines": [{"id": "custom-" + d, "domain": d, "suffix": "@" + d,
                          "name": "小牌 " + d} for d in CUSTOM_DOMAINS]})

@app.get("/api/custom/generate")
async def api_custom_generate(prefix: str = Query(...), domain: str = Query("fmail.men")):
    import re as _re
    prefix = (prefix or "").strip().lower()
    if domain not in CUSTOM_DOMAINS:
        return fail("不支持的小牌域名", 400)
    if not _re.fullmatch(r"[a-z0-9._-]{3,64}", prefix):
        return fail("前缀需 3-64 位，仅小写字母/数字/点/下划线/连字符", 400)
    alias = prefix + "@" + domain
    # fmail 无需创建，直接可收信；探测一次确认地址有效
    try:
        r = await client.get(f"{FMAIL_API}/inbox/{prefix}", params={"domain": domain}, timeout=12.0)
        if r.status_code >= 500:
            return fail("小牌服务暂不可用", 502)
    except Exception:
        pass  # 网络波动不阻断，收信时再取
    return ok({"alias": alias, "token": "", "domain": domain, "prefix": prefix,
               "via": "custom", "line": "custom-" + domain, "provider": "custom"})

@app.get("/api/custom/inbox")
async def api_custom_inbox(alias: str = Query(...)):
    if "@" not in alias:
        return fail("邮箱格式错误", 400)
    prefix, domain = alias.rsplit("@", 1)
    if domain not in CUSTOM_DOMAINS:
        return fail("不支持的小牌域名", 400)
    import re as _re
    if not _re.fullmatch(r"[a-z0-9._-]{1,64}", prefix):
        return fail("邮箱前缀错误", 400)
    return ok(await fmail_inbox(alias))

# ---------------- 用户 API（可选登录）----------------
@app.get("/api/auth/register")
async def auth_register(username: str = Query(...), password: str = Query(...)):
    username = (username or "").strip().lower()
    if not username or len(username) < 2: return fail("用户名至少 2 个字符", 400)
    if not password or len(password) < 4: return fail("密码至少 4 个字符", 400)
    async with _db_lock:
        if username in _db["users"]: return fail("用户名已存在", 409)
        salt = secrets.token_hex(16)
        _db["users"][username] = {"salt": salt, "hash": _hash_pwd(password, salt),
            "createdAt": time.time(), "mailboxes": {}, "emails": [], "activeId": "", "history": []}
        token = _new_token(); _db["tokens"][token] = username
        save_db()
    return ok({"token": token, "username": username})

@app.get("/api/auth/login")
async def auth_login(username: str = Query(...), password: str = Query(...)):
    username = (username or "").strip().lower()
    async with _db_lock:
        u = _db["users"].get(username)
        if not u or u["hash"] != _hash_pwd(password or "", u["salt"]):
            return fail("用户名或密码错误", 401)
        token = _new_token(); _db["tokens"][token] = username
        save_db()
    return ok({"token": token, "username": username})

@app.get("/api/auth/me")
async def auth_me(token: str = Query("")):
    username, u = await _user_from_req(token)
    if not u: return fail("未登录", 401)
    return ok({"username": username, "mailboxCount": len(u.get("mailboxes", {}))})

@app.get("/api/auth/logout")
async def auth_logout(token: str = Query("")):
    async with _db_lock:
        _db["tokens"].pop(token, None); save_db()
    return ok({"ok": True})

@app.get("/api/user/sync")
async def user_sync(token: str = Query(""), mailboxes: str = Query("{}"), emails: str = Query("[]"), activeId: str = Query("")):
    """登录后：把本地邮箱/邮件/历史同步到服务端保存"""
    username, u = await _user_from_req(token)
    if not u: return fail("未登录", 401)
    try: mb = json.loads(mailboxes)
    except Exception: mb = {}
    try: em = json.loads(emails)
    except Exception: em = []
    async with _db_lock:
        u["mailboxes"] = mb; u["emails"] = em[:100]; u["activeId"] = activeId
        save_db()
    return ok({"ok": True})

@app.get("/api/user/pull")
async def user_pull(token: str = Query("")):
    """登录后：从服务端取回邮箱数据（跨设备保留）"""
    username, u = await _user_from_req(token)
    if not u: return fail("未登录", 401)
    return ok({"mailboxes": u.get("mailboxes", {}), "emails": u.get("emails", []),
               "activeId": u.get("activeId", "")})

# ---------------- 后台 API（密码 CHANGE_ME__SET_YOUR_ADMIN_PASSWORD）----------------
def _admin_ok(token):
    return bool(token) and _db["tokens"].get(token) == "__admin__"

@app.get("/api/admin/login")
async def admin_login(password: str = Query("")):
    if password != ADMIN_PASSWORD: return fail("后台密码错误", 401)
    async with _db_lock:
        token = _new_token(); _db["tokens"][token] = "__admin__"; save_db()
    return ok({"token": token})

@app.get("/api/admin/overview")
async def admin_overview(token: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    async with _db_lock:
        users = []
        for name, u in _db["users"].items():
            users.append({"username": name, "createdAt": u.get("createdAt", 0),
                "mailboxCount": len(u.get("mailboxes", {})), "emailCount": len(u.get("emails", []))})
    return ok({"users": users, "lineCount": len(LINES), "userCount": len(users)})

@app.get("/api/admin/lines")
async def admin_lines(token: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    dynamic_ids = [x["id"] for x in load_extra_lines()]
    return ok({"lines": LINES, "dynamicIds": dynamic_ids})

@app.get("/api/admin/lines/add")
async def admin_line_add(
    token: str = Query(""), id: str = Query(""), name: str = Query(""),
    suffix: str = Query(""), via: str = Query("hiomail"),
    provider: str = Query("outlook"), brand: str = Query("Microsoft")):
    if not _admin_ok(token): return fail("未授权", 401)
    id=(id or "").strip(); name=(name or "").strip(); suffix=(suffix or "").strip()
    if not id or not name or not suffix.startswith("@"): return fail("参数不完整：id/name/suffix(@开头)", 400)
    if via not in ("hiomail", "temphotmail"): return fail("via 必须是 hiomail 或 temphotmail", 400)
    extras = load_extra_lines()
    if any(x["id"] == id for x in LINES): return fail("线路 id 已存在", 409)
    line = {"id": id, "name": name, "suffix": suffix, "source": "HioMail" if via=="hiomail" else "Temphotmail",
            "via": via, "provider": provider, "brand": brand}
    extras.append(line)
    with open(EXTRA_LINES_FILE, "w", encoding="utf-8") as f:
        json.dump(extras, f, ensure_ascii=False, indent=2)
    rebuild_lines()
    return ok({"ok": True, "line": line})

@app.get("/api/admin/lines/delete")
async def admin_line_delete(token: str = Query(""), id: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    extras = load_extra_lines()
    before = len(extras)
    extras = [x for x in extras if x["id"] != id]
    if len(extras) == before: return fail("只能删除后台添加的线路", 404)
    with open(EXTRA_LINES_FILE, "w", encoding="utf-8") as f:
        json.dump(extras, f, ensure_ascii=False, indent=2)
    rebuild_lines()
    return ok({"ok": True})

@app.get("/api/admin/user/mailboxes")
async def admin_user_mailboxes(token: str = Query(""), username: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    async with _db_lock:
        u = _db["users"].get(username)
        if not u: return fail("用户不存在", 404)
        return ok({"mailboxes": u.get("mailboxes", {})})

@app.get("/api/admin/mailbox/delete")
async def admin_mailbox_delete(token: str = Query(""), username: str = Query(""), mbid: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    async with _db_lock:
        u = _db["users"].get(username)
        if not u: return fail("用户不存在", 404)
        if mbid not in u.get("mailboxes", {}): return fail("邮箱不存在", 404)
        del u["mailboxes"][mbid]
        u["emails"] = [e for e in u.get("emails", []) if e.get("id") not in mbid]
        save_db()
    return ok({"ok": True})

@app.get("/api/admin/user/delete")
async def admin_user_delete(token: str = Query(""), username: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    async with _db_lock:
        if username not in _db["users"]: return fail("用户不存在", 404)
        del _db["users"][username]
        for t, n in list(_db["tokens"].items()):
            if n == username: del _db["tokens"][t]
        save_db()
    return ok({"ok": True})

# ---------------- App 远程配置 / 公告 / 版本更新 ----------------
@app.get("/api/app/config")
async def app_config():
    """App 启动拉取：主题、功能开关、引导语 —— 关键配置在服务器，改这里即可远程变"""
    cfg = load_app_config()
    return ok({"config": cfg, "announcements": load_announcements(),
               "serverTime": time.time()})

@app.get("/api/app/announcements")
async def app_announcements():
    return ok({"announcements": load_announcements()})

@app.get("/api/app/version")
async def app_version():
    """版本更新检测：App 对比本地 versionCode 决定是否提示更新"""
    cfg = load_app_config()
    return ok({"update": cfg.get("update", {})})

# 后台：公告管理
@app.get("/api/admin/announce/list")
async def admin_announce_list(token: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    return ok({"announcements": load_announcements()})

@app.get("/api/admin/announce/add")
async def admin_announce_add(token: str = Query(""), title: str = Query(""),
                             content: str = Query(""), pinned: int = Query(0),
                             kind: str = Query("info")):
    if not _admin_ok(token): return fail("未授权", 401)
    if not content.strip(): return fail("公告内容不能为空", 400)
    items = load_announcements()
    items.insert(0, {"id": secrets.token_hex(6), "title": title.strip() or "公告",
                     "content": content.strip(), "pinned": bool(pinned),
                     "kind": kind, "time": time.time()})
    save_announcements(items)
    return ok({"ok": True, "announcements": items})

@app.get("/api/admin/announce/delete")
async def admin_announce_delete(token: str = Query(""), aid: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    items = [a for a in load_announcements() if a.get("id") != aid]
    save_announcements(items)
    return ok({"ok": True, "announcements": items})

# 后台：远程配置（主题/功能开关/引导语）—— 重要配置在服务器，App 拉取后生效
@app.get("/api/admin/config/get")
async def admin_config_get(token: str = Query("")):
    if not _admin_ok(token): return fail("未授权", 401)
    return ok({"config": load_app_config()})

@app.get("/api/admin/config/save")
async def admin_config_save(token: str = Query(""), data: str = Query("")):
    """data 为 JSON 字符串（URL 编码），整体覆盖 app-config.json"""
    if not _admin_ok(token): return fail("未授权", 401)
    try:
        obj = json.loads(data)
        if not isinstance(obj, dict): raise ValueError("配置必须是对象")
        base = dict(DEFAULT_APP_CONFIG); base.update(obj)
        tmp = APP_CONFIG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(base, f, ensure_ascii=False, indent=2)
        os.replace(tmp, APP_CONFIG_FILE)
        return ok({"ok": True, "config": base})
    except Exception as e:
        return fail(f"保存失败: {str(e)[:150]}", 400)

@app.get("/admin")
async def admin_page():
    return FileResponse(os.path.join(HERE, "admin.html"))

@app.get("/")
async def index():
    return FileResponse(os.path.join(HERE, "index.html"))

app.mount("/", StaticFiles(directory=HERE, html=True), name="static")

# ==================== 直接运行入口（python server.py）====================
if __name__ == "__main__":
    import argparse
    _ap = argparse.ArgumentParser(description="monanemail 后端服务")
    _ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "3000")))
    _ap.add_argument("--host", default="0.0.0.0")
    _ap.add_argument("--no-browser", action="store_true")
    _args = _ap.parse_args()
    print(f"monanemail 服务启动：http://127.0.0.1:{_args.port}")
    try:
        import uvicorn
        uvicorn.run(app, host=_args.host, port=_args.port, log_level="warning")
    except ImportError:
        print("缺少依赖，请先运行：pip install fastapi uvicorn httpx")
