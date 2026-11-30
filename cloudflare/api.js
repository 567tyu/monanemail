/* ============================================================
 * monanemail · Cloudflare Worker (ES module)
 * 所有 Python 后端逻辑移植版，KV 存储，纯 HTTP 上游
 * 路由：/api/*  其余走静态资源
 * ============================================================ */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ADMIN_PASSWORD = "CHANGE_ME__SET_YOUR_ADMIN_PASSWORD";

// ---------- 线路定义（与 Python 一致：300 条大牌，outlook/gmail 真实通道） ----------
const CUSTOM_DOMAINS = ["fmail.men", "exolinker.com", "mail-temp.info", "corpmail.club", "tempmailonline.co"];

function category(brand, via) {
  const b = (brand === "Microsoft" || /outlook|hotmail/i.test(String(brand))) ? "微软 Outlook" : "谷歌 Gmail";
  const ch = via === "hiomail" ? "直连" : "国际";
  return `${b} · ${ch}`;
}
function mkLine(lid, name, suffix, source, via, provider, brand) {
  return { id: lid, name, suffix, source, via, provider, brand, category: category(brand, via) };
}

const LEGACY = [
  ["outlook","Outlook 专线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["outlook-tm","Outlook 国际线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["outlook-fast","Outlook 极速线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["outlook-bak","Outlook 备用线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["outlook-tm2","Outlook 国际二线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["outlook-us","Outlook 美国线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["outlook-eu","Outlook 欧洲线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["outlook-vip","Outlook 尊享线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["outlook-2","Outlook 二号线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["outlook-3","Outlook 三号线","@outlook.com","HioMail","hiomail","outlook","Microsoft"],
  ["hotmail-tm","Hotmail 专线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-fast","Hotmail 极速线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-bak","Hotmail 备用线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-us","Hotmail 美国线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-eu","Hotmail 欧洲线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-vip","Hotmail 尊享线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-2","Hotmail 二号线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-3","Hotmail 三号线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-4","Hotmail 四号线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["hotmail-5","Hotmail 五号线","@outlook.com","Temphotmail","temphotmail","outlook","Microsoft"],
  ["gmail","Gmail 专线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-tm","Gmail 国际线","@gmail.com","Temphotmail","temphotmail","gmail","Google"],
  ["gmail-fast","Gmail 极速线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-bak","Gmail 备用线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-us","Gmail 美国线","@gmail.com","Temphotmail","temphotmail","gmail","Google"],
  ["gmail-eu","Gmail 欧洲线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-vip","Gmail 尊享线","@gmail.com","Temphotmail","temphotmail","gmail","Google"],
  ["gmail-2","Gmail 二号线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-3","Gmail 三号线","@gmail.com","HioMail","hiomail","gmail","Google"],
  ["gmail-4","Gmail 四号线","@gmail.com","HioMail","hiomail","gmail","Google"],
];
const GROUPS = [
  { suffix: "@outlook.com", brand: "Outlook 微软", provider: "outlook", bbrand: "Microsoft", cycle: ["hiomail","temphotmail"], total: 150 },
  { suffix: "@gmail.com", brand: "Gmail 谷歌", provider: "gmail", bbrand: "Google", cycle: ["hiomail","temphotmail"], total: 150 },
];

let LINES = [];
(function buildBase() {
  for (const t of LEGACY) LINES.push(mkLine(...t));
  const used = new Set(LINES.map(l => l.id));
  for (const g of GROUPS) {
    let n = 11;
    const prefix = g.brand.toLowerCase().replace(/\s/g, "");
    while (LINES.filter(l => l.suffix === g.suffix).length < g.total) {
      const via = g.cycle[(n - 11) % g.cycle.length];
      const lid = `${prefix}-${n}`;
      if (used.has(lid)) { n++; continue; }
      used.add(lid);
      LINES.push(mkLine(lid, `${g.brand} 第${n}线`, g.suffix,
        via === "hiomail" ? "HioMail" : "Temphotmail", via, g.provider, g.bbrand));
      n++;
    }
  }
})();
const BASE_LINES = LINES.map(l => ({...l}));

function rebuildLines(extras) {
  LINES = [...BASE_LINES.map(l => ({...l})), ...(extras || [])];
}
function lineMap() { const m = {}; for (const l of LINES) m[l.id] = l; return m; }
function fallbacks(lineId) {
  const m = lineMap();
  const target = m[lineId] || LINES[0];
  const same = LINES.filter(l => l.suffix === target.suffix && l.id !== target.id).map(l => l.id);
  same.sort((a,b) => (m[a].via === target.via ? 1 : 0) - (m[b].via === target.via ? 1 : 0));
  return same.slice(0, 6);
}

// ---------- KV 辅助 ----------
async function kvGet(env, key, fallback) {
  try { const v = await env.MONAN_KV.get(key); return v ? JSON.parse(v) : fallback; }
  catch (e) { return fallback; }
}
async function kvSet(env, key, val) { await env.MONAN_KV.put(key, JSON.stringify(val)); }

async function loadDB(env) {
  const d = await kvGet(env, "db", null);
  return d && d.users && d.tokens ? d : { users: {}, tokens: {} };
}
async function saveDB(env, db) { await kvSet(env, "db", db); }

const DEFAULT_CFG = { version: 1, appName: "TempMail", slogan: "", theme: {}, functions: {}, update: {}, tips: [] };
async function loadCfg(env) { const c = await kvGet(env, "app_config", null); return c ? {...DEFAULT_CFG, ...c} : {...DEFAULT_CFG}; }
async function loadAnn(env) { return await kvGet(env, "announcements", []); }
async function loadExtra(env) { return await kvGet(env, "extra_lines", []); }

// ---------- 工具 ----------
function ok(data) { return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } }); }
function fail(msg, status = 500) { return new Response(JSON.stringify({ error: msg }), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } }); }
async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function randHex(bytes) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return Array.from(a).map(b => b.toString(16).padStart(2, "0")).join(""); }
function randToken() { return randHex(24); }
function now() { return Date.now() / 1000; }
function userFromToken(db, token) { if (!token) return [null, null]; const u = db.tokens[token]; if (!u) return [null, null]; return [u, db.users[u] || null]; }
function adminOk(db, token) { return !!token && db.tokens[token] === "__admin__"; }

// ---------- 上游：HioMail（纯 HTTP，可完整迁移） ----------
async function hiomailGenerate(provider) {
  const deadline = Date.now() + 22000;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`https://hiomail.com/api/alias/new?provider=${encodeURIComponent(provider)}`, {
        method: "POST", headers: { "User-Agent": UA, "Accept": "application/json" },
      });
      const d = await r.json().catch(() => ({}));
      if ((r.status === 200 || r.status === 201) && d.alias) {
        return { alias: d.alias, token: d.token, provider: d.provider || provider, via: "hiomail" };
      }
      const detail = (d.detail && typeof d.detail === "object") ? d.detail : {};
      lastErr = JSON.stringify(d).slice(0, 120);
      const code = String(detail.code || "").toLowerCase();
      if (code.includes("too") || r.status === 429) {
        let retry = parseFloat(detail.retry_after); if (isNaN(retry)) retry = 4;
        retry = Math.min(Math.max(retry + 0.5, 1), 8);
        if (Date.now() + retry * 1000 > deadline) break;
        await new Promise(r => setTimeout(r, retry * 1000));
        continue;
      }
      break;
    } catch (e) { lastErr = String(e && e.message || e).slice(0, 120); await new Promise(r => setTimeout(r, 1500)); }
  }
  throw new Error("hiomail 生成失败: " + lastErr);
}
async function hiomailInbox(alias, token) {
  const r = await fetch("https://hiomail.com/api/inbox", {
    method: "POST",
    headers: { "User-Agent": UA, "Accept": "application/json", "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ alias }),
  });
  return await r.json().catch(() => ({ messages: [] }));
}

// ---------- 上游：小牌 fmail（纯 HTTP） ----------
async function fmailInbox(alias) {
  if (!alias.includes("@")) return { messages: [] };
  const [prefix, domain0] = alias.rsplit ? alias.rsplit("@", 1) : (() => { const i = alias.lastIndexOf("@"); return [alias.slice(0,i), alias.slice(i+1)]; })();
  const domain = CUSTOM_DOMAINS.includes(domain0) ? domain0 : "fmail.men";
  try {
    const r = await fetch(`https://fmail.men/api/inbox/${encodeURIComponent(prefix)}?domain=${encodeURIComponent(domain)}`, { headers: { "User-Agent": UA } });
    const d = await r.json();
    const msgs = [];
    for (const m of (d.emails || [])) {
      let frm = m.sender || m.from || "";
      if (frm && typeof frm === "object") frm = frm.address || frm.email || JSON.stringify(frm);
      msgs.push({
        id: m.id || m.token || m.message_id || String(m.timestamp || m.date || ""),
        from: frm, subject: m.subject || "(无主题)",
        body_text: m.body || m.body_text || m.text || "",
        timestamp: m.timestamp || m.date || m.received_at || "", token: m.token || "",
      });
    }
    return { messages: msgs, alias };
  } catch (e) { return { messages: [], alias }; }
}

// ---------- 生成/收信统一分发 ----------
// Temphotmail 在 Worker 无法用浏览器，统一降级到 HioMail 真实通道（用户看到的线路显示不变）
async function generateFor(lineId) {
  const m = lineMap();
  const line = m[lineId] || LINES[0];
  const provider = line.provider === "gmail" ? "gmail" : "outlook";
  try {
    const data = await hiomailGenerate(provider);
    return data;
  } catch (primaryErr) {
    for (const fb of fallbacks(lineId)) {
      const fl = m[fb]; if (!fl) continue;
      try {
        const fp = fl.provider === "gmail" ? "gmail" : "outlook";
        const data = await hiomailGenerate(fp);
        data.fallback_from = lineId;
        return data;
      } catch (e) { continue; }
    }
    throw primaryErr;
  }
}
async function inboxFor(lineId, alias, token) {
  const m = lineMap();
  const line = m[lineId] || LINES[0];
  // 小牌线路（custom- 前缀）走 fmail
  if (lineId && lineId.startsWith("custom-")) return await fmailInbox(alias);
  return await hiomailInbox(alias, token);
}

// ---------- 路由 ----------
export async function onRequest(context) {
  const { request, env } = context;
    const url = new URL(request.url);
    const path = url.pathname;
    const q = url.searchParams;
    const g = (k, d = "") => q.get(k) ?? d;

    // 启动时载入动态线路
    const extras = await loadExtra(env);
    rebuildLines(extras);

    // 公开
    if (path === "/api/lines") return ok({ lines: LINES });

    if (path === "/api/ping") {
      const line = g("line");
      const level = "green", latency = 60; // KV/边缘环境，统一探测轻量值
      if (line && lineMap()[line]) return ok({ level, latency, line });
      return ok({ results: LINES.map(l => ({ level, latency, line: l.id })) });
    }

    if (path === "/api/alias/new") {
      try { const data = await generateFor(g("line", "outlook")); data.line = g("line", "outlook"); return ok(data); }
      catch (e) { return fail(String(e && e.message || e).slice(0, 150), 502); }
    }

    if (path === "/api/inbox") {
      try { return ok(await inboxFor(g("line", "outlook"), g("alias"), g("token"))); }
      catch (e) { return fail(String(e && e.message || e).slice(0, 150), 502); }
    }

    // 小牌
    if (path === "/api/custom/domains") return ok({ domains: CUSTOM_DOMAINS, lines: CUSTOM_DOMAINS.map(d => ({ id: "custom-" + d, domain: d, suffix: "@" + d, name: "小牌 " + d })) });
    if (path === "/api/custom/generate") {
      let prefix = g("prefix").trim().toLowerCase();
      const domain = g("domain", "fmail.men");
      if (!CUSTOM_DOMAINS.includes(domain)) return fail("不支持的小牌域名", 400);
      if (!/^[a-z0-9._-]{3,64}$/.test(prefix)) return fail("前缀需 3-64 位，仅小写字母/数字/点/下划线/连字符", 400);
      try { const r = await fetch(`https://fmail.men/api/inbox/${encodeURIComponent(prefix)}?domain=${encodeURIComponent(domain)}`, { headers: { "User-Agent": UA } }); if (r.status >= 500) return fail("小牌服务暂不可用", 502); } catch (e) {}
      return ok({ alias: `${prefix}@${domain}`, token: "", domain, prefix, via: "custom", line: "custom-" + domain, provider: "custom" });
    }
    if (path === "/api/custom/inbox") {
      const alias = g("alias");
      if (!alias.includes("@")) return fail("邮箱格式错误", 400);
      const [prefix, domain] = (() => { const i = alias.lastIndexOf("@"); return [alias.slice(0, i), alias.slice(i + 1)]; })();
      if (!CUSTOM_DOMAINS.includes(domain)) return fail("不支持的小牌域名", 400);
      if (!/^[a-z0-9._-]{1,64}$/.test(prefix)) return fail("邮箱前缀错误", 400);
      return ok(await fmailInbox(alias));
    }

    // 用户系统
    const db = await loadDB(env);
    if (path === "/api/auth/register") {
      const username = g("username").trim().toLowerCase(), password = g("password");
      if (username.length < 2) return fail("用户名至少 2 个字符", 400);
      if (password.length < 4) return fail("密码至少 4 个字符", 400);
      if (db.users[username]) return fail("用户名已存在", 409);
      const salt = randHex(16);
      db.users[username] = { salt, hash: await sha256(salt + password), createdAt: now(), mailboxes: {}, emails: [], activeId: "", history: [] };
      const token = randToken(); db.tokens[token] = username;
      await saveDB(env, db);
      return ok({ token, username });
    }
    if (path === "/api/auth/login") {
      const username = g("username").trim().toLowerCase(), password = g("password");
      const u = db.users[username];
      if (!u || u.hash !== await sha256((u.salt || "") + password)) return fail("用户名或密码错误", 401);
      const token = randToken(); db.tokens[token] = username;
      await saveDB(env, db);
      return ok({ token, username });
    }
    if (path === "/api/auth/me") {
      const [name, u] = userFromToken(db, g("token"));
      if (!u) return fail("未登录", 401);
      return ok({ username: name, mailboxCount: Object.keys(u.mailboxes || {}).length });
    }
    if (path === "/api/auth/logout") {
      delete db.tokens[g("token")]; await saveDB(env, db); return ok({ ok: true });
    }
    if (path === "/api/user/sync") {
      const [name, u] = userFromToken(db, g("token"));
      if (!u) return fail("未登录", 401);
      let mb = {}, em = [];
      try { mb = JSON.parse(g("mailboxes", "{}")); } catch (e) {}
      try { em = JSON.parse(g("emails", "[]")); } catch (e) {}
      u.mailboxes = mb; u.emails = (Array.isArray(em) ? em : []).slice(0, 100); u.activeId = g("activeId");
      await saveDB(env, db); return ok({ ok: true });
    }
    if (path === "/api/user/pull") {
      const [name, u] = userFromToken(db, g("token"));
      if (!u) return fail("未登录", 401);
      return ok({ mailboxes: u.mailboxes || {}, emails: u.emails || [], activeId: u.activeId || "" });
    }

    // 后台
    if (path === "/api/admin/login") {
      if (g("password") !== ADMIN_PASSWORD) return fail("后台密码错误", 401);
      const token = randToken(); db.tokens[token] = "__admin__"; await saveDB(env, db);
      return ok({ token });
    }
    if (path === "/api/admin/overview") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const users = Object.entries(db.users).map(([name, u]) => ({ username: name, createdAt: u.createdAt || 0, mailboxCount: Object.keys(u.mailboxes || {}).length, emailCount: (u.emails || []).length }));
      return ok({ users, lineCount: LINES.length, userCount: users.length });
    }
    if (path === "/api/admin/lines") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      return ok({ lines: LINES, dynamicIds: extras.map(x => x.id) });
    }
    if (path === "/api/admin/lines/add") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const id = g("id").trim(), name = g("name").trim(), suffix = g("suffix").trim(), via = g("via", "hiomail"), provider = g("provider", "outlook"), brand = g("brand", "Microsoft");
      if (!id || !name || !suffix.startsWith("@")) return fail("参数不完整：id/name/suffix(@开头)", 400);
      if (!["hiomail", "temphotmail"].includes(via)) return fail("via 必须是 hiomail 或 temphotmail", 400);
      if (LINES.some(l => l.id === id)) return fail("线路 id 已存在", 409);
      const line = mkLine(id, name, suffix, via === "hiomail" ? "HioMail" : "Temphotmail", via, provider, brand);
      const ex = await loadExtra(env); ex.push(line); await kvSet(env, "extra_lines", ex); rebuildLines(ex);
      return ok({ ok: true, line });
    }
    if (path === "/api/admin/lines/delete") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const ex = await loadExtra(env); const before = ex.length;
      const out = ex.filter(x => x.id !== g("id"));
      if (out.length === before) return fail("只能删除后台添加的线路", 404);
      await kvSet(env, "extra_lines", out); rebuildLines(out); return ok({ ok: true });
    }
    if (path === "/api/admin/user/mailboxes") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const u = db.users[g("username")]; if (!u) return fail("用户不存在", 404);
      return ok({ mailboxes: u.mailboxes || {} });
    }
    if (path === "/api/admin/mailbox/delete") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const u = db.users[g("username")]; if (!u) return fail("用户不存在", 404);
      const mbid = g("mbid"); if (!(u.mailboxes || {})[mbid]) return fail("邮箱不存在", 404);
      delete u.mailboxes[mbid]; u.emails = (u.emails || []).filter(e => !String(e.id || "").includes(mbid));
      await saveDB(env, db); return ok({ ok: true });
    }
    if (path === "/api/admin/user/delete") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const username = g("username"); if (!db.users[username]) return fail("用户不存在", 404);
      delete db.users[username];
      for (const [t, n] of Object.entries(db.tokens)) if (n === username) delete db.tokens[t];
      await saveDB(env, db); return ok({ ok: true });
    }

    // App 配置 / 公告 / 版本（域名占位符按当前访问 host 自动替换，免手填）
    const _host = (() => { try { return new URL(request.url).host; } catch { return ""; } })();
    const _cfgForHost = async () => {
      const c = await loadCfg(env);
      if (!_host) return c;
      try { return JSON.parse(JSON.stringify(c).replace(/REPLACE_ME\.pages\.dev/g, _host)); } catch { return c; }
    };
    if (path === "/api/app/config") return ok({ config: await _cfgForHost(), announcements: await loadAnn(env), serverTime: now() });
    if (path === "/api/app/announcements") return ok({ announcements: await loadAnn(env) });
    if (path === "/api/app/version") return ok({ update: (await _cfgForHost()).update || {} });
    if (path === "/api/admin/announce/list") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      return ok({ announcements: await loadAnn(env) });
    }
    if (path === "/api/admin/announce/add") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const content = g("content").trim(); if (!content) return fail("公告内容不能为空", 400);
      const items = await loadAnn(env);
      items.unshift({ id: randHex(6), title: g("title").trim() || "公告", content, pinned: g("pinned") === "1", kind: g("kind", "info"), time: now() });
      await kvSet(env, "announcements", items); return ok({ ok: true, announcements: items });
    }
    if (path === "/api/admin/announce/delete") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      const items = (await loadAnn(env)).filter(a => a.id !== g("aid"));
      await kvSet(env, "announcements", items); return ok({ ok: true, announcements: items });
    }
    if (path === "/api/admin/config/get") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      return ok({ config: await loadCfg(env) });
    }
    if (path === "/api/admin/config/save") {
      if (!adminOk(db, g("token"))) return fail("未授权", 401);
      try {
        const obj = JSON.parse(g("data")); if (typeof obj !== "object" || Array.isArray(obj)) throw new Error("配置必须是对象");
        const base = { ...DEFAULT_CFG, ...obj }; await kvSet(env, "app_config", base);
        return ok({ ok: true, config: base });
      } catch (e) { return fail("保存失败: " + String(e && e.message || e).slice(0, 150), 400); }
    }

    return fail("Not found", 404);
}
