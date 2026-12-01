// 商家端公共导航数据与跳转
// 云端模式下每个管理页 onShow 均经 guard() 触发云端管理员身份复核（openid 是否在 superman 名单）
const config = require('../../config/index.js');
const api = require('../../utils/api');
const notify = require('../../utils/notify');

const NAV = [
  { url: '/pages/merchant/home', name: '工作台', ico: '📊' },
  { url: '/pages/merchant/orders', name: '订单', ico: '📋' },
  { url: '/pages/merchant/dishes', name: '菜品', ico: '🍲' },
  { url: '/pages/merchant/cabinet', name: '配菜柜', ico: '🥬' },
  { url: '/pages/merchant/mkt', name: '营销', ico: '🎯' },
  { url: '/pages/merchant/members', name: '会员', ico: '👥' },
  { url: '/pages/merchant/settings', name: '设置', ico: '⚙️' }
];

// 会话内管理员复核缓存：null=未验证 true=已通过 false=已拒绝
let adminChecked = null;

module.exports = {
  NAV,
  data() { return { nav: NAV, cur: '' }; },
  go(e) {
    const url = e.currentTarget.dataset.url;
    if (url === this.data.cur) return;
    wx.redirectTo({ url });
  },
  guard() {
    if (!wx.getStorageSync('merchantLogged')) {
      wx.redirectTo({ url: '/pages/merchant/login' });
      return false;
    }
    if (!config.MOCK) {
      if (adminChecked === false) {
        wx.redirectTo({ url: '/pages/merchant/login' });
        return false;
      }
      if (adminChecked === null) {
        adminChecked = undefined; // 防并发重复请求
        api.call('merchant.check').then(r => {
          if (r && r.isAdmin) {
            adminChecked = true;
          } else {
            adminChecked = false;
            wx.showToast({ title: '管理员身份已失效', icon: 'none' });
            setTimeout(() => wx.redirectTo({ url: '/pages/merchant/login' }), 600);
          }
        }).catch(() => { adminChecked = null; });
      }
    }
    // 新订单语音播报：每个管理页 onShow 均同步一次（有未处理订单则每1分钟连续播报两次）
    notify.sync();
    return true;
  }
};
