// 商家端公共导航数据与跳转
// 两级权限：店长（全部）/ 店员（仅订单、菜品、配菜柜）
// 云端模式下每个管理页 onShow 均经 guard() 触发云端角色复核（openid 在 superman / staff 名单）
const config = require('../../config/index.js');
const api = require('../../utils/api');
const notify = require('../../utils/notify');
const role = require('../../utils/role');

// ownerOnly: true 的页面店员看不到也进不去（云端对应接口同样只放行店长）
const NAV = [
  { url: '/pages/merchant/home', name: '工作台', ico: '📊', ownerOnly: true },
  { url: '/pages/merchant/orders', name: '订单', ico: '📋' },
  { url: '/pages/merchant/tables', name: '桌码', ico: '📱', ownerOnly: true },
  { url: '/pages/merchant/dishes', name: '菜品', ico: '🍲' },
  { url: '/pages/merchant/cabinet', name: '配菜柜', ico: '🥬' },
  { url: '/pages/merchant/mkt', name: '营销', ico: '🎯', ownerOnly: true },
  { url: '/pages/merchant/members', name: '会员', ico: '👥', ownerOnly: true },
  { url: '/pages/merchant/settings', name: '设置', ico: '⚙️', ownerOnly: true }
];

// 会话内商家身份复核缓存：null=未验证 true=已通过 false=已拒绝
let adminChecked = null;

function navFor(isOwner) {
  return NAV.filter(n => isOwner || !n.ownerOnly);
}

module.exports = {
  NAV,
  navFor,
  data() {
    const owner = role.isOwner();
    return { nav: navFor(owner), cur: '', isOwner: owner, roleName: role.label() };
  },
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
    // 本页是否允许当前角色访问：店长全开，店员只有订单 / 菜品 / 配菜柜
    if (!role.canVisit(role.currentPage())) {
      wx.showToast({ title: '店员无此权限，仅店长可进入', icon: 'none' });
      setTimeout(() => wx.redirectTo({ url: '/pages/merchant/orders' }), 600);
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
            // 以云端角色为准：本地存的可能是旧值（店长把人降成店员，或换了手机登录）
            if (r.role && r.role !== role.get()) {
              role.set(r.role);
              if (!role.isOwner()) wx.redirectTo({ url: '/pages/merchant/orders' });
            }
          } else {
            adminChecked = false;
            wx.showToast({ title: '商家身份已失效', icon: 'none' });
            setTimeout(() => wx.redirectTo({ url: '/pages/merchant/login' }), 600);
          }
        }).catch(() => { adminChecked = null; });
      }
    }
    // 未处理订单提醒：全局常驻（打开小程序就响，见 utils/notify.js），这里进页面时强制复核一次
    notify.sync();
    return true;
  }
};
