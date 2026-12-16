'use strict';
// 微信授权回调后，URL 上会带 wx_token，先存下来再清理地址栏
(function captureWxToken(){
  try {
    const m = location.search.match(/[?&]wx_token=([^&]+)/);
    if (m) {
      localStorage.setItem('wo_token', decodeURIComponent(m[1]));
      const isNew = /[?&]wx_new=1/.test(location.search);
      const clean = location.pathname;
      history.replaceState({}, '', clean);
      if (isNew) setTimeout(() => toast('已通过微信登录，请补充姓名和单位信息'), 600);
    }
  } catch (e) {}
})();
const $app = document.getElementById('app');
const state = {
  token: localStorage.getItem('wo_token') || '',
  user: null,
  config: null,
  view: 'home',
  tickets: [],
  stats: null,
  filter: 'all',
  keyword: '',
  currentTicket: null,
  companies: [],
  staffCompanyId: null,
  addresses: [],
  categories: [],
  selectedAddressId: '',
  uploadImgs: []
};

/* ---------------- 工具 ---------------- */
async function api(path, opts = {}) {
  opts.headers = opts.headers || {};
  opts.headers['Content-Type'] = 'application/json';
  if (state.token) opts.headers['x-token'] = state.token;
  if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
  const r = await fetch('/api' + path, opts);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && state.token && state.token === opts.headers['x-token']) {
    state.token = ''; state.user = null; localStorage.removeItem('wo_token');
    document.querySelectorAll('.modal-mask').forEach(m => m.remove());
    renderLogin();
  }
  if (!r.ok) throw new Error(data.error || '请求失败');
  return data;
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 1800);
}
function fmt(iso) {
  const d = new Date(iso); const p = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function badge(status) { return `<span class="badge ${status}">${(state.config.statusLabel[status]) || status}</span>`; }
function statusClass(s) { return 'badge ' + s; }

/* ---------------- 登录 ---------------- */
function renderLogin() {
  const wxBtn = (state.config && state.config.wechatEnabled)
    ? `<button class="btn block" id="wx-login" style="background:#1aad19;margin-bottom:14px">微信一键登录</button>
       <div style="text-align:center;color:var(--sub);font-size:12px;margin:-6px 0 14px">— 或使用账号密码 —</div>` : '';
  $app.innerHTML = `
  <div class="login-wrap">
    <div class="login-head">
      <h1>运维工单系统</h1>
      <p>区教研中心 · 设备报修与运维调度平台</p>
    </div>
    <div class="login-card">
      ${wxBtn}
      <div class="field"><label>账号</label><input id="lg-user" placeholder="请输入账号" autocomplete="username"></div>
      <div class="field"><label>密码</label><input id="lg-pass" type="password" placeholder="请输入密码" autocomplete="current-password"></div>
      <button class="btn block" id="lg-btn">登录</button>
    </div>
    <div class="demo-accounts">
      <h3>演示账号（点击快速登录，密码均为 123456）</h3>
      <div class="demo-row">
        <button class="demo-chip" data-u="teacher"><b>老师报修</b> · teacher</button>
        <button class="demo-chip" data-u="center"><b>教研中心</b> · center</button>
        <button class="demo-chip" data-u="company"><b>运维公司</b> · company</button>
      </div>
    </div>
  </div>`;
  const wxEl = document.getElementById('wx-login');
  if (wxEl) wxEl.onclick = () => { location.href = '/api/wechat/entry'; };
  document.getElementById('lg-btn').onclick = doLogin;
  document.getElementById('lg-pass').onkeydown = e => { if (e.key === 'Enter') doLogin(); };
  document.querySelectorAll('.demo-chip').forEach(c => c.onclick = () => {
    document.getElementById('lg-user').value = c.dataset.u;
    document.getElementById('lg-pass').value = '123456';
    doLogin();
  });
  async function doLogin() {
    try {
      const res = await api('/login', { method: 'POST', body: {
        username: document.getElementById('lg-user').value,
        password: document.getElementById('lg-pass').value
      }});
      state.token = res.token; state.user = res.user;
      localStorage.setItem('wo_token', res.token);
      await boot();
    } catch (e) { toast(e.message); }
  }
}

/* ---------------- 启动 ---------------- */
async function boot() {
  try {
    state.config = await api('/config'); // 每次启动刷新：故障类型可能被教研中心改过
    if (!state.token) { renderLogin(); return; }
    const me = await api('/me');
    state.user = me.user;
    state.keyword = '';
    state.filter = 'all';
    renderShell();
    await navigate('home');
  } catch (e) {
    state.token = ''; state.user = null; localStorage.removeItem('wo_token');
    renderLogin();
  }
}

/* ---------------- 主框架 ---------------- */
function renderShell() {
  const u = state.user;
  $app.innerHTML = `
    <div class="app-shell">
      <div class="topbar"><div class="topbar-inner">
        ${u.role === 'center' ? '<button id="settings-back" class="bar-icon" aria-label="返回" hidden>‹</button>' : ''}
        <h1 id="page-title">运维工单系统</h1>
        ${u.role === 'center' ? `<button id="settings-open" class="bar-icon" aria-label="设置" title="设置">
          <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
            <polygon points="19.4,8.9 19.9,10.2 22.2,10.4 22.2,13.6 19.9,13.8 19.4,15.1 18.9,16.3 20.3,18.1 18.1,20.3 16.3,18.9 15.1,19.4 13.8,19.9 13.6,22.2 10.4,22.2 10.2,19.9 8.9,19.4 7.7,18.9 5.9,20.3 3.7,18.1 5.1,16.3 4.6,15.1 4.1,13.8 1.8,13.6 1.8,10.4 4.1,10.2 4.6,8.9 5.1,7.7 3.7,5.9 5.9,3.7 7.7,5.1 8.9,4.6 10.2,4.1 10.4,1.8 13.6,1.8 13.8,4.1 15.1,4.6 16.3,5.1 18.1,3.7 20.3,5.9 18.9,7.7"/>
            <circle cx="12" cy="12" r="3.5"/>
          </svg></button>` : `<span class="role-tag">${esc(ROLE_LABEL(u.role))} · ${esc(u.name)}</span>`}
      </div></div>
      <div id="page"></div>
      ${tabbarHtml(u.role)}
    </div>`;
  if (u.role === 'center') {
    setupPullRefresh($app.querySelector('.app-shell'));
    let previous = 'home';
    document.getElementById('settings-open').onclick = () => {
      previous = state.view;
      navigate('settings');
    };
    document.getElementById('settings-back').onclick = () =>
      navigate(state.view === 'settings' ? previous : state.view === 'staff' ? 'companies' : 'settings');
  }
  document.querySelectorAll('.tabbar .tb').forEach(b => b.onclick = () => navigate(b.dataset.v));
}
function setupPullRefresh(shell) {
  const page = shell.querySelector('#page');
  const tip = document.createElement('div');
  tip.className = 'pull-tip';
  tip.setAttribute('role', 'status');
  page.before(tip);
  let start = null, busy = false, distance = 0;
  const threshold = 76;
  function reset() {
    start = null;
    distance = 0;
    tip.style.height = '0px';
    tip.textContent = '';
  }
  function begin(point, target) {
    if (['settings', 'report'].includes(state.view) || busy || window.scrollY > 0 || document.querySelector('.modal-mask') ||
        target.closest('.tabbar,input,textarea,select')) return;
    start = { x: point.clientX, y: point.clientY, view: state.view };
  }
  function move(point, event) {
    if (!start) return;
    const dy = point.clientY - start.y;
    const dx = Math.abs(point.clientX - start.x);
    if (!distance && Math.max(dx, Math.abs(dy)) < 4) return;
    if (dy <= 0 || dx > dy || window.scrollY > 0 || start.view !== state.view) return reset();
    if (event.cancelable) event.preventDefault();
    distance = dy;
    tip.style.height = Math.min(68, dy * 0.6) + 'px';
    tip.textContent = dy >= threshold ? '↑ 松开刷新' : '↓ 下拉刷新';
  }
  async function finish() {
    if (!start) return;
    if (distance < threshold || start.view !== state.view) return reset();
    start = null;
    busy = true;
    tip.style.height = '42px';
    tip.textContent = '正在刷新…';
    const { view, filter, currentTicket } = state;
    const current = () => shell.isConnected && state.view === view && state.filter === filter &&
      state.currentTicket === currentTicket && !document.querySelector('.modal-mask');
    try {
      const paths = {
        home: '/recent-tickets', tickets: '/tickets' + ticketQuery(), companies: '/companies',
        staff: accountPath('staff'), accounts: '/admin/accounts', categories: '/admin/categories', addresses: '/addresses', me: '/me', detail: '/tickets/' + currentTicket?.id
      };
      const data = await api(paths[view]);
      if (!current()) return;
      switch (view) {
        case 'home':
          recentFeed = { ...data, scroll: 0 };
          await navigate('home', true);
          break;
        case 'tickets': state.tickets = data.tickets; page.innerHTML = ticketsHtml(); bindTickets(); break;
        case 'companies': state.companies = data.companies; renderCompanies(page); break;
        case 'addresses': state.addresses = data.addresses; page.innerHTML = addressesHtml(); bindAddresses(); break;
        case 'staff':
        case 'accounts': renderAccounts(page, data); break;
        case 'categories': state.categories = data.categories; page.innerHTML = categoriesHtml(); bindCategories(); break;
        case 'detail': state.currentTicket = data.ticket; await navigate(view); break;
        case 'me': state.user = data.user; await navigate(view); break;
      }
      toast('已刷新');
    } catch (e) {
      if (current()) toast('刷新失败：' + e.message);
    } finally {
      busy = false;
      reset();
    }
  }
  shell.addEventListener('touchstart', e => {
    if (e.touches.length === 1) begin(e.touches[0], e.target);
    else if (start) reset();
  }, { passive: true });
  shell.addEventListener('touchmove', e => {
    if (e.touches.length === 1) move(e.touches[0], e);
  }, { passive: false });
  shell.addEventListener('touchend', finish);
  shell.addEventListener('touchcancel', () => { if (start) reset(); });

  // 桌面预览也可用鼠标向下拖动。
  shell.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    begin(e, e.target);
    if (!start) return;
    const drag = event => move(event, event);
    const end = () => {
      window.removeEventListener('mousemove', drag);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('mouseup', end);
      if (distance > 8) {
        const blockClick = event => { event.preventDefault(); event.stopPropagation(); };
        shell.addEventListener('click', blockClick, true);
        setTimeout(() => shell.removeEventListener('click', blockClick, true), 0);
      }
      finish();
    };
    const cancel = () => { reset(); end(); };
    window.addEventListener('mousemove', drag);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', cancel);
  });
}

function ROLE_LABEL(role) { return state.config.roleLabel[role] || ''; }
function tabbarHtml(role) {
  const items = {
    teacher: [{ v: 'home', ic: '⌂', t: '首页' }, { v: 'report', ic: '＋', t: '新建工单' }, { v: 'me', ic: '◉', t: '我的' }],
    center: [{ v: 'home', ic: '▦', t: '工作台' }, { v: 'report', ic: '＋', t: '新建工单' }, { v: 'me', ic: '◉', t: '我的' }],
    company: [{ v: 'home', ic: '▦', t: '任务台' }, { v: 'tickets', ic: '▤', t: '我的任务' }, { v: 'me', ic: '◉', t: '我的' }],
  }[role];
  return `<nav class="tabbar">${items.map(i => `
    <button class="tb ${state.view === i.v ? 'active' : ''}" data-v="${i.v}">
      <span class="tb-ic">${i.ic}</span>${i.t}</button>`).join('')}</nav>`;
}

let recentFeed = null;
let recentObserver = null;
async function navigate(view, restoreRecent = false) {
  recentObserver?.disconnect();
  recentObserver = null;
  if (!restoreRecent && view !== 'detail') recentFeed = null;
  if (view === 'report' && state.view === view && document.getElementById('r-submit')) return;
  state.view = view;
  document.querySelectorAll('.tabbar .tb').forEach(b => b.classList.toggle('active', b.dataset.v === view));
  const titles = { home: state.user.role === 'teacher' ? '报修首页' : state.user.role === 'center' ? '调度工作台' : '运维任务台',
    tickets: state.user.role === 'teacher' ? '我的报修' : state.user.role === 'center' ? '工单管理' : '我的任务',
    settings: '设置', staff: '运维员工', accounts: '账号与角色', companies: '运维公司管理', addresses: '报修地址', categories: '故障类型管理',
    me: '个人中心', report: '新建工单', detail: '工单详情' };
  document.getElementById('page-title').textContent = titles[view] || '运维工单系统';
  if (state.user.role === 'center') {
    const inSettings = ['settings','companies','categories','accounts','staff'].includes(view);
    document.getElementById('settings-open').hidden = inSettings;
    document.getElementById('settings-back').hidden = !inSettings;
  }
  const p = document.getElementById('page');
  if (view === 'settings' && state.user.role === 'center') {
    p.innerHTML = `<div class="page"><div class="settings-list">
      <button data-setting="accounts"><span class="setting-symbol" aria-hidden="true">◎</span>账号与角色</button>
      <button data-setting="companies"><span class="setting-symbol" aria-hidden="true">▥</span>运维公司</button>
      <button data-setting="categories"><span class="setting-symbol" aria-hidden="true">☷</span>故障类型</button>
    </div></div>`;
    p.querySelectorAll('[data-setting]').forEach(btn => btn.onclick = () => navigate(btn.dataset.setting));
  }
  else if (view === 'home' && ['teacher','center'].includes(state.user.role)) {
    const feed = recentFeed || { tickets: [], scroll: 0 };
    recentFeed = feed;
    if (!feed.stats) {
      p.innerHTML = '<div class="empty">正在加载最近报修…</div>';
      try {
        const data = await api('/recent-tickets');
        if (recentFeed !== feed || !p.isConnected) return;
        Object.assign(feed, data);
      } catch (e) {
        if (recentFeed !== feed) return;
        p.innerHTML = '<div class="empty">加载失败，<button class="link-btn">点击重试</button></div>';
        p.querySelector('button').onclick = () => navigate('home');
        return;
      }
    }
    // 从详情返回时同步派单、驳回或验收后的状态，保持列表位置。
    const ticket = state.currentTicket;
    const row = restoreRecent && ticket && feed.tickets.find(t => t.id === ticket.id);
    if (row && feed.fromDetail) {
      const counts = feed.stats.byStatus;
      if (row.status !== ticket.status) {
        counts[row.status]--;
        counts[ticket.status] = (counts[ticket.status] || 0) + 1;
        feed.stats.open = feed.stats.total - (counts.closed || 0) - (counts.rejected || 0);
      }
      row.status = ticket.status;
      row.companyName = ticket.companyName;
      feed.fromDetail = false;
    }
    state.stats = feed.stats;
    p.innerHTML = homeHtml();
    bindHome();
    window.scrollTo(0, feed.scroll);
    bindRecent(feed);
    return;
  }
  else if (view === 'home') { await loadStats(); if (state.view !== view) return; p.innerHTML = homeHtml(); bindHome(); }
  else if (view === 'tickets') { await loadTickets(); if (state.view !== view) return; p.innerHTML = ticketsHtml(); bindTickets(); }
  else if (['accounts','staff'].includes(view) && state.user.role === 'center') {
    p.textContent = '正在加载账号…';
    try {
      const path = accountPath(view);
      const data = await api(path);
      if (state.view === view && path === accountPath(view) && p.isConnected) renderAccounts(p, data);
    } catch (e) { if (state.view === view) p.textContent = e.message; }
  }
  else if (view === 'companies' && state.user.role === 'center') {
    p.textContent = '正在加载运维公司…';
    try {
      const data = await api('/companies');
      if (state.view !== 'companies') return;
      state.companies = data.companies;
      renderCompanies(p);
    } catch (e) {
      if (state.view === 'companies') p.textContent = e.message;
    }
  }
  else if (view === 'addresses') { await loadAddresses(); p.innerHTML = addressesHtml(); bindAddresses(); }
  else if (view === 'categories' && state.user.role === 'center') { await loadCategories(); if (state.view !== view) return; p.innerHTML = categoriesHtml(); bindCategories(); }
  else if (view === 'me') {
    p.innerHTML = meHtml();
    document.getElementById('logout').onclick = async () => {
      try { await api('/logout', { method: 'POST', body: {} }); } catch (e) {}
      state.token = ''; state.user = null; localStorage.removeItem('wo_token');
      renderLogin();
    };
    document.getElementById('edit-profile').onclick = openProfileEditor;
    const addrBtn = document.getElementById('me-address');
    if (addrBtn) addrBtn.onclick = () => navigate('addresses');
    setupSubscribeButton();
  }
  else if (view === 'report') {
    p.textContent = '正在加载…';
    try {
      const [config, addresses] = await Promise.all([api('/config'), api('/addresses')]);
      if (state.view !== view) return;
      state.config = config;
      state.addresses = addresses.addresses;
      p.innerHTML = reportHtml(); bindReport();
    } catch (e) { if (state.view === view) p.textContent = e.message; }
  }
  else if (view === 'detail') { p.innerHTML = detailHtml(); bindDetail(); }
  window.scrollTo(0, 0);
}
function refresh() { navigate(state.view); }

/* ---------------- 数据加载 ---------------- */
async function loadStats() { state.stats = await api('/stats'); }
async function loadAddresses() { state.addresses = (await api('/addresses')).addresses; }
async function loadCategories() { state.categories = (await api('/admin/categories')).categories; }
function ticketQuery() {
  if (state.filter.startsWith('category:')) return '?category=' + encodeURIComponent(state.filter.slice(9));
  return state.filter === 'all' ? '' : '?status=' + encodeURIComponent(state.filter);
}
async function loadTickets() {
  state.tickets = (await api('/tickets' + ticketQuery())).tickets;
}

/* ---------------- 首页 ---------------- */
function homeHtml() {
  const s = state.stats; const u = state.user;
  const card = (num, lbl, cls, filter) => {
    const content = `<div class="num">${num}</div><div class="lbl">${lbl}</div>`;
    return ['teacher', 'center'].includes(u.role)
      ? `<button class="stat-card ${cls}" data-filter="${filter}">${content}</button>`
      : `<div class="stat-card ${cls}">${content}</div>`;
  };
  const stats = `<div class="stat-grid">
    ${card(s.total, '工单总数', 'a', 'all')}
    ${card(s.open, '进行中', 'b', 'open')}
    ${card(s.byStatus.submitted || 0, '待受理', 'c', 'submitted')}
    ${card(s.byStatus.closed || 0, '已关闭', 'd', 'closed')}</div>`;
  let body = '';
  if (['teacher','center'].includes(u.role)) {
    body = `<h2 class="section-title" style="margin-top:20px">最近报修</h2>
      <div id="recent-list">${recentFeed.tickets.map(ticketCard).join('')}</div>
      <div id="recent-end" aria-live="polite"></div>`;
  } else {
    body = `<div class="section-title" style="margin-top:20px">我的任务概览</div>
      <div class="detail">
        <div class="kv"><span class="k">待接单</span><span class="v">${s.byStatus.assigned || 0} 单</span></div>
        <div class="kv"><span class="k">处理中</span><span class="v">${s.byStatus.processing || 0} 单</span></div>
        <div class="kv"><span class="k">待验收</span><span class="v">${s.byStatus.pending_review || 0} 单</span></div>
        <div class="kv"><span class="k">已完成</span><span class="v">${s.byStatus.closed || 0} 单</span></div>
      </div>
      <div class="quick-actions">
        <button class="qa" id="qa-tasks"><div class="ic">▤</div><span>查看任务</span></button>
        <button class="qa" id="qa-home2"><div class="ic">↻</div><span>刷新数据</span></button>
      </div>`;
  }
  return `<div class="page">${stats}${body}</div>`;
}
function bindHome() {
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  document.querySelectorAll('[data-filter]').forEach(button => {
    button.onclick = () => {
      state.keyword = '';
      state.filter = button.dataset.filter;
      navigate('tickets');
    };
  });
  on('qa-tasks', () => navigate('tickets'));
  on('qa-home2', () => refresh());
}

/* ---------------- 工单列表 ---------------- */
function filterDefs() {
  const base = [{ k: 'all', t: '全部' }];
  if (state.user.role === 'teacher') return base.concat([
    { k: 'open', t: '进行中' },
    { k: 'submitted', t: '待受理' }, { k: 'assigned', t: '已派单' }, { k: 'processing', t: '处理中' },
    { k: 'pending_review', t: '待验收' }, { k: 'closed', t: '已关闭' }, { k: 'rejected', t: '已驳回' }]);
  if (state.user.role === 'center' && state.filter.startsWith('category:'))
    base.push({ k: state.filter, t: state.filter.slice(9) });
  if (state.user.role === 'center') return base.concat([
    { k: 'open', t: '进行中' },
    { k: 'submitted', t: '待受理' }, { k: 'assigned', t: '待接单' }, { k: 'processing', t: '处理中' },
    { k: 'pending_review', t: '待验收' }, { k: 'closed', t: '已关闭' }, { k: 'rejected', t: '已驳回' }]);
  return base.concat([
    { k: 'assigned', t: '待接单' }, { k: 'processing', t: '处理中' }, { k: 'pending_review', t: '待验收' }, { k: 'closed', t: '已完成' }]);
}
function ticketCard(t) {
  return `
    <div class="ticket" data-id="${esc(t.id)}">
      <div class="ticket-top"><div class="ticket-title">${esc(t.title)}</div>${badge(t.status)}</div>
      <div class="ticket-meta">
        <span>📍 ${esc([t.schoolName || t.address?.schoolName, t.location].filter(Boolean).join(' · '))}</span><span>${esc(t.category)}</span>
        <span class="code">${esc(t.code)}</span>
        <span class="urgency ${t.urgency === 'high' ? 'high' : 'normal'}">${t.urgency === 'high' ? '加急' : '普通'}</span>
      </div>
      <div class="ticket-bottom">
        <span>${state.user.role === 'company' ? '报修：' + esc(t.reporterOrg || t.reporterName) : (t.companyName ? '运维：' + esc(t.companyName) : esc(t.reporterName))}</span>
        <span>${fmt(t.createdAt)}</span>
      </div>
    </div>`;
}

function bindRecent(feed) {
  let loading = false;
  const list = document.getElementById('recent-list');
  const end = document.getElementById('recent-end');
  const current = () => recentFeed === feed && state.view === 'home' && list.isConnected;
  list.onclick = async event => {
    const card = event.target.closest('.ticket');
    if (!card) return;
    try {
      const { ticket } = await api('/tickets/' + encodeURIComponent(card.dataset.id));
      if (!current()) return;
      feed.scroll = window.scrollY;
      feed.fromDetail = true;
      state.currentTicket = ticket;
      navigate('detail');
    } catch (e) { if (current()) toast(e.message); }
  };
  function watch() {
    if (!feed.next) {
      end.textContent = feed.tickets.length ? '已显示全部报修' : '暂无报修记录';
      return;
    }
    end.innerHTML = '<button class="link-btn">加载更多</button>';
    end.querySelector('button').onclick = loadMore;
    recentObserver?.observe(end);
  }
  async function loadMore() {
    if (!current() || !feed.next || loading) return;
    loading = true;
    recentObserver?.unobserve(end);
    end.textContent = '正在加载…';
    try {
      const data = await api('/recent-tickets?' + new URLSearchParams(feed.next));
      if (!current()) return;
      list.insertAdjacentHTML('beforeend', data.tickets.map(ticketCard).join(''));
      feed.tickets.push(...data.tickets);
      feed.next = data.next;
      watch();
    } catch (e) {
      if (!current()) return;
      end.innerHTML = '<button class="link-btn">加载失败，点击重试</button>';
      end.querySelector('button').onclick = loadMore;
    } finally { loading = false; }
  }
  if ('IntersectionObserver' in window) {
    recentObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadMore();
    }, { rootMargin: '0px 0px 160px 0px' });
  }
  watch();
}

function ticketsHtml() {
  const tabs = filterDefs().map(f => `<button class="tab ${state.filter === f.k ? 'active' : ''}" data-f="${esc(f.k)}">${esc(f.t)}</button>`).join('');
  const list = state.tickets;
  const cards = list.length ? list.map(ticketCard).join('') : `<div class="empty"><span class="em-ic">▤</span>暂无工单</div>`;
  return `<div class="page">
    <form class="ticket-search" role="search">
      <input type="search" aria-label="搜索工单" placeholder="搜索工单号、标题、学校、联系人等" value="${esc(state.keyword)}" enterkeyhint="search">
      <button type="reset">清空</button>
    </form>
    <div class="tabs">${tabs}</div>
    <div class="search-count" role="status"></div>
    ${cards}</div>`;
}
function matchesTicket(t, keyword) {
  const a = t.address || {};
  return [t.code, t.title, t.location, t.category, t.detail, t.reporterName, t.reporterPhone,
    t.reporterOrg, t.companyName, t.assignee, a.schoolName, a.schoolAddress, a.contact, a.phone]
    .some(value => String(value || '').toLowerCase().includes(keyword));
}
function bindTickets() {
  const form = document.querySelector('.ticket-search');
  const input = form.querySelector('input');
  const count = document.querySelector('.search-count');
  const cards = document.querySelectorAll('.ticket');
  const tickets = state.tickets;
  function search() {
    state.keyword = input.value;
    const keyword = state.keyword.trim().toLowerCase();
    let total = 0;
    cards.forEach((card,i) => {
      card.hidden = !!keyword && !matchesTicket(tickets[i], keyword);
      if (!card.hidden) total++;
    });
    form.querySelector('button').hidden = !input.value;
    count.textContent = keyword && tickets.length ? (total ? '找到 ' + total + ' 条工单' : '当前分类下没有匹配的工单') : '';
  }
  input.oninput = search;
  form.onsubmit = e => { e.preventDefault(); search(); input.blur(); };
  form.onreset = e => { e.preventDefault(); input.value = ''; search(); input.focus(); };
  search();
  const active = document.querySelector('.tabs .active');
  if (active) active.parentElement.scrollLeft = active.offsetLeft - active.parentElement.offsetLeft - 8;
  document.querySelectorAll('.tab').forEach(t => t.onclick = () => { state.filter = t.dataset.f; navigate('tickets'); });
  document.querySelectorAll('.ticket').forEach(c => c.onclick = async () => {
    const { ticket } = await api('/tickets/' + c.dataset.id);
    if (state.view !== 'tickets') return;
    state.currentTicket = ticket;
    state.view = 'detail';
    document.getElementById('page-title').textContent = '工单详情';
    document.getElementById('page').innerHTML = detailHtml(); bindDetail(); window.scrollTo(0, 0);
  });
}

/* ---------------- 故障类型管理（教研中心） ---------------- */
function categoriesHtml() {
  const list = state.categories;
  const rows = list.map(c => `
    <div class="cat-row ${c.enabled ? '' : 'off'}">
      <div class="cat-name">${esc(c.name)}</div>
      <div class="cat-ops">
        <button class="addr-btn" data-act="edit" data-id="${c.id}">重命名</button>
        <button class="addr-btn" data-act="toggle" data-id="${c.id}" ${c.name === '其他' ? 'disabled' : ''}>${c.enabled ? '停用' : '启用'}</button>
      </div>
      ${c.enabled ? '' : `<div class="cat-off">已停用，报修时不再显示</div>`}
    </div>`).join('');
  return `<div class="page">
    <div class="section-title" style="margin-top:0">故障类型（${list.filter(c => c.enabled).length} 项启用 / 共 ${list.length} 项）</div>
    <div class="detail" style="padding:6px 14px">${rows}</div>
    <div class="detail" style="font-size:12.5px;color:var(--sub);line-height:1.7">
      停用后老师报修时不再显示该类型，历史工单仍保留原类型。重命名会同步更新历史工单的类别名称。「其他」是兜底类型，不能停用。
    </div>
    <button class="btn" id="cat-add" style="margin-top:12px">＋ 新增故障类型</button>
  </div>`;
}
function bindCategories() {
  const add = document.getElementById('cat-add');
  if (add) add.onclick = () => openCategoryEditor();
  document.querySelectorAll('.cat-ops .addr-btn').forEach(b => b.onclick = async () => {
    const c = state.categories.find(x => x.id === b.dataset.id);
    if (!c) return;
    if (b.dataset.act === 'edit') return openCategoryEditor(c);
    if (b.dataset.act === 'toggle') {
      const enabling = !c.enabled;
      try {
        await api('/admin/categories/' + c.id + '/toggle', { method: 'POST', body: { enabled: enabling } });
        toast(enabling ? '已启用' : '已停用'); await loadCategories(); refresh();
      } catch (e) { toast(e.message); }
    }
  });
}
function openCategoryEditor(cat) {
  const isEdit = !!cat;
  const m = modal(`<h3>${isEdit ? '重命名故障类型' : '新增故障类型'}</h3>
    <div class="field"><label>类型名称 *</label><input id="cat-name" value="${esc(cat ? cat.name : '')}" placeholder="如：网络与电脑" maxlength="30"></div>
    <button class="btn" id="cat-save">保存</button>`);
  m.querySelector('#cat-save').onclick = async () => {
    const name = m.querySelector('#cat-name').value.trim();
    if (!name) return toast('请填写类型名称');
    try {
      if (isEdit) await api('/admin/categories/' + cat.id + '/update', { method: 'POST', body: { name } });
      else await api('/admin/categories', { method: 'POST', body: { name } });
      m.remove(); toast('已保存'); await loadCategories(); refresh();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 报修地址（老师可维护多个） ---------------- */
function addrLines(a) {
  return `<div class="addr-name">${esc(a.contact)} <span class="addr-phone">${esc(a.phone)}</span>${a.isDefault ? '<span class="addr-tag">默认</span>' : ''}</div>
    <div class="addr-school">${esc(a.schoolName)}</div>
    <div class="addr-detail">${esc(a.schoolAddress)}</div>`;
}
function renderAddressPicker() {
  const box = document.getElementById('address-picker'); if (!box) return;
  if (!state.addresses.length) {
    box.innerHTML = `<div class="addr-empty">还没有报修地址，请先 <button class="link-btn" id="r-pick-add">新增报修地址</button></div>`;
    const b = document.getElementById('r-pick-add');
    if (b) b.onclick = () => openAddressEditor();
    return;
  }
  box.innerHTML = state.addresses.map(a => `
    <div class="addr-pick ${state.selectedAddressId === a.id ? 'sel' : ''}" data-id="${a.id}">
      <div class="addr-pick-radio">${state.selectedAddressId === a.id ? '✓' : ''}</div>
      <div class="addr-pick-body">${addrLines(a)}</div>
    </div>`).join('');
  box.querySelectorAll('.addr-pick').forEach(c => c.onclick = () => {
    state.selectedAddressId = c.dataset.id;
    renderAddressPicker();
  });
}
function addressesHtml() {
  const list = state.addresses;
  const cards = list.length ? list.map(a => `
    <div class="address-card" data-id="${a.id}">
      ${addrLines(a)}
      <div class="addr-actions">
        <button class="addr-btn" data-act="edit">编辑</button>
        ${a.isDefault ? '' : `<button class="addr-btn" data-act="default">设为默认</button>`}
        <button class="addr-btn danger" data-act="remove">删除</button>
      </div>
    </div>`).join('') : `<div class="empty"><span class="em-ic">◈</span>还没有报修地址，先添加一个吧</div>`;
  return `<div class="page">
    <div class="section-title" style="margin-top:0">我的报修地址（${list.length}/20）<span style="font-weight:400">报修时可选</span></div>
    ${cards}
    <button class="btn" id="addr-add" style="margin-top:12px">＋ 新增报修地址</button>
  </div>`;
}
function bindAddresses() {
  const add = document.getElementById('addr-add');
  if (add) add.onclick = () => openAddressEditor();
  document.querySelectorAll('.address-card').forEach(c => {
    c.querySelectorAll('.addr-btn').forEach(b => b.onclick = async () => {
      const id = c.dataset.id;
      const a = state.addresses.find(x => x.id === id);
      const act = b.dataset.act;
      if (act === 'edit') return openAddressEditor(a);
      if (act === 'default') {
        try { await api('/addresses/' + id + '/default', { method: 'POST', body: {} }); toast('已设为默认'); await loadAddresses(); refresh(); }
        catch (e) { toast(e.message); }
      }
      if (act === 'remove') {
        if (!window.confirm('确定删除这个报修地址吗？')) return;
        try { await api('/addresses/' + id + '/remove', { method: 'POST', body: {} }); toast('已删除'); await loadAddresses(); refresh(); }
        catch (e) { toast(e.message); }
      }
    });
  });
}
function renderCompanies(page) {
  page.innerHTML = `<div class="page">
    <div class="section-title">运维公司（${state.companies.length}）<button class="addr-btn" style="flex:none;color:var(--brand)" id="company-add">＋ 新建运维公司</button></div>
    ${state.companies.map((c,i) => `<div class="address-card" style="overflow-wrap:anywhere">
      <button class="company-staff" data-staff="${esc(c.id)}">
        <span><span class="addr-name">${esc(c.name)}</span>
        <span class="addr-detail">${esc(c.contact)} · ${esc(c.phone)}</span></span>
        <span>查看员工 ›</span>
      </button>
      <div class="addr-actions"><button class="addr-btn" data-edit="${i}">编辑公司信息</button><button class="addr-btn danger" data-remove="${i}">删除</button></div>
    </div>`).join('') || '<div class="addr-empty">暂无运维公司</div>'}
    <div class="addr-detail">修改后，派单和改派将使用新资料。已派工单保留原派单信息。</div>
  </div>`;
  page.querySelectorAll('[data-staff]').forEach(btn => {
    btn.onclick = () => {
      state.staffCompanyId = btn.dataset.staff;
      navigate('staff');
    };
  });
  page.querySelector('#company-add').onclick = () => editCompany({}, page);
  page.querySelectorAll('[data-remove]').forEach(btn => {
    btn.onclick = async () => {
      const company = state.companies[btn.dataset.remove];
      if (!confirm('确认删除「' + company.name + '」？删除后无法恢复。')) return;
      btn.disabled = true;
      try {
        await api('/companies/' + encodeURIComponent(company.id) + '/remove', { method: 'POST', body: {} });
        state.companies = state.companies.filter(c => c.id !== company.id);
        if (state.view === 'companies') renderCompanies(page);
        toast('运维公司已删除');
      } catch (e) { toast(e.message); }
      finally { btn.disabled = false; }
    };
  });
  page.querySelectorAll('[data-edit]').forEach(btn => {
    btn.onclick = () => editCompany(state.companies[btn.dataset.edit], page);
  });
}

function editCompany(company, page) {
  const creating = !company.id;
  const m = modal(`<h3>${creating ? '新建' : '编辑'}运维公司</h3>
    <form>
      <div class="field"><label for="co-name">公司名称</label><input id="co-name" name="name" required maxlength="100" value="${esc(company.name)}"></div>
      <div class="field"><label for="co-contact">联系人</label><input id="co-contact" name="contact" required maxlength="30" value="${esc(company.contact)}"></div>
      <div class="field"><label for="co-phone">联系电话</label><input id="co-phone" type="tel" name="phone" required maxlength="30" value="${esc(company.phone)}"></div>
      <div style="display:flex;gap:10px"><button type="button" class="btn ghost">取消</button><button type="submit" class="btn">${creating ? '确认新建' : '保存修改'}</button></div>
    </form>`);
  const form = m.querySelector('form');
  const save = form.querySelector('[type=submit]');
  form.querySelector('[type=button]').onclick = () => m.remove();
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    save.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(form));
      const path = creating ? '/companies' : '/companies/' + encodeURIComponent(company.id) + '/update';
      const result = await api(path, { method: 'POST', body });
      if (creating) state.companies.push(result.company);
      else Object.assign(company, result.company);
      m.remove();
      if (state.view === 'companies') renderCompanies(page);
      toast(creating ? '运维公司已新建' : '公司信息已保存');
    } catch (e) { toast(e.message); }
    finally { save.disabled = false; }
  };
}

function openAddressEditor(addr) {
  const isEdit = !!addr;
  const m = modal(`<h3>${isEdit ? '编辑报修地址' : '新增报修地址'}</h3>
    <div class="field"><label>联系人姓名 *</label><input id="ad-contact" value="${esc(addr ? addr.contact : '')}" placeholder="现场对接人姓名"></div>
    <div class="field"><label>联系电话 *</label><input id="ad-phone" type="tel" value="${esc(addr ? addr.phone : '')}" placeholder="如：13800000000"></div>
    <div class="field"><label>学校名称 *</label><input id="ad-school" value="${esc(addr ? addr.schoolName : '')}" placeholder="如：区实验小学"></div>
    <div class="field"><label>学校地址 *</label><input id="ad-address" value="${esc(addr ? addr.schoolAddress : '')}" placeholder="如：东城区××路 1 号"></div>
    <label class="check-line"><input type="checkbox" id="ad-default" ${addr && addr.isDefault ? 'checked' : ''}> 设为默认报修地址</label>
    <button class="btn" id="ad-save">保存地址</button>`);
  m.querySelector('#ad-save').onclick = async () => {
    const body = {
      contact: m.querySelector('#ad-contact').value.trim(),
      phone: m.querySelector('#ad-phone').value.trim(),
      schoolName: m.querySelector('#ad-school').value.trim(),
      schoolAddress: m.querySelector('#ad-address').value.trim(),
      isDefault: m.querySelector('#ad-default').checked
    };
    if (!body.contact) return toast('请填写联系人姓名');
    if (!body.phone) return toast('请填写联系电话');
    if (!body.schoolName) return toast('请填写学校名称');
    if (!body.schoolAddress) return toast('请填写学校地址');
    try {
      const res = isEdit
        ? await api('/addresses/' + addr.id + '/update', { method: 'POST', body })
        : await api('/addresses', { method: 'POST', body });
      const savedId = res.address && res.address.id;
      m.remove(); toast('地址已保存');
      await loadAddresses();
      if (state.view === 'addresses') refresh();
      else if (state.view === 'report') {
        if (savedId) state.selectedAddressId = savedId;
        renderAddressPicker();
      }
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 提交报修 ---------------- */
function reportHtml() {
  return `<div class="page">
    <div class="section-title" style="margin-top:0">选择报修地址 <button class="link-btn" id="r-add-address">＋ 新增地址</button></div>
    <div id="address-picker"></div>
    <div class="detail">
      <div class="field"><label>故障标题 *</label><input id="r-title" placeholder="如：三楼会议室投影无法开机"></div>
      <div class="field"><label>故障类别 *</label><select id="r-cat">${state.config.categories.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
      <div class="field"><label>具体报修位置 *</label><input id="r-loc" placeholder="如：教学楼A栋 302 教室"></div>
      <div class="field"><label>详细描述</label><textarea id="r-detail" placeholder="请描述故障现象、出现时间等"></textarea></div>
      <div class="field"><label>紧急程度</label><select id="r-urg"><option value="normal">普通</option><option value="high">加急</option></select></div>
      <div class="field"><label>现场照片（选填，最多6张）</label>
        <div class="upload-grid" id="upload-grid"></div>
        <input type="file" id="r-file" accept="image/*" multiple style="display:none">
      </div>
    </div>
    <button class="btn" id="r-submit">${state.user.role === 'center' ? '创建工单' : '提交报修'}</button>
  </div>`;
}
function renderUploadGrid() {
  const g = document.getElementById('upload-grid'); if (!g) return;
  g.innerHTML = state.uploadImgs.map((im, i) => `<div class="upload-item"><img src="${im}"><span class="del" data-i="${i}">×</span></div>`).join('')
    + (state.uploadImgs.length < 6 ? `<label class="upload-add">＋<span>添加</span></label>` : '');
  g.querySelectorAll('.del').forEach(d => d.onclick = () => { state.uploadImgs.splice(+d.dataset.i, 1); renderUploadGrid(); });
  const add = g.querySelector('.upload-add'); if (add) add.onclick = e => { e.preventDefault(); document.getElementById('r-file').click(); };
}
function bindReport() {
  state.uploadImgs = []; renderUploadGrid();
  if (!state.selectedAddressId || !state.addresses.some(a => a.id === state.selectedAddressId)) {
    const def = state.addresses.find(a => a.isDefault) || state.addresses[0];
    state.selectedAddressId = def ? def.id : '';
  }
  renderAddressPicker();
  document.getElementById('r-add-address').onclick = () => openAddressEditor();
  document.getElementById('r-file').onchange = e => {
    const files = Array.from(e.target.files).slice(0, 6 - state.uploadImgs.length);
    files.forEach(f => {
      const reader = new FileReader();
      reader.onload = ev => compressImage(ev.target.result, dataUrl => { state.uploadImgs.push(dataUrl); renderUploadGrid(); });
      reader.readAsDataURL(f);
    });
    e.target.value = '';
  };
  document.getElementById('r-submit').onclick = async ({ currentTarget: submit }) => {
    const title = document.getElementById('r-title').value.trim();
    const location = document.getElementById('r-loc').value.trim();
    if (!title) return toast('请填写故障标题');
    if (!location) return toast('请填写具体报修位置');
    if (!state.selectedAddressId) return toast('请先选择报修地址');
    submit.disabled = true;
    try {
      const { ticket } = await api('/tickets', { method: 'POST', body: {
        addressId: state.selectedAddressId,
        title, category: document.getElementById('r-cat').value, location,
        detail: document.getElementById('r-detail').value.trim(),
        urgency: document.getElementById('r-urg').value, images: state.uploadImgs
      }});
      if (!submit.isConnected) return;
      state.uploadImgs = [];
      state.keyword = '';
      state.filter = 'all';
      if (state.user.role === 'center') {
        state.currentTicket = ticket;
        toast('工单已创建');
        navigate('detail');
      } else {
        toast('报修提交成功');
        navigate('tickets');
      }
    } catch (e) { toast(e.message); }
    finally { submit.disabled = false; }
  };
}
function compressImage(src, cb) {
  const img = new Image();
  img.onload = () => {
    const max = 720; let w = img.width, h = img.height;
    if (w > max || h > max) { const r = Math.min(max / w, max / h); w = Math.round(w * r); h = Math.round(h * r); }
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    cb(c.toDataURL('image/jpeg', 0.7));
  };
  img.src = src;
}

/* ---------------- 工单详情 ---------------- */
function detailHtml() {
  const t = state.currentTicket; const u = state.user;
  const isOwner = u.role === 'teacher' && t.reporterId === u.id;
  const isAssignedCompany = u.role === 'company' && t.companyId === (u.companyId || u.id);
  let actions = '';
  if (u.role === 'center') {
    if (t.status === 'submitted' || t.status === 'assigned' || t.status === 'processing')
      actions += `<button class="btn" id="a-assign">派单 / 改派</button>`;
    if (t.status === 'submitted' || t.status === 'assigned')
      actions += `<button class="btn danger" id="a-reject">驳回工单</button>`;
    if (t.status === 'pending_review')
      actions += `<div class="action-bar"><button class="btn" id="a-close">验收并关闭</button><button class="btn ghost" id="a-return">打回重做</button></div>`;
  }
  if (isAssignedCompany) {
    if (t.status === 'assigned') actions += `<button class="btn" id="a-accept">接单</button>`;
    if (t.status === 'assigned' || t.status === 'processing')
      actions += `<button class="btn" id="a-feedback" style="margin-top:10px">提交完成反馈</button>`;
  }
  if (isOwner && t.status === 'closed')
    actions += `<button class="btn ghost" id="a-rate">${t.rating ? '修改评价' : '评价本次服务'}</button>`;

  const feedbackHtml = t.feedback ? `<div class="block-title">运维反馈</div>
    <div class="feedback-box">${esc(t.feedback.content)}<div class="t-time" style="margin-top:6px;color:var(--sub);font-size:12px">${fmt(t.feedback.at)}</div>
    ${t.feedback.images && t.feedback.images.length ? `<div class="imgs">${t.feedback.images.map(im => `<img src="${im}">`).join('')}</div>` : ''}</div>` : '';
  const ratingHtml = t.rating ? `<div class="block-title">我的评价</div>
    <div class="feedback-box"><span class="stars">${'★'.repeat(t.rating.score)}${'☆'.repeat(5 - t.rating.score)}</span>
    <div style="margin-top:6px">${esc(t.rating.comment || '')}</div></div>` : '';
  const addressHtml = t.address ? `<div class="block-title">报修地址</div>
    <div class="detail addr-view">
      <div class="kv"><span class="k">联系人</span><span class="v">${esc(t.address.contact)} · ${esc(t.address.phone)}</span></div>
      <div class="kv"><span class="k">学校名称</span><span class="v">${esc(t.address.schoolName)}</span></div>
      <div class="kv"><span class="k">学校地址</span><span class="v">${esc(t.address.schoolAddress)}</span></div>
    </div>` : '';

  return `<div class="page">
    <button class="link-btn" id="ticket-list" style="margin-bottom:12px">‹ ${recentFeed ? '最近报修' : '工单列表'}</button>
    <div class="detail">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <h2>${esc(t.title)}</h2>${badge(t.status)}</div>
      <div class="kv"><span class="k">工单编号</span><span class="v">${esc(t.code)}</span></div>
      <div class="kv"><span class="k">故障类别</span><span class="v">${esc(t.category)}</span></div>
      <div class="kv"><span class="k">报修位置</span><span class="v">${esc(t.location)}</span></div>
      <div class="kv"><span class="k">紧急程度</span><span class="v">${t.urgency === 'high' ? '加急' : '普通'}</span></div>
      <div class="kv"><span class="k">报修人</span><span class="v">${esc(t.reporterName)} · ${esc(t.reporterOrg || '')}<br><span style="color:var(--sub);font-size:12px">${esc(t.reporterPhone || '')}</span></span></div>
      <div class="kv"><span class="k">运维公司</span><span class="v">${t.companyName ? esc(t.companyName) + (t.assignee ? ' · ' + esc(t.assignee) : '') : '待派单'}</span></div>
      <div class="kv"><span class="k">提交时间</span><span class="v">${fmt(t.createdAt)}</span></div>
      ${t.detail ? `<div class="block-title">故障描述</div><div style="font-size:14px">${esc(t.detail)}</div>` : ''}
      ${t.images && t.images.length ? `<div class="block-title">现场照片</div><div class="imgs">${t.images.map(im => `<img src="${im}">`).join('')}</div>` : ''}
    </div>
    ${addressHtml}
    ${feedbackHtml}${ratingHtml}
    <div class="block-title">处理进度</div>
    <div class="detail"><ul class="timeline">${(t.logs || []).map(l => `
      <li><div>${esc(l.actorName)}（${esc(ROLE_LABEL(l.role))}）${esc(l.action)}</div>
      ${l.note ? `<div class="t-note">${esc(l.note)}</div>` : ''}
      <div class="t-time">${fmt(l.at)}</div></li>`).join('')}</ul></div>
    ${actions ? `<div class="action-bar">${actions}</div>` : ''}
  </div>`;
}
function modal(html) {
  const mask = document.createElement('div'); mask.className = 'modal-mask';
  mask.innerHTML = `<div class="modal">${html}</div>`;
  document.body.appendChild(mask);
  mask.onclick = e => { if (e.target === mask) mask.remove(); };
  return mask;
}
function bindDetail() {
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  const reload = async () => {
    state.currentTicket = (await api('/tickets/' + state.currentTicket.id)).ticket;
    document.getElementById('page').innerHTML = detailHtml(); bindDetail();
  };
  on('ticket-list', () => recentFeed ? navigate('home', true) : navigate('tickets'));
  on('a-assign', async () => {
    const cs = await api('/companies');
    const m = modal(`<h3>派单 / 改派</h3>
      <div>${cs.companies.map(c => `<div class="company-opt ${state.currentTicket.companyId === c.id ? 'sel' : ''}" data-c="${c.id}">
        <div><div class="nm">${esc(c.name)}</div><div class="ct">${esc(c.contact)} · ${esc(c.phone)}</div></div>
        <span class="pick">${state.currentTicket.companyId === c.id ? '✓' : '选择'}</span></div>`).join('')}</div>
      <button class="btn" id="m-confirm" disabled>确认派单</button>`);
    let chosen = null;
    m.querySelectorAll('.company-opt').forEach(o => o.onclick = () => {
      chosen = o.dataset.c;
      m.querySelectorAll('.company-opt').forEach(x => { x.classList.remove('sel'); x.querySelector('.pick').textContent = '选择'; });
      o.classList.add('sel'); o.querySelector('.pick').textContent = '✓';
      m.querySelector('#m-confirm').disabled = false;
    });
    m.querySelector('#m-confirm').onclick = async () => {
      try { await api('/tickets/' + state.currentTicket.id + '/assign', { method: 'POST', body: { companyId: chosen } });
        m.remove(); toast('派单成功'); reload(); } catch (e) { toast(e.message); }
    };
  });
  on('a-reject', () => {
    const m = modal(`<h3>驳回工单</h3><div class="field"><label>驳回原因</label>
      <textarea id="m-reason" placeholder="请说明驳回原因"></textarea></div><button class="btn danger" id="m-confirm">确认驳回</button>`);
    m.querySelector('#m-confirm').onclick = async () => {
      try { await api('/tickets/' + state.currentTicket.id + '/reject', { method: 'POST', body: { reason: m.querySelector('#m-reason').value } });
        m.remove(); toast('已驳回'); reload(); } catch (e) { toast(e.message); }
    };
  });
  on('a-accept', async () => {
    try { await api('/tickets/' + state.currentTicket.id + '/accept', { method: 'POST', body: {} }); toast('接单成功'); reload(); }
    catch (e) { toast(e.message); }
  });
  on('a-feedback', () => {
    state.uploadImgs = [];
    const m = modal(`<h3>提交完成反馈</h3>
      <div class="field"><label>处理结果 *</label><textarea id="m-content" placeholder="请描述处理方式与结果"></textarea></div>
      <div class="field"><label>完成照片（选填）</label><div class="upload-grid" id="m-grid"></div>
      <input type="file" id="m-file" accept="image/*" multiple style="display:none"></div>
      <button class="btn" id="m-confirm">提交反馈</button>`);
    const grid = m.querySelector('#m-grid');
    const render = () => {
      grid.innerHTML = state.uploadImgs.map((im, i) => `<div class="upload-item"><img src="${im}"><span class="del" data-i="${i}">×</span></div>`).join('')
        + (state.uploadImgs.length < 6 ? `<label class="upload-add">＋<span>添加</span></label>` : '');
      grid.querySelectorAll('.del').forEach(d => d.onclick = () => { state.uploadImgs.splice(+d.dataset.i, 1); render(); });
      const add = grid.querySelector('.upload-add'); if (add) add.onclick = e => { e.preventDefault(); m.querySelector('#m-file').click(); };
    };
    render();
    m.querySelector('#m-file').onchange = e => {
      Array.from(e.target.files).slice(0, 6 - state.uploadImgs.length).forEach(f => {
        const rd = new FileReader(); rd.onload = ev => compressImage(ev.target.result, d => { state.uploadImgs.push(d); render(); }); rd.readAsDataURL(f);
      }); e.target.value = '';
    };
    m.querySelector('#m-confirm').onclick = async () => {
      const content = m.querySelector('#m-content').value.trim();
      if (!content) return toast('请填写处理结果');
      try { await api('/tickets/' + state.currentTicket.id + '/feedback', { method: 'POST', body: { content, images: state.uploadImgs.slice() } });
        m.remove(); toast('反馈已提交，等待验收'); reload(); } catch (e) { toast(e.message); }
    };
  });
  on('a-close', () => {
    const m = modal(`<h3>验收并关闭</h3><div class="field"><label>验收备注（选填）</label>
      <textarea id="m-note" placeholder="可填写验收意见"></textarea></div><button class="btn" id="m-confirm">确认关闭工单</button>`);
    m.querySelector('#m-confirm').onclick = async () => {
      try { await api('/tickets/' + state.currentTicket.id + '/close', { method: 'POST', body: { note: m.querySelector('#m-note').value } });
        m.remove(); toast('工单已关闭'); reload(); } catch (e) { toast(e.message); }
    };
  });
  on('a-return', () => {
    const m = modal(`<h3>打回重做</h3><div class="field"><label>打回原因</label>
      <textarea id="m-reason" placeholder="请说明需要返工的内容"></textarea></div><button class="btn danger" id="m-confirm">确认打回</button>`);
    m.querySelector('#m-confirm').onclick = async () => {
      try { await api('/tickets/' + state.currentTicket.id + '/return', { method: 'POST', body: { reason: m.querySelector('#m-reason').value } });
        m.remove(); toast('已打回'); reload(); } catch (e) { toast(e.message); }
    };
  });
  on('a-rate', () => {
    let score = state.currentTicket.rating ? state.currentTicket.rating.score : 5;
    const m = modal(`<h3>评价本次服务</h3>
      <div class="rate-stars" id="m-stars">${[1,2,3,4,5].map(n => `<span data-n="${n}" class="${n <= score ? 'on' : ''}">★</span>`).join('')}</div>
      <div class="field"><label>评价内容（选填）</label><textarea id="m-comment">${esc(state.currentTicket.rating ? state.currentTicket.rating.comment : '')}</textarea></div>
      <button class="btn" id="m-confirm">提交评价</button>`);
    m.querySelectorAll('#m-stars span').forEach(s => s.onclick = () => {
      score = +s.dataset.n;
      m.querySelectorAll('#m-stars span').forEach(x => x.classList.toggle('on', +x.dataset.n <= score));
    });
    m.querySelector('#m-confirm').onclick = async () => {
      try { await api('/tickets/' + state.currentTicket.id + '/rate', { method: 'POST', body: { score, comment: m.querySelector('#m-comment').value } });
        m.remove(); toast('评价成功'); reload(); } catch (e) { toast(e.message); }
    };
  });
}

/* ---------------- 我的 ---------------- */
function meHtml() {
  const u = state.user;
  return `<div class="page">
    <div class="detail" style="text-align:center;padding:24px">
      <div style="width:60px;height:60px;border-radius:50%;background:var(--brand);color:#fff;font-size:26px;display:flex;align-items:center;justify-content:center;margin:0 auto 12px">${esc(u.name.slice(0,1))}</div>
      <div style="font-size:18px;font-weight:600">${esc(u.name)}</div>
      <div style="color:var(--sub);font-size:13px;margin-top:4px">${esc(u.org)} · ${esc(ROLE_LABEL(u.role))}</div>
    </div>
    <div class="detail">
      <div class="kv"><span class="k">账号</span><span class="v">${esc(u.username)}</span></div>
      <div class="kv"><span class="k">联系电话</span><span class="v">${esc(u.phone || '-')}</span></div>
      <div class="kv"><span class="k">所属单位</span><span class="v">${esc(u.org || '-')}</span></div>
      <div class="kv"><span class="k">微信绑定</span><span class="v" style="color:var(--ok)">${u.openid ? '已绑定 ✓' : '未绑定'}</span></div>
    </div>
    <div id="subscribe-slot"></div>
    <button class="btn ghost" id="edit-profile" style="margin-top:6px">编辑个人资料</button>
    ${['teacher','center'].includes(u.role) ? `<button class="btn ghost" id="me-address" style="margin-top:10px">◈ 报修地址管理</button>` : ''}
    <button class="btn ghost" id="logout" style="margin-top:10px">退出登录</button>
    <div style="text-align:center;color:#aab3c0;font-size:12px;margin-top:18px">区教研中心运维工单系统 · 原型 v1.0</div>
  </div>`;
}

/* ---------------- 个人资料编辑 ---------------- */
function openProfileEditor() {
  const u = state.user;
  const m = modal(`<h3>编辑个人资料</h3>
    <div class="field"><label>姓名</label><input id="pf-name" value="${esc(u.name)}"></div>
    <div class="field"><label>所属单位 / 学校</label><input id="pf-org" value="${esc(u.org || '')}" placeholder="如：区实验小学"></div>
    <div class="field"><label>联系电话</label><input id="pf-phone" value="${esc(u.phone || '')}"></div>
    <button class="btn" id="pf-save">保存</button>`);
  m.querySelector('#pf-save').onclick = async () => {
    try {
      const res = await api('/profile', { method: 'POST', body: {
        name: m.querySelector('#pf-name').value,
        org: m.querySelector('#pf-org').value,
        phone: m.querySelector('#pf-phone').value
      }});
      state.user = res.user; m.remove(); toast('资料已保存'); refresh();
    } catch (e) { toast(e.message); }
  };
}

/* ---------------- 账号与角色（教研中心） ---------------- */
function accountPath(view) {
  return view === 'staff' ? '/admin/accounts?companyId=' + encodeURIComponent(state.staffCompanyId) : '/admin/accounts';
}
function renderAccounts(page, data) {
  const { users, companies, company } = data;
  const org = u => companies.find(c => c.id === u.companyId)?.name || u.org || '';
  page.innerHTML = `<div class="page">
    ${company ? `<div class="section-title staff-title"><strong>${esc(company.name)}</strong><span id="staff-total"></span></div>` :
      '<div class="addr-detail" style="margin-bottom:12px">新账号默认为报修老师。设为运维人员后，只能查看和处理所属公司的工单。</div>'}
    <div class="ticket-search"><input type="search" aria-label="搜索账号" placeholder="搜索账号、姓名、电话或单位"></div>
    <div id="account-list"></div>
  </div>`;
  const input = page.querySelector('input');
  const list = page.querySelector('#account-list');
  function draw() {
    const key = input.value.trim().toLowerCase();
    const members = company ? users.filter(u => u.role === 'company' && (u.companyId || u.id) === company.id) : users;
    if (company) page.querySelector('#staff-total').textContent = members.length + ' 名员工';
    list.innerHTML = members.map(u => {
      if (![u.name, u.username, u.phone, org(u)].some(v => String(v || '').toLowerCase().includes(key))) return '';
      return `<div class="address-card account-card">
        <div class="addr-name">${esc(u.name || u.username)} <span class="account-role" data-role="${esc(u.role)}">${esc(ROLE_LABEL(u.role))}</span></div>
        <div class="addr-detail">${esc(u.username)} · ${u.wxBound ? '已绑定微信' : '未绑定微信'}</div>
        <div class="addr-detail">${esc([org(u), u.phone].filter(Boolean).join(' · '))}</div>
        ${u.id === state.user.id ? '<span class="addr-phone">当前账号</span>' :
          `<div class="account-actions">
            <button class="addr-btn" data-account="${esc(u.id)}">${company ? '更换角色或公司' : '设置角色'}</button>
            ${company ? `<button class="addr-btn danger" data-unbind="${esc(u.id)}">解除绑定</button>` : ''}
          </div>`}
      </div>`;
    }).join('') || (company && !members.length
      ? '<div class="addr-empty">暂无运维员工，可在「账号与角色」中绑定。</div>'
      : '<div class="addr-empty">没有匹配的账号</div>');
  }
  input.oninput = draw;
  list.onclick = async event => {
    const btn = event.target.closest('[data-account],[data-unbind]');
    if (!btn) return;
    const user = users.find(u => u.id === (btn.dataset.account || btn.dataset.unbind));
    if (!user) return;
    if (btn.dataset.account) return editAccountRole(user, companies, draw, company?.id);
    if (!company || !confirm(`确认解除「${user.name}（${user.username}）」与「${company.name}」的绑定？该账号将恢复为报修老师，需重新登录。`)) return;
    btn.disabled = true;
    try {
      const result = await api('/admin/bind-role', { method: 'POST', body: {
        userId: user.id, role: 'teacher', expectedCompanyId: company.id
      }});
      Object.assign(user, result.user);
      if (list.isConnected) draw();
      toast('已解除绑定，账号已恢复为报修老师');
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  };
  draw();
}

function editAccountRole(user, companies, draw, expectedCompanyId) {
  const m = modal(`<h3>设置角色</h3>
    <p>${esc(user.name)} · ${esc(user.username)}</p>
    <form class="role-form">
      <div class="field"><label for="role-choice">账号角色</label>
        <select id="role-choice">${['teacher','company','center'].map(role =>
          `<option value="${role}">${esc(ROLE_LABEL(role))}</option>`).join('')}</select>
      </div>
      <div class="field" id="company-field"><label for="company-choice">所属运维公司</label>
        <select id="company-choice"><option value="">${companies.length ? '请选择公司' : '请先在设置中新增运维公司'}</option>
          ${companies.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="addr-detail">变更角色或所属公司后，该账号需重新登录。</div>
      <div style="display:flex;gap:10px"><button class="btn ghost" type="button">取消</button><button class="btn" type="submit">保存</button></div>
    </form>`);
  const role = m.querySelector('#role-choice');
  const company = m.querySelector('#company-choice');
  const save = m.querySelector('[type=submit]');
  role.value = user.role;
  company.value = user.companyId || '';
  role.onchange = () => {
    const required = role.value === 'company';
    m.querySelector('#company-field').hidden = !required;
    company.required = required;
    company.disabled = !required;
  };
  role.onchange();
  m.querySelector('[type=button]').onclick = () => m.remove();
  m.querySelector('form').onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    if (role.value === 'company' && !company.value) return toast('请选择运维公司');
    if (role.value === 'center' && user.role !== 'center' &&
        !confirm('确定授予该账号教研中心权限？该账号将能查看全部工单并管理其他账号。')) return;
    save.disabled = true;
    try {
      const result = await api('/admin/bind-role', { method: 'POST', body: {
        userId: user.id, expectedCompanyId, role: role.value, companyId: role.value === 'company' ? company.value : null
      }});
      Object.assign(user, result.user);
      m.remove(); draw(); toast('角色已保存');
    } catch (e) { toast(e.message); }
    finally { save.disabled = false; }
  };
}

/* ---------------- 订阅通知按钮（微信开放标签） ---------------- */
async function setupSubscribeButton() {
  const slot = document.getElementById('subscribe-slot');
  if (!slot) return;
  try {
    const cfg = await fetch('/api/wechat/subscribe-config').then(r => r.json());
    const isWx = /MicroMessenger/i.test(navigator.userAgent);
    if (!cfg.enabled || !cfg.templateIds.length || !isWx) {
      // 未配置模板或非微信环境：给出说明
      slot.innerHTML = `<div class="detail" style="margin-bottom:12px">
        <div class="block-title" style="margin-top:0">消息通知</div>
        <div style="font-size:12.5px;color:var(--sub);line-height:1.7">
          ${isWx ? '尚未开启微信消息通知。请在公众号后台配置订阅通知模板后即可开启。' : '请在微信中打开本系统并订阅消息，工单状态变化时才能收到微信提醒。'}
        </div></div>`;
      return;
    }
    // 取当前页面完整 URL（去掉 # 及其后部分）用于签名
    const url = location.href.split('#')[0];
    const sign = await fetch('/api/wechat/jssdk-sign?url=' + encodeURIComponent(url)).then(r => r.json());
    if (!window.wx || !sign.appId) throw new Error('JSSDK 未就绪');
    window.wx.config({
      appId: sign.appId,
      timestamp: sign.timestamp,
      nonceStr: sign.nonceStr,
      signature: sign.signature,
      jsApiList: [],
      openTagList: ['wx-open-subscribe']
    });
    const tplIds = cfg.templateIds.join(',');
    slot.innerHTML = `<div class="detail" style="margin-bottom:12px">
      <div class="block-title" style="margin-top:0">消息通知</div>
      <div style="font-size:12.5px;color:var(--sub);line-height:1.7;margin-bottom:10px">订阅后，工单有新进展时微信会主动提醒你。</div>
      <wx-open-subscribe template="${esc(tplIds)}" id="sub-btn">
        <script type="text/wxtag-template" slot="style">
          <style>.sub-btn{color:#fff;background-color:#07c160;border:none;border-radius:10px;padding:12px;width:100%;font-size:15px}</style>
        </script>
        <script type="text/wxtag-template">
          <button class="sub-btn">订阅工单消息通知</button>
        </script>
      </wx-open-subscribe>
      <div id="sub-tip" style="font-size:12px;color:var(--sub);margin-top:8px"></div>
    </div>`;
    const btn = document.getElementById('sub-btn');
    btn.addEventListener('success', e => {
      const details = e.detail && e.detail.subscribeDetails;
      toast('订阅成功，工单进展会微信提醒你');
      document.getElementById('sub-tip').textContent = '已订阅 ✓';
    });
    btn.addEventListener('error', e => {
      document.getElementById('sub-tip').textContent = '订阅未完成：' + ((e.detail && e.detail.errMsg) || '未知原因');
    });
    window.wx.error(err => { document.getElementById('sub-tip').textContent = '签名配置失败：' + err.errMsg; });
  } catch (e) {
    slot.innerHTML = `<div class="detail" style="margin-bottom:12px"><div class="block-title" style="margin-top:0">消息通知</div>
      <div style="font-size:12.5px;color:var(--sub)">消息订阅暂不可用：${esc(e.message)}</div></div>`;
  }
}

/* 启动 */
boot();
