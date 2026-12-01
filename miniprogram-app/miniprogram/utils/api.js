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
  return wx.cloud.callFunction({ name: 'api', data: { action, data } }).then(r => r.result);
}

module.exports = { call };
