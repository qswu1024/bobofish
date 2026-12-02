// 数据访问层：MOCK 模式走本地演示数据；接入云开发后走云函数 api
const config = require('../config/index.js');
const mock = require('./mock');

function call(action, data) {
  data = data || {};
  // 商家登录后自动携带管理凭证（云函数对写操作校验）
  let token = null;
  try { token = wx.getStorageSync('merchantToken'); } catch (e) { token = null; }
  if (token) data = Object.assign({}, data, { adminToken: token });
  if (config.MOCK) {
    // 同步异常转 rejected Promise，避免页面 loading 永不关闭
    try { return Promise.resolve(mock.handle(action, data)); }
    catch (e) { console.error('[mock]', action, e); return Promise.reject(e); }
  }
  // 云函数调用加超时兜底：网络卡住时 promise 永远不 settle，
  // 页面就会一直停在「支付中 / 加载中」，这里 20 秒强制结束
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('网络超时，请稍后重试'));
    }, 20000);
    wx.cloud.callFunction({ name: 'api', data: { action, data } }).then(r => {
      if (settled) return;
      settled = true; clearTimeout(timer); resolve(r.result);
    }).catch(e => {
      if (settled) return;
      settled = true; clearTimeout(timer); reject(e);
    });
  });
}

module.exports = { call };
