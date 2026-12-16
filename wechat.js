'use strict';
/**
 * 微信公众号接入模块
 * 配置文件：config/wechat.json（不提交到代码仓库，内含 AppSecret）
 * 配置项说明见 config/wechat.example.json
 *
 * 消息能力：使用微信「订阅通知」（sendNewSubscribeMsg），而非已停用的旧模板消息。
 * - 长期订阅：用户订阅一次可多次下发（政务民生等领域，需账号具备该模板）
 * - 一次性订阅：订阅一次下发一条
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONFIG_PATH = path.join(__dirname, 'config', 'wechat.json');
let cache = null;

function getConfig() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (e) {
    cache = {};
  }
  return cache;
}
function reload() { cache = null; return getConfig(); }
function isEnabled() {
  const c = getConfig();
  return !!(c.appId && c.appSecret && c.callbackBaseUrl);
}
function baseUrl() { return String(getConfig().callbackBaseUrl || '').replace(/\/$/, ''); }

function authorizeUrl(state) {
  const c = getConfig();
  const redirect = encodeURIComponent(baseUrl() + '/api/wechat/callback');
  const scope = c.scope || 'snsapi_userinfo';
  return 'https://open.weixin.qq.com/connect/oauth2/authorize'
    + '?appid=' + encodeURIComponent(c.appId)
    + '&redirect_uri=' + redirect
    + '&response_type=code'
    + '&scope=' + scope
    + '&state=' + encodeURIComponent(state)
    + '#wechat_redirect';
}

async function codeToIdentity(code) {
  const c = getConfig();
  const url = 'https://api.weixin.qq.com/sns/oauth2/access_token'
    + '?appid=' + encodeURIComponent(c.appId)
    + '&secret=' + encodeURIComponent(c.appSecret)
    + '&code=' + encodeURIComponent(code)
    + '&grant_type=authorization_code';
  const r = await fetch(url);
  const data = await r.json();
  if (data.errcode) throw new Error('微信授权失败: ' + (data.errmsg || data.errcode));
  return data; // { access_token, openid, unionid, scope }
}

async function getUserInfo(accessToken, openid) {
  const url = 'https://api.weixin.qq.com/sns/userinfo'
    + '?access_token=' + encodeURIComponent(accessToken)
    + '&openid=' + encodeURIComponent(openid)
    + '&lang=zh_CN';
  const r = await fetch(url);
  const data = await r.json();
  if (data.errcode) return {}; // 拿不到昵称不影响登录
  return data;
}

/* ---- 基础 access_token（2小时有效，带缓存） ---- */
let tokenCache = { token: '', expireAt: 0 };
async function getAccessToken() {
  if (tokenCache.token && Date.now() < tokenCache.expireAt - 60000) return tokenCache.token;
  const c = getConfig();
  const url = 'https://api.weixin.qq.com/cgi-bin/token'
    + '?grant_type=client_credential'
    + '&appid=' + encodeURIComponent(c.appId)
    + '&secret=' + encodeURIComponent(c.appSecret);
  const r = await fetch(url);
  const data = await r.json();
  if (data.errcode) throw new Error('获取微信 token 失败: ' + (data.errmsg || data.errcode));
  tokenCache = { token: data.access_token, expireAt: Date.now() + (data.expires_in || 7200) * 1000 };
  return tokenCache.token;
}

/* ---- JS-SDK ticket（开放标签 wx-open-subscribe 签名用，7200秒缓存） ---- */
let ticketCache = { ticket: '', expireAt: 0 };
async function getJsApiTicket() {
  if (ticketCache.ticket && Date.now() < ticketCache.expireAt - 60000) return ticketCache.ticket;
  const token = await getAccessToken();
  const url = 'https://api.weixin.qq.com/cgi-bin/ticket/getticket?access_token=' + encodeURIComponent(token) + '&type=jsapi';
  const r = await fetch(url);
  const data = await r.json();
  if (data.errcode) throw new Error('获取 JS-SDK ticket 失败: ' + (data.errmsg || data.errcode));
  ticketCache = { ticket: data.ticket, expireAt: Date.now() + (data.expires_in || 7200) * 1000 };
  return ticketCache.ticket;
}

/** 生成 wx.config 注入签名。url 必须是当前页面完整地址（不含 # 及其后部分） */
async function jsSdkSign(url) {
  const c = getConfig();
  const ticket = await getJsApiTicket();
  const nonceStr = crypto.randomBytes(8).toString('hex');
  const timestamp = Math.floor(Date.now() / 1000);
  const str = 'jsapi_ticket=' + ticket + '&noncestr=' + nonceStr + '&timestamp=' + timestamp + '&url=' + url;
  const signature = crypto.createHash('sha1').update(str).digest('hex');
  return { appId: c.appId, timestamp, nonceStr, signature };
}

/**
 * 发送订阅通知（新接口 sendNewSubscribeMsg）
 * templateKey  对应配置 templates 的键
 * data         逻辑数据对象，如 { order, title, location, remark }
 * 模板字段映射由配置 templates[key].fields 定义：{ 模板字段名: 逻辑键 }
 * 例：{ "thing1": "order", "thing2": "title", "thing3": "location", "thing4": "remark" }
 */
async function sendSubscribe(templateKey, openid, data, pageUrl) {
  const c = getConfig();
  const tpl = (c.templates || {})[templateKey];
  if (!tpl || !tpl.id || !openid) return { sent: false, reason: '未配置模板或未绑定微信' };
  const accessToken = await getAccessToken();
  const payload = { touser: openid, template_id: tpl.id, data: {} };
  if (pageUrl || c.subscribePage) payload.page = pageUrl || c.subscribePage;

  const fields = tpl.fields || {};
  Object.keys(fields).forEach(fieldName => {
    const logicalKey = fields[fieldName];
    if (data[logicalKey] != null) {
      // 微信对 thing/phrase/character_string 等类型有长度限制，统一截断到 20 字符
      payload.data[fieldName] = { value: String(data[logicalKey]).slice(0, 20) };
    }
  });

  const r = await fetch('https://api.weixin.qq.com/cgi-bin/message/subscribe/bizsend?access_token=' + encodeURIComponent(accessToken), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const out = await r.json();
  if (out.errcode === 0) return { sent: true };
  return { sent: false, reason: (out.errmsg || out.errcode) + '' };
}

// 供前端开放标签使用的模板 ID 列表（去重，且只取有 id 的）
function subscribeTemplates() {
  const c = getConfig();
  const map = c.templates || {};
  const out = [];
  const seen = {};
  Object.keys(map).forEach(k => {
    const id = map[k] && map[k].id;
    if (id && !seen[id]) { seen[id] = 1; out.push(id); }
  });
  return out;
}

module.exports = {
  getConfig, reload, isEnabled, baseUrl, authorizeUrl, codeToIdentity, getUserInfo,
  getAccessToken, getJsApiTicket, jsSdkSign, sendSubscribe, subscribeTemplates
};
