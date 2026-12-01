/* ============================================================
   monanemail · Material Design 3
   三大功能：① 获取邮箱  ② 获取邮件  ③ 切换邮箱
   - 全部大牌线路（Outlook / Hotmail / Live / Gmail）
   - 红绿灯线路检测（延迟状态）
   - 每人独立邮箱（浏览器本地隔离，不共用）+ 历史邮箱可选
   ============================================================ */

const API_BASE = '/api';
const STORE_KEY = 'tm-mailboxes-v3';        // {mbId: {alias, token, line, provider, via, createdAt}}
const MESSAGES_KEY = 'tm-messages-v3';       // 当前邮箱邮件
const ACTIVE_KEY = 'tm-active-mb-v3';        // 当前邮箱 id
const PING_KEY = 'tm-ping-v3';
const AUTH_KEY = 'tm-auth-v3';        // {token, username} 登录态（可选）
const ADMIN_KEY = 'tm-admin-v3';      // 后台 token

const $ = (sel) => document.querySelector(sel);

const state = {
  lines: [],
  mailboxes: {},        // mbId -> mailbox 对象
  activeId: null,       // 当前邮箱 id
  emails: [],
  selectedId: null,
  switching: false,
  initializing: true,
  ping: {},             // lineId -> {level, latency}
  pinging: false,
  sheetTab: 'lines',
  auth: null,          // {token, username}
  announcements: [],   // 公告缓存
  adminToken: '',
};

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function timeLabel(date) {
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  const diff = (Date.now() - d.getTime()) / 60000;
  if (diff < 1) return '刚刚';
  if (diff < 60) return `${Math.floor(diff)} 分钟前`;
  if (diff < 1440) return `${Math.floor(diff / 60)} 小时前`;
  if (diff < 2880) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
function avatarColor(name) {
  const palette = ['#6750a4', '#7d5260', '#00639b', '#497b52', '#9a6700', '#b3261e', '#5b4a8a', '#0b6e6e'];
  let hash = 0;
  for (let i = 0; i < (name || '').length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  return palette[Math.abs(hash) % palette.length];
}
function initial(name) { return (name || '?').trim().charAt(0).toUpperCase(); }

let snackTimer;
function toast(msg) {
  const bar = $('#snackbar');
  bar.textContent = msg;
  bar.classList.add('show');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => bar.classList.remove('show'), 3000);
}

/* ---------- 存储（每人浏览器独立）---------- */
function persist() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state.mailboxes));
    localStorage.setItem(MESSAGES_KEY, JSON.stringify(state.emails.slice(0, 100)));
    localStorage.setItem(ACTIVE_KEY, state.activeId || '');
    localStorage.setItem(PING_KEY, JSON.stringify({ ts: Date.now(), data: state.ping }));
  } catch (e) {}
}
function restore() {
  try {
    state.mailboxes = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    state.emails = JSON.parse(localStorage.getItem(MESSAGES_KEY) || '[]');
    state.activeId = localStorage.getItem(ACTIVE_KEY) || null;
    const p = JSON.parse(localStorage.getItem(PING_KEY) || 'null');
    if (p && p.data && Date.now() - p.ts < 60000) state.ping = p.data;
    state.auth = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
    state.adminToken = localStorage.getItem(ADMIN_KEY) || '';
  } catch (e) {}
}
function lineById(id) { return state.lines.find((l) => l.id === id); }
function activeMailbox() { return state.activeId ? state.mailboxes[state.activeId] : null; }
function mbId(alias, line) { return `${line}::${alias}`; }
function historySorted() {
  return Object.values(state.mailboxes).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/* ---------- API ---------- */
async function apiGet(path, params = {}) {
  const q = new URLSearchParams();
  Object.keys(params).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null) q.append(k, params[k]);
  });
  const url = API_BASE + path + (q.toString() ? '?' + q.toString() : '');
  const res = await fetch(url, { cache: 'no-store' });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (!res.ok) {
    const err = new Error(data.error || ('HTTP ' + res.status));
    err.status = res.status;
    throw err;
  }
  return data;
}

async function loadLines() {
  try {
    const data = await apiGet('/lines');
    state.lines = data.lines || [];
  } catch (e) {
    state.lines = [
      { id: 'outlook', name: 'Outlook 专线', suffix: '@outlook.com', source: 'HioMail', via: 'hiomail', provider: 'outlook', brand: 'Microsoft' },
      { id: 'gmail', name: 'Gmail 专线', suffix: '@gmail.com', source: 'HioMail', via: 'hiomail', provider: 'gmail', brand: 'Google' },
    ];
  }
}

async function generateForLine(lineId) {
  const data = await apiGet('/alias/new', { line: lineId });
  if (!data.alias) throw new Error(data.error || '生成失败');
  return {
    alias: data.alias, token: data.token || '', line: lineId,
    provider: data.provider, via: data.via, createdAt: Date.now(),
  };
}

/* ---------- 线路检测（红绿灯）---------- */
async function runPing(manual = false) {
  if (state.pinging) return;
  state.pinging = true;
  const btn = $('#pingBtn');
  btn.disabled = true;
  btn.classList.add('scanning');
  $('#pingHint').textContent = '检测中…';
  renderLineGrid();
  try {
    const data = await apiGet('/ping');
    (data.results || []).forEach((r) => { state.ping[r.line] = r; });
    persist();
    toast(manual ? '线路检测完成' : '线路状态已更新');
  } catch (e) {
    $('#pingHint').textContent = '检测失败，稍后重试';
  } finally {
    state.pinging = false;
    btn.disabled = false;
    btn.classList.remove('scanning');
    $('#pingHint').textContent = '刚刚更新';
    renderLineGrid();
  }
}
function lightFor(lineId) {
  return state.ping[lineId] || null;
}
function lightHtml(lineId) {
  const p = lightFor(lineId);
  if (!p) {
    return `<span class="line-light"><span class="traffic"><i class="bulb top"></i><i class="bulb mid"></i><i class="bulb bot"></i></span><span class="latency checking">—</span></span>`;
  }
  const ms = p.latency != null ? (p.latency >= 1000 ? (p.latency / 1000).toFixed(1) + 's' : p.latency + 'ms') : '—';
  return `<span class="line-light" data-level="${esc(p.level)}" title="${esc(p.level === 'green' ? '流畅' : p.level === 'yellow' ? '较慢' : '卡顿')}">
    <span class="traffic"><i class="bulb top"></i><i class="bulb mid"></i><i class="bulb bot"></i></span>
    <span class="latency">${ms}</span></span>`;
}

/* ---------- 面板 ---------- */
function openLineSheet() {
  const sheet = $('#lineSheet');
  sheet.classList.add('open');
  switchTab('lines');
  renderLineGrid();
  if (!Object.keys(state.ping).length) runPing(false);
}
function closeLineSheet() { $('#lineSheet').classList.remove('open'); }

function switchTab(tab) {
  state.sheetTab = tab;
  $('#tabLines').classList.toggle('active', tab === 'lines');
  $('#tabHistory').classList.toggle('active', tab === 'history');
  $('#bodyLines').hidden = tab !== 'lines';
  $('#bodyHistory').hidden = tab !== 'history';
  if (tab === 'history') renderHistory();
}

function lineIcon(l) {
  if (l.suffix && (l.suffix.includes('outlook') || l.suffix.includes('hotmail') || l.suffix.includes('live') || l.suffix.includes('msn'))) return 'mail';
  if (l.suffix && (l.suffix.includes('gmail') || l.suffix.includes('googlemail'))) return 'alternate_email';
  return 'public';
}

function groupLines(lines) {
  const groups = [];
  const map = new Map();
  lines.forEach((l) => {
    // 优先按大牌分类（品牌+通道）分组，让分类更多；无分类时回退到后缀
    const key = l.category || l.suffix || '@other';
    if (!map.has(key)) {
      const g = { suffix: key, brand: l.brand || '', items: [] };
      map.set(key, g);
      groups.push(g);
    }
    map.get(key).items.push(l);
  });
  return groups;
}

function groupLabel(key) {
  const s = String(key || '');
  if (s.includes('Outlook') || s.includes('微软') || s.includes('outlook') || s.includes('hotmail')) return '微软大牌';
  if (s.includes('Gmail') || s.includes('谷歌') || s.includes('gmail')) return '谷歌大牌';
  return '真实大牌';
}

function renderLineGrid() {
  const grid = $('#lineGrid');
  const activeLine = activeMailbox() ? activeMailbox().line : null;
  const groups = groupLines(state.lines);
  grid.innerHTML = groups.map((g) => {
    const items = g.items.map((l) => {
      const active = l.id === activeLine;
      const mb = Object.values(state.mailboxes).find((m) => m.line === l.id);
      return `
        <button class="line-item ${active ? 'active' : ''}" data-line="${esc(l.id)}">
          <span class="line-icon material-symbols-rounded">${lineIcon(l)}</span>
          <span class="line-info">
            <span class="line-name">${esc(l.name)}${active ? ' <span class="line-current">当前</span>' : ''}</span>
            <span class="line-meta"><span class="line-suffix">${esc(l.suffix)}</span><span class="line-api">${esc(l.source)}</span></span>
            ${mb ? `<span class="line-addr">${esc(mb.alias)}</span>` : ''}
          </span>
          ${lightHtml(l.id)}
          <span class="line-check material-symbols-rounded">check</span>
        </button>`;
    }).join('');
    const realSuffix = g.items[0] ? g.items[0].suffix : '';
    return `
      <section class="line-group" data-suffix="${esc(g.suffix)}">
        <div class="line-group-head">
          <span class="line-group-icon material-symbols-rounded">mail</span>
          <span class="line-group-info">
            <span class="line-group-name">${esc(g.suffix)}</span>
            <span class="line-group-sub">${realSuffix ? esc(realSuffix) + ' · ' : ''}${groupLabel(g.suffix)} · ${g.items.length} 条线路</span>
          </span>
          <span class="line-group-chevron" aria-hidden="true"></span>
        </div>
        <div class="line-grid">${items}</div>
      </section>`;
  }).join('');
  grid.querySelectorAll('.line-item').forEach((el) => {
    el.addEventListener('click', () => chooseLine(el.dataset.line));
  });
  grid.querySelectorAll('.line-group-head').forEach((head) => {
    head.addEventListener('click', () => {
      head.parentElement.classList.toggle('collapsed');
    });
  });
  renderIcons(grid);
}

function renderHistory() {
  const list = $('#historyList');
  $('#historyCount').textContent = String(Object.keys(state.mailboxes).length);
  const items = historySorted();
  if (!items.length) {
    list.innerHTML = `<div class="history-empty"><span class="material-symbols-rounded">history</span><p>还没有邮箱，去「邮箱线路」生成一个吧</p></div>`;
    renderIcons(list);
    return;
  }
  list.innerHTML = items.map((m) => {
    const line = lineById(m.line);
    const active = m.alias && state.activeId === mbId(m.alias, m.line);
    return `
      <div class="history-card ${active ? 'active' : ''}" data-id="${esc(mbId(m.alias, m.line))}">
        <div class="mail-avatar" style="background:${avatarColor(m.alias)}">${esc(initial(m.alias))}</div>
        <div class="history-info">
          <span class="history-addr">${esc(m.alias)}</span>
          <span class="history-sub">${esc(line ? line.name : m.line)} ${esc(line ? line.suffix : '')} · ${timeLabel(m.createdAt)}</span>
        </div>
        <button class="history-delete" data-del="${esc(mbId(m.alias, m.line))}" title="移除此邮箱">
          <span class="material-symbols-rounded">delete</span>
        </button>
      </div>`;
  }).join('');
  list.querySelectorAll('.history-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.history-delete')) return;
      activateMb(card.dataset.id);
    });
  });
  list.querySelectorAll('.history-delete').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.del;
      delete state.mailboxes[id];
      if (state.activeId === id) state.activeId = null;
      persist();
      renderHistory();
      renderLineGrid();
      toast('已从历史中移除');
    });
  });
  renderIcons(list);
}

/* ---------- 邮箱切换 / 生成 ---------- */
function activateMb(id) {
  const mb = state.mailboxes[id];
  if (!mb) return;
  closeLineSheet();
  state.activeId = id;
  state.emails = [];
  state.selectedId = null;
  $('#readerPanel').classList.remove('open');
  persist();
  renderAll();
  toast(`已切换到 ${mb.alias}`);
  loadMessages(true);
}

async function chooseLine(lineId) {
  if (state.switching) return;
  const existing = Object.values(state.mailboxes).find((m) => m.line === lineId);
  if (existing) { activateMb(mbId(existing.alias, existing.line)); return; }
  state.switching = true;
  closeLineSheet();
  const btn = $('#switchBtn');
  btn.classList.add('spinning');
  const line = lineById(lineId);
  toast(`正在通过 ${line ? line.name : lineId} 生成专属邮箱…`);
  try {
    const mb = await generateForLine(lineId);
    const id = mbId(mb.alias, mb.line);
    state.mailboxes[id] = mb;
    state.activeId = id;
    state.emails = [];
    state.selectedId = null;
    $('#readerPanel').classList.remove('open');
    persist();
    renderAll();
    toast(`专属邮箱已生成：${mb.alias}`);
    loadMessages(true);
  } catch (e) {
    toast('生成失败：' + (e.message || '请稍后重试'));
  } finally {
    state.switching = false;
    setTimeout(() => btn.classList.remove('spinning'), 600);
  }
}

/* ---------- 功能②：获取邮件 ---------- */
function mapMessage(m) {
  const from = m.from || m.sender || {};
  const fromName = typeof from === 'string' ? from : (from.name || from.address || '未知发件人');
  const fromAddr = typeof from === 'string' ? '' : (from.address || '');
  let bodyText = m.body_text || m.body || m.text || m.bodyPreview || '';
  if (typeof bodyText !== 'string') bodyText = JSON.stringify(bodyText);
  bodyText = bodyText.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  const paragraphs = bodyText.split(/\n+/).map((s) => s.trim()).filter(Boolean).slice(0, 14);
  const id = m.id || m.uuid || `${fromAddr}-${m.subject}-${m.timestamp || m.date}`;
  return {
    id, from: fromName, addr: fromAddr,
    subject: m.subject || '(无主题)',
    body: paragraphs.length ? paragraphs : ['（此邮件无正文内容）'],
    date: m.timestamp || m.date || m.received_at || new Date().toISOString(),
  };
}

async function loadMessages(silent = false) {
  const mb = activeMailbox();
  if (!mb) return;
  lastPollAt = Date.now();
  try {
    const data = await apiGet('/inbox', { line: mb.line, alias: mb.alias, token: mb.token || '' });
    const prevIds = new Set(state.emails.map((e) => e.id));
    state.emails = (data.messages || []).map(mapMessage);
    state.emails.sort((a, b) => new Date(b.date) - new Date(a.date));
    const fresh = state.emails.filter((e) => !prevIds.has(e.id)).length;
    persist();
    renderAll();
    if (state.auth) syncToCloud();   // 登录态：静默同步到服务端
    if (fresh > 0) {
      toast(`收到 ${fresh} 封新邮件`);
      flashNewMail();
    } else if (!silent) {
      toast(`已同步，共 ${state.emails.length} 封邮件`);
    }
  } catch (e) {
    if (!silent) toast('获取邮件失败，请稍后重试');
  }
}

function flashNewMail() {
  const el = $('#refreshBtn');
  if (!el) return;
  el.classList.add('new-mail');
  setTimeout(() => el.classList.remove('new-mail'), 1500);
}

/* ---------- 渲染 ---------- */
function renderList() {
  const list = $('#mailList');
  $('#mailCount').textContent = `${state.emails.length} 封`;
  if (state.initializing && state.emails.length === 0) {
    list.innerHTML = `<div class="empty-state" style="margin:40px auto 0"><span class="material-symbols-rounded">progress_activity</span><h3>正在获取邮件…</h3></div>`;
    renderIcons(list);
    return;
  }
  if (state.emails.length === 0) {
    list.innerHTML = `<div class="empty-state" style="margin:40px auto 0">
      <span class="material-symbols-rounded">inbox</span>
      <h3>收件箱是空的</h3><p>把任意邮件发到上方邮箱地址，几秒内就会出现在这里。</p></div>`;
    renderIcons(list);
    return;
  }
  list.innerHTML = state.emails.map((e) => `
    <article class="mail-card ${state.selectedId === e.id ? 'selected' : ''}" data-id="${esc(e.id)}">
      <div class="mail-card-top">
        <div class="mail-avatar" style="background:${avatarColor(e.from)}">${esc(initial(e.from))}</div>
        <span class="mail-from">${esc(e.from)}</span>
        <span class="mail-time">${timeLabel(e.date)}</span>
      </div>
      <div class="mail-subject">${esc(e.subject)}</div>
      <div class="mail-preview">${esc(e.body.join(' '))}</div>
    </article>`).join('');
  list.querySelectorAll('.mail-card').forEach((card) => {
    card.addEventListener('click', () => openEmail(card.dataset.id));
  });
}

function renderReader() {
  const panel = $('#readerPanel');
  const email = state.emails.find((e) => e.id === state.selectedId);
  if (!email) {
    panel.innerHTML = `<div class="empty-state">
      <span class="material-symbols-rounded">mark_email_read</span>
      <h3>选择一封邮件</h3><p>从左侧列表中点击邮件，在这里阅读内容。</p></div>`;
    renderIcons(panel);
    return;
  }
  const bodyHtml = email.body.map((line) => {
    const code = line.match(/\b\d{4,8}\b/);
    if (code && /验证|code|otp|验证码/i.test(line)) {
      return `<p>${esc(line.replace(code[0], ''))}</p><div class="code-box">${esc(code[0])}</div>`;
    }
    return `<p>${esc(line)}</p>`;
  }).join('');
  const mb = activeMailbox();
  panel.innerHTML = `
    <div class="reader-toolbar">
      <button class="icon-btn" id="readerBack" title="返回"><span class="material-symbols-rounded">arrow_back</span></button>
    </div>
    <div class="reader-content">
      <h2 class="reader-subject">${esc(email.subject)}</h2>
      <div class="reader-meta">
        <div class="mail-avatar" style="background:${avatarColor(email.from)}">${esc(initial(email.from))}</div>
        <div>
          <div class="reader-from-name">${esc(email.from)}</div>
          <div class="reader-from-addr">${esc(email.addr)}</div>
        </div>
        <div class="reader-to">发送至 ${esc(mb ? mb.alias : '')}<br/>${timeLabel(email.date)}</div>
      </div>
      <div class="reader-divider"></div>
      <div class="reader-body">${bodyHtml}</div>
    </div>`;
  renderIcons(panel);
  $('#readerBack').addEventListener('click', () => {
    panel.classList.remove('open');
    state.selectedId = null;
    renderList();
  });
}

function renderAll() {
  const mb = activeMailbox();
  const line = mb ? lineById(mb.line) : null;
  const addrEl = $('#currentAddress');
  if (mb) {
    addrEl.textContent = mb.alias;
    addrEl.classList.remove('address-error');
  } else if (state.initializing) {
    addrEl.textContent = '正在获取邮箱…';
    addrEl.classList.remove('address-error');
  } else {
    addrEl.textContent = '邮箱获取失败，点「切换邮箱」重试';
    addrEl.classList.add('address-error');
  }
  $('#activeLineName').textContent = line ? line.name : '临时邮箱';
  renderList();
  renderReader();
}

function openEmail(id) {
  const email = state.emails.find((e) => e.id === id);
  if (!email) return;
  state.selectedId = id;
  renderAll();
  $('#readerPanel').classList.add('open');
}

/* ---------- 功能①：复制邮箱 ---------- */
function copyText(text, msg) {
  const done = () => toast(msg || '已复制到剪贴板');
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else {
    fallbackCopy(text, done);
  }
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动选择'); }
  document.body.removeChild(ta);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const icon = $('#themeIcon');
  if (icon) {
    if (window.setIcon) window.setIcon(icon, theme === 'dark' ? 'light_mode' : 'dark_mode');
    else { icon.textContent = theme === 'dark' ? 'light_mode' : 'dark_mode'; renderIcons(icon.parentElement); }
  }
  localStorage.setItem('tm-theme', theme);
}

/* ---------- 初始化 ---------- */
async function init() {
  const savedTheme = localStorage.getItem('tm-theme') ||
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyTheme(savedTheme);

  $('#copyBtn').addEventListener('click', () => {
    const mb = activeMailbox();
    if (mb) copyText(mb.alias, '邮箱地址已复制');
  });
  $('#switchBtn').addEventListener('click', openLineSheet);
  $('#lineSheetBackdrop').addEventListener('click', closeLineSheet);
  $('#closeSheetBtn').addEventListener('click', closeLineSheet);
  $('#pingBtn').addEventListener('click', () => runPing(true));
  $('#tabLines').addEventListener('click', () => switchTab('lines'));
  $('#tabHistory').addEventListener('click', () => switchTab('history'));
  $('#refreshBtn').addEventListener('click', async () => {
    const icon = $('#refreshBtn .icon-svg');
    if (icon) { icon.style.transition = 'transform .6s var(--easing)'; icon.style.transform = 'rotate(360deg)'; setTimeout(() => { icon.style.transform = ''; }, 600); }
    await loadMessages(false);
  });
  $('#themeToggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    toast(next === 'dark' ? '已切换到深色模式' : '已切换到浅色模式');
  });

  // 公告
  $('#noticeBtn').addEventListener('click', openNotice);
  $('#closeNoticeBtn').addEventListener('click', closeNotice);
  $('#noticeBackdrop').addEventListener('click', closeNotice);
  // 登录 / 云端保留
  $('#authBtn').addEventListener('click', openAuth);
  $('#closeAuthBtn').addEventListener('click', closeAuth);
  $('#authBackdrop').addEventListener('click', closeAuth);
  $('#doRegisterBtn').addEventListener('click', doRegister);
  $('#doLoginBtn').addEventListener('click', doLogin);
  $('#logoutBtn').addEventListener('click', doLogout);
  // 手机 App 下载面板
  $('#appBtn').addEventListener('click', openAppSheet);
  $('#closeAppSheetBtn').addEventListener('click', closeAppSheet);
  $('#appSheetBackdrop').addEventListener('click', closeAppSheet);
  $('#appCopyBtn').addEventListener('click', copyAppLink);

  await loadLines();
  restore();
  renderAll();

  // 没有选中邮箱时，取历史里第一个 / 或默认 Outlook 大牌生成一个
  if (!state.activeId || !state.mailboxes[state.activeId]) {
    const first = historySorted()[0];
    if (first) {
      state.activeId = mbId(first.alias, first.line);
    } else {
      try {
        const mb = await generateForLine('outlook');
        const id = mbId(mb.alias, mb.line);
        state.mailboxes[id] = mb;
        state.activeId = id;
      } catch (e) {
        toast('获取邮箱失败，请点切换邮箱重试');
      }
    }
    persist();
    renderAll();
  }

  state.initializing = false;
  updateAuthUI();
  renderAll();
  // 已登录：先从云端恢复邮箱，再收信
  if (state.auth) {
    try { await pullFromCloud(); renderAll(); } catch (e) {}
  }
  loadMessages(true);
  startFastPolling();
}

/* ---------- 登录 / 云端同步 ---------- */
let syncTimer = null;
function syncToCloud() {
  if (!state.auth) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    try {
      await apiGet('/user/sync', {
        token: state.auth.token,
        mailboxes: JSON.stringify(state.mailboxes),
        emails: JSON.stringify(state.emails),
        activeId: state.activeId || '',
      });
    } catch (e) {}
  }, 800);
}

async function doRegister() {
  const u = ($('#authUser').value || '').trim();
  const p = $('#authPass').value || '';
  if (!u || !p) { toast('请填写用户名和密码'); return; }
  try {
    const d = await apiGet('/auth/register', { username: u, password: p });
    state.auth = { token: d.token, username: d.username };
    localStorage.setItem(AUTH_KEY, JSON.stringify(state.auth));
    closeAuth();
    await syncToCloudNow();
    updateAuthUI();
    toast('注册成功，邮箱已开始云端保留');
  } catch (e) { toast('注册失败：' + (e.message || '请重试')); }
}

async function doLogin() {
  const u = ($('#authUser').value || '').trim();
  const p = $('#authPass').value || '';
  if (!u || !p) { toast('请填写用户名和密码'); return; }
  try {
    const d = await apiGet('/auth/login', { username: u, password: p });
    state.auth = { token: d.token, username: d.username };
    localStorage.setItem(AUTH_KEY, JSON.stringify(state.auth));
    closeAuth();
    await pullFromCloud();
    updateAuthUI();
    renderAll();
    loadMessages(true);
    toast('登录成功，已恢复你的邮箱');
  } catch (e) { toast('登录失败：' + (e.message || '请检查账号密码')); }
}

async function doLogout() {
  if (state.auth) { try { await apiGet('/auth/logout', { token: state.auth.token }); } catch (e) {} }
  state.auth = null;
  localStorage.removeItem(AUTH_KEY);
  updateAuthUI();
  toast('已退出登录，邮箱仍保留在本机');
}

async function syncToCloudNow() {
  if (!state.auth) return;
  try {
    await apiGet('/user/sync', { token: state.auth.token,
      mailboxes: JSON.stringify(state.mailboxes), emails: JSON.stringify(state.emails),
      activeId: state.activeId || '' });
  } catch (e) {}
}

async function pullFromCloud() {
  if (!state.auth) return;
  try {
    const d = await apiGet('/user/pull', { token: state.auth.token });
    const mbs = d.mailboxes || {};
    // 云端有数据才覆盖本地（避免新设备登录后被空数据清空）
    if (Object.keys(mbs).length) {
      state.mailboxes = mbs;
      state.emails = d.emails || [];
      state.activeId = d.activeId || '';
      persist();
    } else {
      await syncToCloudNow();
    }
  } catch (e) {}
}

function updateAuthUI() {
  const btn = $('#authBtn');
  const label = $('#authLabel');
  if (btn) btn.title = state.auth ? ('已登录：' + state.auth.username) : '登录（可选，登录后保留邮箱）';
  if (label) label.textContent = state.auth ? state.auth.username : '登录';
  const logout = $('#logoutBtn');
  if (logout) logout.style.display = state.auth ? '' : 'none';
}

function openAuth() { $('#authSheet').classList.add('open'); $('#authBackdrop').classList.add('open'); }
function closeAuth() { $('#authSheet').classList.remove('open'); $('#authBackdrop').classList.remove('open'); }

/* ---------- 公告（M3 弹窗） ---------- */
function openNotice() {
  $('#noticeSheet').classList.add('open');
  $('#noticeBackdrop').classList.add('open');
  renderNotices(state.announcements || []);
  loadNotices();
}
function closeNotice() { $('#noticeSheet').classList.remove('open'); $('#noticeBackdrop').classList.remove('open'); }
function fmtNoticeTime(t) {
  if (!t) return '';
  const d = new Date(t * 1000);
  if (isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function renderNotices(items) {
  const body = $('#noticeBody');
  if (!body) return;
  if (!items || !items.length) { body.innerHTML = '<p class="app-hint">暂无公告</p>'; return; }
  const kindText = { warn: '提醒', info: '通知', tip: '提示' };
  body.innerHTML = items.map(a => {
    const kind = a.kind || 'info';
    const chip = `<span class="notice-chip kind-${kind}">${kindText[kind] || '公告'}</span>`;
    const time = a.time ? `<span class="notice-time">${fmtNoticeTime(a.time)}</span>` : '';
    return `<div class="notice-card">
      <div class="notice-card-top">${chip}${time}</div>
      <div class="notice-title">${esc(a.title || '公告')}</div>
      <div class="notice-content">${esc(a.content || '')}</div>
    </div>`;
  }).join('');
}
async function loadNotices() {
  try {
    const d = await apiGet('/app/announcements');
    const list = d.announcements || [];
    state.announcements = list;
    renderNotices(list);
  } catch (e) { /* 保留缓存 */ }
}

/* ---------- 手机 App 下载 ---------- */
function appDownloadUrl() {
  // 网关要求 sharecode，从当前页面地址带上，保证下载不被 403
  const sc = new URLSearchParams(location.search).get('sharecode');
  return location.origin + '/app/monanemail.apk' + (sc ? ('?sharecode=' + encodeURIComponent(sc)) : '');
}
function openAppSheet() {
  const sheet = $('#appSheet');
  sheet.classList.add('open');
  $('#appSheetBackdrop').classList.add('open');
  const url = appDownloadUrl();
  // 下载链接（含二维码由后端静态生成的 app-qr.png）
  $('#appLinkInput').value = url;
  $('#appDownloadBtn').href = url;
  const qr = $('#appQr');
  if (qr && (!qr.getAttribute('src') || !qr.src)) qr.src = '/app/app-qr.png';
}
function closeAppSheet() {
  $('#appSheet').classList.remove('open');
  $('#appSheetBackdrop').classList.remove('open');
}
function copyAppLink() {
  const url = $('#appLinkInput').value;
  if (!url) return;
  const done = () => toast('下载链接已复制');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(done).catch(() => fallbackCopy(url, done));
  } else fallbackCopy(url, done);
}
function fallbackCopy(text, done) {
  const i = $('#appLinkInput');
  i.select(); i.setSelectionRange(0, 99999);
  try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请长按链接复制'); }
}

/* ---------- 秒接收：3 秒智能轮询 ---------- */
let pollTimer = null;
let lastPollAt = 0;
function startFastPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (document.hidden) return;          // 页面不可见时跳过，省资源
    if (!activeMailbox()) return;
    if (state.switching || state.initializing) return;
    loadMessages(true);
  }, 3000);
  // 切回页面 / 重新聚焦时立即拉取一次
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastPollAt > 1200) { lastPollAt = Date.now(); loadMessages(true); }
  });
  window.addEventListener('focus', () => {
    if (Date.now() - lastPollAt > 1200) { lastPollAt = Date.now(); loadMessages(true); }
  });
}

document.addEventListener('DOMContentLoaded', init);
