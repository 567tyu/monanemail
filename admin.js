/* ============================================================
   monanemail 独立管理后台
   复用主站 /api/admin/* 接口；token 与主站共用 tm-admin-v3
   ============================================================ */
const API_BASE = '/api';
const ADMIN_KEY = 'tm-admin-v3';
const $ = (s) => document.querySelector(s);

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
let snackTimer;
function toast(msg) {
  const bar = $('#snackbar');
  bar.textContent = msg; bar.classList.add('show');
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => bar.classList.remove('show'), 3000);
}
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
function groupLines(lines) {
  const groups = [], map = new Map();
  lines.forEach((l) => {
    const key = l.suffix || '@other';
    if (!map.has(key)) { const g = { suffix: key, items: [] }; map.set(key, g); groups.push(g); }
    map.get(key).items.push(l);
  });
  return groups;
}

let adminToken = localStorage.getItem(ADMIN_KEY) || '';

/* 主题：与主站共用 tm-theme */
function applyTheme(t) { document.documentElement.setAttribute('data-theme', t); var ic=$('#adThemeIcon'); if(ic && window.setIcon) window.setIcon(ic, t === 'dark' ? 'light_mode' : 'dark_mode'); else if(ic) ic.textContent = t === 'dark' ? 'light_mode' : 'dark_mode'; }
applyTheme(localStorage.getItem('tm-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));

/* ---------- 登录 / 退出 ---------- */
function showPanel() {
  $('#adLoginWrap').hidden = true;
  $('#adPanel').hidden = false;
  $('#adLogoutBtn').style.display = '';
  switchAdminTab('overview');
}
function showLogin() {
  $('#adPanel').hidden = true;
  $('#adLoginWrap').hidden = false;
  $('#adLogoutBtn').style.display = 'none';
}
async function adLogin() {
  const pw = $('#adPassword').value || '';
  if (!pw) { $('#adLoginTip').textContent = '请输入后台密码'; return; }
  $('#adLoginTip').textContent = '';
  try {
    const d = await apiGet('/admin/login', { password: pw });
    adminToken = d.token;
    localStorage.setItem(ADMIN_KEY, d.token);
    $('#adPassword').value = '';
    showPanel();
    toast('后台登录成功');
  } catch (e) { $('#adLoginTip').textContent = '密码错误，请重试'; }
}
function adLogout() {
  adminToken = '';
  localStorage.removeItem(ADMIN_KEY);
  showLogin();
  toast('已退出后台');
}

/* ---------- 标签 ---------- */
function switchAdminTab(tab) {
  document.querySelectorAll('.ad-tabs .admin-tab').forEach(t => t.classList.toggle('active', t.dataset.admintab === tab));
  document.querySelectorAll('.ad-content .admin-page').forEach(p => { p.hidden = p.dataset.page !== tab; });
  if (tab === 'overview') loadOverview();
  if (tab === 'lines') loadLines();
  if (tab === 'users') loadUsers();
  if (tab === 'announce') loadAnnounces();
  if (tab === 'appupdate') loadAppUpdate();
}

/* ---------- 概览 ---------- */
async function loadOverview() {
  try {
    const d = await apiGet('/admin/overview', { token: adminToken });
    $('#statUsers').textContent = d.userCount;
    $('#statLines').textContent = d.lineCount;
    $('#statMailboxes').textContent = d.users.reduce((a, u) => a + u.mailboxCount, 0);
  } catch (e) { if (e.status === 401) { adLogout(); return; } toast('加载概览失败'); }
}

/* ---------- 线路 ---------- */
async function loadLines() {
  const box = $('#adminLinesList');
  box.innerHTML = '<div class="admin-loading">加载中…</div>';
  try {
    const d = await apiGet('/admin/lines', { token: adminToken });
    const dynamicIds = new Set(d.dynamicIds || []);
    const groups = groupLines(d.lines);
    box.innerHTML = groups.map(g => `
      <div class="admin-line-group">
        <div class="admin-line-group-title">${esc(g.suffix)} <span>${g.items.length} 条</span></div>
        ${g.items.map(l => `
          <div class="admin-line-row">
            <div class="admin-line-main">
              <span class="admin-line-name">${esc(l.name)}</span>
              <span class="admin-line-api">${esc(l.via)} · ${esc(l.provider)} · ${esc(l.source)}</span>
            </div>
            <div class="admin-line-actions">
              <span class="admin-line-id">${esc(l.id)}</span>
              ${dynamicIds.has(l.id) ? `<button class="admin-btn-mini danger" data-delline="${esc(l.id)}">删除</button>` : ''}
            </div>
          </div>`).join('')}
      </div>`).join('');
    box.querySelectorAll('[data-delline]').forEach(btn => btn.addEventListener('click', () => deleteLine(btn.dataset.delline)));
  } catch (e) { if (e.status === 401) { adLogout(); return; } box.innerHTML = '<div class="admin-loading">加载失败</div>'; }
}
async function addLine() {
  const id = ($('#newLineId').value || '').trim();
  const name = ($('#newLineName').value || '').trim();
  const suffix = ($('#newLineSuffix').value || '').trim();
  const via = $('#newLineVia').value;
  const provider = ($('#newLineProvider').value || '').trim() || via;
  const brand = ($('#newLineBrand').value || '').trim() || 'Custom';
  if (!id || !name || !suffix) { toast('请填写 id / 名称 / 后缀'); return; }
  if (!suffix.startsWith('@')) { toast('后缀需以 @ 开头，如 @example.com'); return; }
  try {
    await apiGet('/admin/lines/add', { token: adminToken, id, name, suffix, via, provider, brand });
    ['#newLineId', '#newLineName', '#newLineSuffix'].forEach(s => $(s).value = '');
    toast('线路已添加');
    loadLines(); loadOverview();
  } catch (e) { toast('添加失败：' + (e.message || '请重试')); }
}
async function deleteLine(id) {
  if (!confirm('确定删除这条线路？')) return;
  try {
    await apiGet('/admin/lines/delete', { token: adminToken, id });
    toast('线路已删除'); loadLines(); loadOverview();
  } catch (e) { toast('删除失败：' + (e.message || '只能删除后台添加的线路')); }
}

/* ---------- 用户 ---------- */
async function loadUsers() {
  const box = $('#adminUsersList');
  box.innerHTML = '<div class="admin-loading">加载中…</div>';
  try {
    const d = await apiGet('/admin/overview', { token: adminToken });
    if (!d.users.length) { box.innerHTML = '<div class="admin-loading">还没有用户</div>'; return; }
    box.innerHTML = d.users.map(u => `
      <div class="admin-user-card">
        <div class="admin-user-row">
          <div class="admin-user-main">
            <span class="admin-user-name">${esc(u.username)}</span>
            <span class="admin-user-sub">${u.mailboxCount} 个邮箱 · ${u.emailCount} 封邮件</span>
          </div>
          <div class="admin-user-actions">
            <button class="admin-btn-mini" data-mbof="${esc(u.username)}">邮箱</button>
            <button class="admin-btn-mini danger" data-deluser="${esc(u.username)}">删除用户</button>
          </div>
        </div>
        <div class="admin-mailboxes" id="mb-${esc(u.username)}" hidden></div>
      </div>`).join('');
    box.querySelectorAll('[data-mbof]').forEach(btn => btn.addEventListener('click', () => toggleMailboxes(btn.dataset.mbof)));
    box.querySelectorAll('[data-deluser]').forEach(btn => btn.addEventListener('click', () => deleteUser(btn.dataset.deluser)));
  } catch (e) { if (e.status === 401) { adLogout(); return; } box.innerHTML = '<div class="admin-loading">加载失败</div>'; }
}
async function toggleMailboxes(username) {
  const box = $('#mb-' + username);
  if (!box.hidden) { box.hidden = true; return; }
  box.hidden = false; box.innerHTML = '加载中…';
  try {
    const d = await apiGet('/admin/user/mailboxes', { token: adminToken, username });
    const list = Object.entries(d.mailboxes || {});
    if (!list.length) { box.innerHTML = '<div class="admin-loading">该用户暂无邮箱</div>'; return; }
    box.innerHTML = list.map(([mbid, mb]) => `
      <div class="admin-mailbox-row">
        <span class="admin-mb-addr">${esc(mb.alias || mbid)}</span>
        <button class="admin-btn-mini danger" data-delmb="${esc(mbid)}" data-user="${esc(username)}">删除</button>
      </div>`).join('');
    box.querySelectorAll('[data-delmb]').forEach(btn => btn.addEventListener('click', () => deleteMailbox(btn.dataset.user, btn.dataset.delmb)));
  } catch (e) { box.innerHTML = '加载失败'; }
}
async function deleteMailbox(username, mbid) {
  if (!confirm('确定删除这个邮箱？')) return;
  try {
    await apiGet('/admin/mailbox/delete', { token: adminToken, username, mbid });
    toast('邮箱已删除'); toggleMailboxes(username); loadUsers();
  } catch (e) { toast('删除失败：' + (e.message || '')); }
}
async function deleteUser(username) {
  if (!confirm('确定删除用户「' + username + '」及其全部数据？此操作不可恢复。')) return;
  try {
    await apiGet('/admin/user/delete', { token: adminToken, username });
    toast('用户已删除'); loadUsers(); loadOverview();
  } catch (e) { toast('删除失败：' + (e.message || '')); }
}

/* ---------- 公告管理 ---------- */
function fmtTime(ts) {
  try { const d = new Date(ts * 1000); return d.toLocaleString('zh-CN', { hour12: false }); }
  catch (e) { return ''; }
}
async function loadAnnounces() {
  try {
    const d = await apiGet('/admin/announce/list', { token: adminToken });
    const box = $('#adminAnnounceList');
    if (!d.announcements.length) { box.innerHTML = '<p class="admin-hint-text">暂无公告，发布后 App 启动会看到。</p>'; return; }
    box.innerHTML = d.announcements.map(a => {
      const kindText = a.kind === 'update' ? '版本更新' : a.kind === 'warn' ? '重要提醒' : '普通通知';
      return `<div class="admin-announce-card">
        <div class="admin-announce-head">
          <span class="admin-announce-title">${esc(a.title)}${a.pinned ? ' 📌' : ''}</span>
          <span class="admin-announce-kind kind-${esc(a.kind)}">${kindText}</span>
        </div>
        <div class="admin-announce-body">${esc(a.content)}</div>
        <div class="admin-announce-foot">
          <span class="admin-announce-time">${fmtTime(a.time)}</span>
          <button class="admin-btn-mini danger" data-delan="${esc(a.id)}">删除</button>
        </div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-delan]').forEach(b => b.addEventListener('click', () => deleteAnnounce(b.dataset.delan)));
  } catch (e) { toast('加载公告失败'); }
}
async function addAnnounce() {
  const title = $('#anTitle').value.trim(), content = $('#anContent').value.trim();
  const kind = $('#anKind').value, pinned = $('#anPinned').checked ? 1 : 0;
  if (!content) { toast('请输入公告内容'); return; }
  try {
    await apiGet('/admin/announce/add', { token: adminToken, title, content, kind, pinned });
    $('#anTitle').value = ''; $('#anContent').value = ''; $('#anPinned').checked = false;
    toast('公告已发布'); loadAnnounces();
  } catch (e) { toast('发布失败：' + (e.message || '')); }
}
async function deleteAnnounce(aid) {
  if (!confirm('确定删除这条公告？')) return;
  try { await apiGet('/admin/announce/delete', { token: adminToken, aid }); toast('已删除'); loadAnnounces(); }
  catch (e) { toast('删除失败'); }
}

/* ---------- App 更新 / 远程配置 ---------- */
async function loadAppUpdate() {
  try {
    const d = await apiGet('/admin/config/get', { token: adminToken });
    const c = d.config || {}, u = c.update || {}, f = c.functions || {}, t = c.theme || {};
    $('#upVersionName').value = u.versionName || '';
    $('#upVersionCode').value = u.versionCode || '';
    $('#upApkUrl').value = u.apkUrl || '';
    $('#upNote').value = u.note || '';
    $('#upForce').checked = !!u.force;
    $('#cfgPrimary').value = t.primary || '';
    $('#cfgPrimaryContainer').value = t.primaryContainer || '';
    $('#cfgSlogan').value = c.slogan || '';
    $('#cfgRefresh').value = f.autoRefreshSec || '';
  } catch (e) { toast('加载配置失败'); }
}
async function saveVersion() {
  try {
    const cur = (await apiGet('/admin/config/get', { token: adminToken })).config || {};
    cur.update = {
      versionName: $('#upVersionName').value.trim() || '1.0',
      versionCode: parseInt($('#upVersionCode').value, 10) || 1,
      apkUrl: $('#upApkUrl').value.trim(),
      note: $('#upNote').value.trim(),
      force: $('#upForce').checked
    };
    await apiGet('/admin/config/save', { token: adminToken, data: JSON.stringify(cur) });
    toast('版本信息已保存，App 启动后会检测');
  } catch (e) { toast('保存失败：' + (e.message || '')); }
}
async function saveRemoteConfig() {
  try {
    const cur = (await apiGet('/admin/config/get', { token: adminToken })).config || {};
    cur.slogan = $('#cfgSlogan').value.trim();
    cur.functions = cur.functions || {};
    cur.functions.autoRefreshSec = parseInt($('#cfgRefresh').value, 10) || 3;
    cur.theme = cur.theme || {};
    if ($('#cfgPrimary').value.trim()) cur.theme.primary = $('#cfgPrimary').value.trim();
    if ($('#cfgPrimaryContainer').value.trim()) cur.theme.primaryContainer = $('#cfgPrimaryContainer').value.trim();
    await apiGet('/admin/config/save', { token: adminToken, data: JSON.stringify(cur) });
    toast('远程配置已保存，App 下次启动生效');
  } catch (e) { toast('保存失败：' + (e.message || '')); }
}

/* ---------- 事件绑定 ---------- */
$('#adLoginBtn').addEventListener('click', adLogin);
$('#adPassword').addEventListener('keydown', (e) => { if (e.key === 'Enter') adLogin(); });
$('#adLogoutBtn').addEventListener('click', adLogout);
$('#addLineBtn').addEventListener('click', addLine);
document.querySelectorAll('.ad-tabs .admin-tab').forEach(t => t.addEventListener('click', () => switchAdminTab(t.dataset.admintab)));
$('#adThemeBtn').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  applyTheme(next); localStorage.setItem('tm-theme', next);
});
$('#addAnnounceBtn').addEventListener('click', addAnnounce);
$('#saveVersionBtn').addEventListener('click', saveVersion);
$('#saveConfigBtn').addEventListener('click', saveRemoteConfig);

/* ---------- 启动 ---------- */
(async function init() {
  if (adminToken) {
    try {
      await apiGet('/admin/overview', { token: adminToken });
      showPanel();
    } catch (e) { localStorage.removeItem(ADMIN_KEY); adminToken = ''; showLogin(); }
  } else {
    showLogin();
  }
})();
