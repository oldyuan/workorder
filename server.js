'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const wechat = require('./wechat');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

/* ------------------------------------------------------------------ *
 * 数据持久化（原型使用 JSON 文件；生产可替换为数据库，接口保持不变）
 * ------------------------------------------------------------------ */
function ensureDB() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const seed = {
      meta: { seq: 1000 },
      users: [
        { id: 'u-teacher-1', username: 'teacher', password: hash('123456'), role: 'teacher', name: '王老师', org: '区实验小学', phone: '13800000001', createdAt: now() },
        { id: 'u-teacher-2', username: 'li', password: hash('123456'), role: 'teacher', name: '李老师', org: '区第二中学', phone: '13800000002', createdAt: now() },
        { id: 'u-center-1', username: 'center', password: hash('123456'), role: 'center', name: '教研中心-陈老师', org: '区教研中心', phone: '13800000003', createdAt: now() },
        { id: 'u-company-1', username: 'company', password: hash('123456'), role: 'company', name: '运维张工', org: '启明运维公司', companyId: 'c-1', phone: '13800000004', createdAt: now() },
      ],
      companies: [
        { id: 'c-1', name: '启明运维公司', contact: '张工', phone: '13800000004' },
        { id: 'c-2', name: '恒信技术服务', contact: '刘经理', phone: '13800000005' }
      ],
      addresses: [],
      categories: DEFAULT_CATEGORIES.map(name => ({ id: uid('cat'), name, enabled: true, createdAt: now() })),
      tickets: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2));
  }
  // 旧数据迁移：补充报修地址集合、故障类型集合
  const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  let changed = false;
  if (!Array.isArray(db.addresses)) { db.addresses = []; changed = true; }
  if (!Array.isArray(db.categories)) {
    db.categories = DEFAULT_CATEGORIES.map(name => ({ id: uid('cat'), name, enabled: true, createdAt: now() }));
    changed = true;
  } else {
    const migrated = db.categories.map(c => typeof c === 'string'
      ? { id: uid('cat'), name: c, enabled: true, createdAt: now() }
      : Object.assign({ enabled: true }, c));
    if (JSON.stringify(migrated) !== JSON.stringify(db.categories)) changed = true;
    db.categories = migrated;
  }
  if (changed) fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
function readJSON() {
  const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  if (!Array.isArray(db.addresses)) db.addresses = [];
  if (!Array.isArray(db.categories)) db.categories = [];
  return db;
}
function writeJSON(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function now() { return new Date().toISOString(); }
function hash(pw) { return crypto.createHash('sha256').update('wo-salt::' + pw).digest('hex'); }
function uid(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
function nextCode(db) { db.meta.seq += 1; return 'WO' + new Date().getFullYear() + String(db.meta.seq).padStart(4, '0'); }
const DEFAULT_CATEGORIES = ['电脑/网络', '投影/多媒体', '水电照明', '桌椅门窗', '空调', '安防监控', '其他'];

const mysqlEnabled = fs.existsSync(path.join(__dirname, 'config/mysql.json'));
if (!mysqlEnabled) ensureDB();
const {readDB, writeDB, recentTickets, recentCounts} = mysqlEnabled ? require('./mysql-store') :
  {readDB:readJSON, writeDB:writeJSON};

// Express 4 does not forward rejected promises to error middleware.
const route = handler => (req,res,next) => Promise.resolve(handler(req,res,next)).catch(next);

/* ------------------------------------------------------------------ *
 * 工单状态机
 * ------------------------------------------------------------------ */
const STATUS = {
  SUBMITTED: 'submitted',        // 待受理
  ASSIGNED: 'assigned',          // 已派单
  PROCESSING: 'processing',      // 处理中
  PENDING_REVIEW: 'pending_review', // 待验收
  CLOSED: 'closed',              // 已关闭
  REJECTED: 'rejected'           // 已驳回
};
const STATUS_LABEL = {
  submitted: '待受理', assigned: '已派单', processing: '处理中',
  pending_review: '待验收', closed: '已关闭', rejected: '已驳回'
};
const ROLE_LABEL = { teacher: '报修老师', center: '教研中心', company: '运维人员' };
function activeUser(user) { return !!user && Object.hasOwn(ROLE_LABEL, user.role); }

function addLog(ticket, actor, action, note) {
  ticket.logs.push({ at: now(), actorId: actor.id, actorName: actor.name, role: actor.role, action, note: note || '' });
  ticket.updatedAt = now();
}
function publicUser(u) {
  return { id: u.id, username: u.username, role: u.role, name: u.name, org: u.org, companyId: u.companyId || null, phone: u.phone, openid: u.openid || null };
}
// 运维账号对应的公司实体 ID
function companyScopeOf(user) { return user.companyId || user.id; }

// 微信通知：发订阅通知（失败不影响主流程）
async function notify(openid, templateKey, data) {
  if (!openid) return;
  try {
    const result = await wechat.sendSubscribe(templateKey, openid, data);
    if (!result.sent) console.error('[wechat notify] 未送达:', result.reason);
  } catch (e) { console.error('[wechat notify]', e.message); }
}
// 按角色找到已绑定微信的用户 openid
function openidsByRole(db, role, companyId) {
  return db.users.filter(u => u.role === role && u.openid && (!companyId || u.companyId === companyId)).map(u => u.openid);
}

/* ------------------------------------------------------------------ *
 * 鉴权：轻量 token（存内存，刷新页面用 localStorage 中的 token 还原）
 * ------------------------------------------------------------------ */
const tokens = {}; // token -> userId
const auth = route(async (req, res, next) => {
  const t = req.headers['x-token'] || (req.query && req.query.token);
  const userId = tokens[t];
  if (!userId) return res.status(401).json({ error: '请先登录' });
  const keys = ['users'];
  if (req.route.path.startsWith('/api/tickets') || req.route.path === '/api/stats') keys.push('tickets');
  if (req.route.path.startsWith('/api/addresses') || req.route.path === '/api/tickets' && req.method === 'POST') keys.push('addresses');
  if (req.route.path.startsWith('/api/admin/categories') || req.route.path === '/api/tickets' && req.method === 'POST') keys.push('categories');
  if (req.route.path.endsWith('/update') && req.route.path.startsWith('/api/admin/categories')) keys.push('tickets');
  if (req.route.path === '/api/companies/:id/remove') keys.push('tickets');
  if (req.route.path.startsWith('/api/companies') || ['/api/admin/bind-role','/api/admin/accounts'].includes(req.route.path) || req.route.path.endsWith('/assign')) keys.push('companies');
  const db = await readDB(keys);
  const user = db.users.find(u => u.id === userId);
  if (!activeUser(user)) return res.status(401).json({ error: '登录已失效，请重新登录' });
  req.user = user;
  req.db = db;
  next();
});
function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: '无权限执行此操作' });
}

/* ------------------------------------------------------------------ *
 * 接口
 * ------------------------------------------------------------------ */
app.get('/api/config', route(async (req, res) => {
  res.json({
    statusLabel: STATUS_LABEL, roleLabel: ROLE_LABEL,
    categories: (await readDB(['categories'])).categories.filter(c => c.enabled).map(c => c.name),
    status: STATUS,
    wechatEnabled: wechat.isEnabled()   // 前端据此显示「微信一键登录」按钮
  });

}));

/* ---------------- 教研中心：故障类型维护 ---------------- */
function cleanCategoryName(v) { return String(v == null ? '' : v).trim().slice(0, 30); }
function categoryExists(db, name, exceptId) {
  return db.categories.some(c => c.name === name && c.id !== exceptId);
}
app.get('/api/admin/categories', auth, requireRole('center'), (req, res) => {
  res.json({ categories: req.db.categories });
});
app.post('/api/admin/categories', auth, requireRole('center'), route(async (req, res) => {
  const name = cleanCategoryName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: '请填写故障类型名称' });
  const db = req.db;
  if (categoryExists(db, name)) return res.status(400).json({ error: '该故障类型已存在' });
  if (db.categories.length >= 50) return res.status(400).json({ error: '最多添加 50 个故障类型' });
  const category = { id: uid('cat'), name, enabled: true, createdAt: now() };
  db.categories.push(category);
  await writeDB(db);
  res.json({ category });

}));
app.post('/api/admin/categories/:id/update', auth, requireRole('center'), route(async (req, res) => {
  const name = cleanCategoryName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: '请填写故障类型名称' });
  const db = req.db;
  const c = db.categories.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: '故障类型不存在' });
  if (categoryExists(db, name, c.id)) return res.status(400).json({ error: '该故障类型已存在' });
  const old = c.name;
  c.name = name;
  // 历史工单同步为新名称，保证统计口径一致
  db.tickets.forEach(t => { if (t.category === old) t.category = name; });
  await writeDB(db);
  res.json({ category: c });

}));
// 停用 / 启用（软删除，历史工单保留原类别名称）
app.post('/api/admin/categories/:id/toggle', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const c = db.categories.find(x => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: '故障类型不存在' });
  if (c.name === '其他') return res.status(400).json({ error: '「其他」为兜底类型，不能停用' });
  c.enabled = req.body && req.body.enabled === false ? false : true;
  await writeDB(db);
  res.json({ category: c });

}));

/* ------------------------------------------------------------------ *
 * 微信网页授权登录
 * 流程：H5 打开 /api/wechat/entry → 跳微信授权 → 回调 /api/wechat/callback
 *      → 用 code 换 openid → 绑定/创建用户 → 302 回首页并带上系统 token
 * ------------------------------------------------------------------ */
const oauthStates = {}; // state -> 创建时间，防 CSRF + 防重放

app.get('/api/wechat/entry', (req, res) => {
  if (!wechat.isEnabled()) return res.status(503).send('微信登录尚未配置完成');
  const state = crypto.randomBytes(12).toString('hex');
  oauthStates[state] = Date.now();
  // 5 分钟后清理 state
  setTimeout(() => delete oauthStates[state], 5 * 60 * 1000).unref?.();
  res.redirect(wechat.authorizeUrl(state));
});

app.get('/api/wechat/callback', route(async (req, res) => {
  try {
    const { code, state } = req.query;
    if (!state || !oauthStates[state]) return res.status(400).send('授权状态校验失败，请重新进入');
    delete oauthStates[state]; // 一次性使用
    if (!code) return res.status(400).send('未获取到微信授权 code');

    const identity = await wechat.codeToIdentity(code);
    const openid = identity.openid;
    if (!openid) return res.status(500).send('无法获取微信身份标识');

    let profile = {};
    if ((identity.scope || '').includes('snsapi_userinfo')) {
      profile = await wechat.getUserInfo(identity.access_token, openid);
    }

    const db = await readDB(['users']);
    let user = db.users.find(u => u.openid === openid);
    if (user && user.role == null) user.role = 'teacher';
    if (user && !activeUser(user)) return res.status(403).send('该账号已停用');
    let isNew = false;
    if (!user) {
      // 首次微信登录：创建账号，默认报修老师角色， centre/company 由中心后台改绑
      isNew = true;
      user = {
        id: uid('u'), username: 'wx_' + openid.slice(-10), password: hash(crypto.randomBytes(16).toString('hex')),
        role: 'teacher',
        name: (profile.nickname || '微信用户').slice(0, 30),
        org: '', phone: '', openid, unionid: identity.unionid || '',
        avatar: profile.headimgurl || '', createdAt: now(), wxBoundAt: now()
      };
      db.users.push(user);
      await writeDB(db);
    } else {
      user.openid = openid;
      user.unionid = identity.unionid || user.unionid;
      user.avatar = profile.headimgurl || user.avatar;
      await writeDB(db);
    }

    const token = crypto.randomBytes(16).toString('hex');
    tokens[token] = user.id;
    const sep = baseRedirectUrl().includes('?') ? '&' : '?';
    res.redirect(baseRedirectUrl() + sep + 'wx_token=' + encodeURIComponent(token) + '&wx_new=' + (isNew ? 1 : 0));
  } catch (e) {
    console.error('[wechat callback]', e);
    res.status(500).send('微信登录失败：' + e.message);
  }

}));

// H5 回调落地页地址：默认首页，可用环境变量 WX_REDIRECT_PATH 覆盖
function baseRedirectUrl() {
  return process.env.WX_REDIRECT_PATH || '/';
}

// 中心管理普通账号和微信账号，列表不返回密码或微信标识。
function accountInfo(user) {
  const { openid, ...info } = publicUser(user);
  return { ...info, wxBound: !!openid };
}
app.get('/api/admin/accounts', auth, requireRole('center'), (req, res) => {
  const { companyId } = req.query;
  const { companies } = req.db;
  const company = companies.find(c => c.id === companyId);
  if (companyId !== undefined && !company)
    return res.status(404).json({ error: '运维公司不存在' });
  const users = req.db.users.filter(u => activeUser(u) &&
    (!company || (u.role === 'company' && companyScopeOf(u) === company.id)));
  res.json({ users: users.map(accountInfo), companies, company });
});

app.post('/api/admin/bind-role', auth, requireRole('center'), route(async (req, res) => {
  const { userId, role, companyId } = req.body || {};
  if (!['teacher', 'center', 'company'].includes(role))
    return res.status(400).json({ error: '角色无效' });
  const db = req.db;
  const user = db.users.find(u => u.id === userId);
  if (!activeUser(user)) return res.status(404).json({ error: '用户不存在' });
  if (user.id === req.user.id) return res.status(403).json({ error: '不能修改自己的角色' });
  const expected = req.body.expectedCompanyId;
  if (expected !== undefined && (user.role !== 'company' || companyScopeOf(user) !== expected))
    return res.status(409).json({ error: '该账号的绑定已变更，请刷新列表' });
  const company = role === 'company' ? db.companies.find(c => c.id === companyId) : null;
  if (role === 'company' && !company)
    return res.status(400).json({ error: '请选择有效的运维公司' });
  if (user.role === role && (user.companyId || null) === (company?.id || null))
    return res.json({ user: accountInfo(user) });

  if (company) {
    if (user.role !== 'company') user.previousOrg = user.org || '';
    user.companyId = company.id;
    user.org = company.name;
    user.assignee = company.contact;
  } else {
    if (user.role === 'company') user.org = user.previousOrg || '';
    delete user.previousOrg;
    delete user.assignee;
    user.companyId = null;
  }
  user.role = role;
  await writeDB(db);
  // 角色或公司变动后，旧会话不能直接获得新权限。
  for (const [token, id] of Object.entries(tokens)) {
    if (id === user.id) delete tokens[token];
  }
  res.json({ user: accountInfo(user) });
}));

/* ---------------- 订阅通知：前端开放标签所需配置 ---------------- */
// 返回需要用户订阅的模板 ID（前端用 wx-open-subscribe 渲染订阅按钮）
app.get('/api/wechat/subscribe-config', (req, res) => {
  res.json({ enabled: wechat.isEnabled(), templateIds: wechat.subscribeTemplates() });
});

// 生成 wx.config 签名（开放标签依赖）。url 由前端传入当前页面完整地址
app.get('/api/wechat/jssdk-sign', async (req, res) => {
  try {
    const url = req.query.url;
    if (!url) return res.status(400).json({ error: '缺少 url 参数' });
    const sign = await wechat.jsSdkSign(decodeURIComponent(url));
    res.json(sign);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/login', route(async (req, res) => {
  const { username, password } = req.body || {};
  const db = await readDB(['users']);
  const user = db.users.find(u => u.username === String(username || '').trim() && u.password === hash(String(password || '')));
  if (user && user.role == null) {
    user.role = 'teacher';
    user.companyId = null;
    await writeDB(db);
  }
  if (!activeUser(user)) return res.status(400).json({ error: '账号或密码错误' });
  const token = crypto.randomBytes(16).toString('hex');
  tokens[token] = user.id;
  res.json({ token, user: publicUser(user) });

}));

app.post('/api/logout', auth, (req, res) => {
  const t = req.headers['x-token'] || req.query.token;
  delete tokens[t];
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

// 完善个人资料（姓名/单位/电话）——首次微信登录后补充
app.post('/api/profile', auth, route(async (req, res) => {
  const db = req.db;
  const user = db.users.find(u => u.id === req.user.id);
  if (!activeUser(user)) return res.status(404).json({ error: '用户不存在' });
  const { name, org, phone } = req.body || {};
  if (name != null && String(name).trim()) user.name = String(name).trim().slice(0, 30);
  if (org != null) user.org = String(org).trim().slice(0, 60);
  if (phone != null) user.phone = String(phone).trim().slice(0, 30);
  await writeDB(db);
  res.json({ user: publicUser(user) });

}));

/* ---------------- 报修地址（老师和中心按账号管理） ---------------- */
function parseAddressInput(body) {
  const contact = String((body && body.contact) || '').trim().slice(0, 30);
  const phone = String((body && body.phone) || '').trim().slice(0, 30);
  const schoolName = String((body && body.schoolName) || '').trim().slice(0, 60);
  const schoolAddress = String((body && body.schoolAddress) || '').trim().slice(0, 160);
  if (!contact) return { error: '请填写联系人姓名' };
  if (!phone) return { error: '请填写联系电话' };
  if (!schoolName) return { error: '请填写学校名称' };
  if (!schoolAddress) return { error: '请填写学校地址' };
  return { value: { contact, phone, schoolName, schoolAddress } };
}
function myAddresses(db, userId) {
  return db.addresses
    .filter(a => a.userId === userId)
    .sort((a, b) => (b.isDefault ? 1 : 0) - (a.isDefault ? 1 : 0) || new Date(b.createdAt) - new Date(a.createdAt));
}
function findMyAddress(db, userId, id) {
  return db.addresses.find(a => a.id === id && a.userId === userId);
}

// 地址列表
app.get('/api/addresses', auth, requireRole('teacher', 'center'), (req, res) => {
  res.json({ addresses: myAddresses(req.db, req.user.id) });
});

// 新增地址
app.post('/api/addresses', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const parsed = parseAddressInput(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const db = req.db;
  const mine = myAddresses(db, req.user.id);
  if (mine.length >= 20) return res.status(400).json({ error: '最多保存 20 个报修地址' });
  const isDefault = !!req.body.isDefault || mine.length === 0;
  if (isDefault) mine.forEach(a => { a.isDefault = false; });
  const address = {
    id: uid('addr'), userId: req.user.id,
    ...parsed.value, isDefault,
    createdAt: now(), updatedAt: now()
  };
  db.addresses.push(address);
  await writeDB(db);
  res.json({ address });

}));

// 编辑地址
app.post('/api/addresses/:id/update', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const parsed = parseAddressInput(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const db = req.db;
  const address = findMyAddress(db, req.user.id, req.params.id);
  if (!address) return res.status(404).json({ error: '地址不存在' });
  Object.assign(address, parsed.value);
  if (req.body.isDefault) {
    myAddresses(db, req.user.id).forEach(a => { a.isDefault = false; });
    address.isDefault = true;
  }
  address.updatedAt = now();
  await writeDB(db);
  res.json({ address });

}));

// 删除地址
app.post('/api/addresses/:id/remove', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const db = req.db;
  const address = findMyAddress(db, req.user.id, req.params.id);
  if (!address) return res.status(404).json({ error: '地址不存在' });
  const wasDefault = address.isDefault;
  db.addresses = db.addresses.filter(a => a.id !== address.id);
  if (wasDefault) {
    const rest = myAddresses(db, req.user.id);
    if (rest.length) rest[0].isDefault = true;
  }
  await writeDB(db);
  res.json({ ok: true });

}));

// 设为默认地址
app.post('/api/addresses/:id/default', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const db = req.db;
  const address = findMyAddress(db, req.user.id, req.params.id);
  if (!address) return res.status(404).json({ error: '地址不存在' });
  myAddresses(db, req.user.id).forEach(a => { a.isDefault = false; });
  address.isDefault = true;
  address.updatedAt = now();
  await writeDB(db);
  res.json({ address });

}));

// 教研中心管理运维公司
app.get('/api/companies', auth, requireRole('center'), (req, res) => {
  res.json({ companies: req.db.companies });
});
const saveCompany = route(async (req, res) => {
  const db = req.db;
  const creating = !req.params.id;
  const company = creating ? { id: uid('c') } : db.companies.find(c => c.id === req.params.id);
  if (!company) return res.status(404).json({ error: '运维公司不存在' });
  const values = {};
  for (const [key, label, limit] of [['name','公司名称',100], ['contact','联系人',30], ['phone','联系电话',30]]) {
    const value = req.body?.[key];
    if (typeof value !== 'string' || !value.trim() || value.trim().length > limit)
      return res.status(400).json({ error: label + '须填写 1 至 ' + limit + ' 个字符' });
    values[key] = value.trim();
  }
  if (db.companies.some(c => c.id !== company.id && c.name === values.name))
    return res.status(409).json({ error: '该公司名称已存在' });

  // 只同步从公司继承的资料，保留个人联系方式和工单派单快照。
  for (const u of db.users) {
    if (u.role !== 'company' || u.companyId !== company.id) continue;
    if (u.org === company.name) u.org = values.name;
    if (u.assignee === company.contact) u.assignee = values.contact;
  }
  Object.assign(company, values);
  if (creating) db.companies.push(company);
  await writeDB(db);
  res.status(creating ? 201 : 200).json({ company });
});
app.post('/api/companies', auth, requireRole('center'), saveCompany);
app.post('/api/companies/:id/update', auth, requireRole('center'), saveCompany);

app.post('/api/companies/:id/remove', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const { id } = req.params;
  const index = db.companies.findIndex(c => c.id === id);
  if (index < 0) return res.status(404).json({ error: '运维公司不存在' });
  if (db.users.some(u => u.companyId === id || (u.role === 'company' && u.id === id && !u.companyId)))
    return res.status(409).json({ error: '该公司仍有关联账号，请先解除绑定' });
  if (db.tickets.some(t => t.companyId === id))
    return res.status(409).json({ error: '该公司有关联工单，无法删除' });
  db.companies.splice(index, 1);
  await writeDB(db);
  res.json({ ok: true });
}));


const isOpenTicket = t => ![STATUS.CLOSED, STATUS.REJECTED].includes(t.status);

// 工单列表：按角色做数据隔离
app.get('/api/tickets', auth, (req, res) => {
  const { role, id } = req.user;
  const { status, keyword } = req.query;
  let list = req.db.tickets.slice();
  if (role === 'teacher') list = list.filter(t => t.reporterId === id);
  if (role === 'company') list = list.filter(t => t.companyId === companyScopeOf(req.user));
  // center 可见全部
  if (status === 'open') list = list.filter(isOpenTicket);
  else if (status) list = list.filter(t => t.status === status);
  if (req.query.category) list = list.filter(t => t.category === req.query.category);
  if (keyword) {
    const k = String(keyword).toLowerCase();
    list = list.filter(t => [t.code, t.title, t.location, t.reporterName, t.detail,
      t.address && t.address.schoolName, t.address && t.address.schoolAddress,
      t.address && t.address.contact, t.address && t.address.phone].some(v => String(v || '').toLowerCase().includes(k)));
  }
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ tickets: list, statusLabel: STATUS_LABEL });
});

// 按提交时间和唯一 ID 翻页，同一时刻提交或中途新增都不会挤动下一页。
app.get('/api/recent-tickets', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const reporterId = req.user.role === 'center' ? null : req.user.id;
  const { createdAt, id } = req.query;
  let before = null;
  if (createdAt !== undefined || id !== undefined) {
    if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
        typeof id !== 'string' || !id || id.length > 128)
      return res.status(400).json({ error: '分页参数无效' });
    before = { createdAt, id };
  }
  const size = 10;
  let rows;
  if (mysqlEnabled) {
    rows = await recentTickets(reporterId, before, size + 1);
  } else {
    rows = req.db.tickets.filter(t => (reporterId === null || t.reporterId === reporterId) &&
      (!before || t.createdAt < createdAt || (t.createdAt === createdAt && t.id < id)))
      .sort((a,b) => a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt))
      .slice(0, size + 1);
  }
  const tickets = rows.slice(0, size).map(t => ({
    id: t.id, code: t.code, status: t.status, category: t.category, createdAt: t.createdAt,
    title: t.title, location: t.location, urgency: t.urgency, reporterName: t.reporterName,
    companyName: t.companyName, schoolName: t.schoolName || t.address?.schoolName
  }));
  const last = tickets[tickets.length - 1];
  const next = rows.length > size ? { createdAt: last.createdAt, id: last.id } : null;
  const result = { tickets, next };
  if (!before) {
    const byStatus = Object.create(null);
    if (mysqlEnabled) {
      for (const row of await recentCounts(reporterId)) byStatus[row.status] = Number(row.n);
    } else {
      for (const t of req.db.tickets) {
        if (reporterId === null || t.reporterId === reporterId) byStatus[t.status] = (byStatus[t.status] || 0) + 1;
      }
    }
    const total = Object.values(byStatus).reduce((sum, n) => sum + n, 0);
    result.stats = { total, byStatus, open: total - (byStatus.closed || 0) - (byStatus.rejected || 0) };
  }
  res.json(result);
}));

// 统计看板
app.get('/api/stats', auth, (req, res) => {
  const db = req.db;
  const { role, id } = req.user;
  let list = db.tickets.slice();
  if (role === 'teacher') list = list.filter(t => t.reporterId === id);
  if (role === 'company') list = list.filter(t => t.companyId === companyScopeOf(req.user));
  const byStatus = {};
  Object.keys(STATUS_LABEL).forEach(s => byStatus[s] = 0);
  list.forEach(t => { byStatus[t.status] = (byStatus[t.status] || 0) + 1; });
  const byCategory = {};
  list.forEach(t => { byCategory[t.category] = (byCategory[t.category] || 0) + 1; });
  res.json({
    total: list.length, byStatus, byCategory, statusLabel: STATUS_LABEL,
    open: list.filter(isOpenTicket).length
  });
});

// 工单详情
app.get('/api/tickets/:id', auth, (req, res) => {
  const t = req.db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  const { role, id } = req.user;
  if (role === 'teacher' && t.reporterId !== id) return res.status(403).json({ error: '无权查看' });
  if (role === 'company' && t.companyId !== companyScopeOf(req.user)) return res.status(403).json({ error: '无权查看' });
  res.json({ ticket: t, statusLabel: STATUS_LABEL, roleLabel: ROLE_LABEL });
});

// 创建报修（老师、中心）
app.post('/api/tickets', auth, requireRole('teacher', 'center'), route(async (req, res) => {
  const { title, category, location, detail, urgency, images } = req.body || {};
  if (!title || !String(title).trim()) return res.status(400).json({ error: '请填写故障标题' });
  if (!location || !String(location).trim()) return res.status(400).json({ error: '请填写报修位置' });
  const db = req.db;
  // 必须选择一个属于自己的报修地址，提交时保存快照，避免日后改地址影响历史工单
  const address = findMyAddress(db, req.user.id, req.body.addressId);
  if (!address) return res.status(400).json({ error: '请选择报修地址' });
  const categoryName = cleanCategoryName(category) || '其他';
  if (!db.categories.some(c => c.enabled && c.name === categoryName)) return res.status(400).json({ error: '故障类型无效，请重新选择' });
  const ticket = {
    id: uid('t'), code: nextCode(db),
    title: String(title).trim(), category: categoryName,
    location: String(location).trim(), detail: String(detail || '').trim(),
    urgency: urgency || 'normal',
    images: Array.isArray(images) ? images.slice(0, 6) : [],
    address: {
      id: address.id, contact: address.contact, phone: address.phone,
      schoolName: address.schoolName, schoolAddress: address.schoolAddress
    },
    reporterId: req.user.id, reporterName: req.user.name, reporterOrg: req.user.org,
    reporterPhone: req.user.phone,
    status: STATUS.SUBMITTED,
    companyId: null, companyName: null, assignee: null,
    feedback: null, rating: null,
    logs: [], createdAt: now(), updatedAt: now(), closedAt: null
  };
  addLog(ticket, req.user, '提交报修', ticket.address.schoolName + ' · ' + ticket.location);
  db.tickets.push(ticket);
  await writeDB(db);
  // 通知教研中心：新报修待受理
  notify((openidsByRole(db, 'center')[0]), 'newTicket', {
    title: '新报修·' + ticket.title, location: ticket.address.schoolName + ' · ' + ticket.location,
    order: ticket.code, remark: ticket.address.contact + ' 提交，待受理'
  });
  res.json({ ticket });

}));

// 派单（中心）
app.post('/api/tickets/:id/assign', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (![STATUS.SUBMITTED, STATUS.ASSIGNED, STATUS.PROCESSING].includes(t.status)) return res.status(400).json({ error: '当前状态不可派单' });
  const company = db.companies.find(c => c.id === req.body.companyId);
  if (!company) return res.status(400).json({ error: '请选择有效的运维公司' });
  t.companyId = company.id; t.companyName = company.name; t.assignee = company.contact;
  t.status = STATUS.ASSIGNED;
  addLog(t, req.user, '派单', `派发给 ${company.name}`);
  await writeDB(db);
  // 通知运维公司：有新派单
  notify(openidsByRole(db, 'company', company.id)[0], 'assigned', {
    title: '派单·' + t.title, location: t.location,
    order: t.code, remark: '请尽快接单处理'
  });
  res.json({ ticket: t });

}));

// 驳回（中心）
app.post('/api/tickets/:id/reject', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (![STATUS.SUBMITTED, STATUS.ASSIGNED].includes(t.status)) return res.status(400).json({ error: '当前状态不可驳回' });
  t.status = STATUS.REJECTED;
  addLog(t, req.user, '驳回工单', String(req.body.reason || ''));
  await writeDB(db);
  res.json({ ticket: t });

}));

// 接单（运维）
app.post('/api/tickets/:id/accept', auth, requireRole('company'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (t.companyId !== companyScopeOf(req.user)) return res.status(403).json({ error: '该工单未派给你' });
  if (t.status !== STATUS.ASSIGNED) return res.status(400).json({ error: '当前状态不可接单' });
  t.status = STATUS.PROCESSING;
  addLog(t, req.user, '接单', '开始处理');
  await writeDB(db);
  res.json({ ticket: t });

}));

// 反馈完成（运维）
app.post('/api/tickets/:id/feedback', auth, requireRole('company'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (t.companyId !== companyScopeOf(req.user)) return res.status(403).json({ error: '该工单未派给你' });
  if (![STATUS.ASSIGNED, STATUS.PROCESSING].includes(t.status)) return res.status(400).json({ error: '当前状态不可提交反馈' });
  const { content, images } = req.body || {};
  if (!content || !String(content).trim()) return res.status(400).json({ error: '请填写处理结果' });
  t.feedback = { content: String(content).trim(), images: Array.isArray(images) ? images.slice(0, 6) : [], at: now() };
  t.status = STATUS.PENDING_REVIEW;
  addLog(t, req.user, '提交完成反馈', t.feedback.content.slice(0, 40));
  await writeDB(db);
  // 通知教研中心：运维已反馈，待验收
  notify(openidsByRole(db, 'center')[0], 'completed', {
    title: '待验收·' + t.title, location: t.companyName || '运维已处理',
    order: t.code, remark: '运维已反馈，请验收'
  });
  res.json({ ticket: t });

}));

// 验收关闭（中心）
app.post('/api/tickets/:id/close', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (t.status !== STATUS.PENDING_REVIEW) return res.status(400).json({ error: '仅待验收工单可关闭' });
  t.status = STATUS.CLOSED; t.closedAt = now();
  addLog(t, req.user, '验收通过并关闭', String(req.body.note || ''));
  await writeDB(db);
  // 通知报修老师：工单已关闭
  const reporter = db.users.find(u => u.id === t.reporterId);
  notify(reporter && reporter.openid, 'closed', {
    title: '已完成·' + t.title, location: t.location,
    order: t.code, remark: '已验收关闭，欢迎评价'
  });
  res.json({ ticket: t });

}));

// 打回重做（中心）
app.post('/api/tickets/:id/return', auth, requireRole('center'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (t.status !== STATUS.PENDING_REVIEW) return res.status(400).json({ error: '仅待验收工单可打回' });
  t.status = STATUS.PROCESSING;
  addLog(t, req.user, '验收不通过，打回重做', String(req.body.reason || ''));
  await writeDB(db);
  const companyUser = db.users.find(u => u.companyId === t.companyId && u.openid);
  notify(companyUser && companyUser.openid, 'assigned', {
    title: '返工·' + t.title, location: String(req.body.reason || '验收不通过'),
    order: t.code, remark: '请重新处理后再次提交'
  });
  res.json({ ticket: t });

}));

// 评价（老师，仅关闭后）
app.post('/api/tickets/:id/rate', auth, requireRole('teacher'), route(async (req, res) => {
  const db = req.db;
  const t = db.tickets.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: '工单不存在' });
  if (t.reporterId !== req.user.id) return res.status(403).json({ error: '无权评价' });
  if (t.status !== STATUS.CLOSED) return res.status(400).json({ error: '工单关闭后才可评价' });
  const score = Number(req.body.score);
  if (!score || score < 1 || score > 5) return res.status(400).json({ error: '评分需为 1-5' });
  t.rating = { score, comment: String(req.body.comment || ''), at: now() };
  addLog(t, req.user, '服务评价', `${score} 星`);
  await writeDB(db);
  res.json({ ticket: t });

}));

app.get('/api/health', (req, res) => res.json({ ok: true, time: now() }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  console.error(err.code || err.name);
  res.status(err.status || 500).json({error:err.status === 409 ? err.message : '请求处理失败'});
});

app.listen(PORT, process.env.WORKORDER_HOST || '0.0.0.0', () => console.log(`Workorder server running on ${PORT}`));
