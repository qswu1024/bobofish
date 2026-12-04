// 我的：资产卡 + 功能入口 + 商家管理（仅授权手机号可见）
const api = require('../../utils/api');
const util = require('../../utils/util');
const config = require('../../config/index.js');

// 商家管理白名单（与商家登录页一致）
const ADMIN_PHONES = ['13349117787', '13882709647'];
// 演示模式下用户手机号是掩码显示，同步匹配掩码形式
const ADMIN_MASKED = ['133****7787', '138****9647'];

function isAdminPhone(u) {
  if (!u) return false;
  const ph = String(u.phone || '');
  if (ADMIN_PHONES.indexOf(ph) > -1) return true;
  if (ADMIN_MASKED.indexOf(ph) > -1) return true;
  // 已通过商家登录页登录的设备也可见
  try { if (wx.getStorageSync('merchantLogged')) return true; } catch (e) {}
  return false;
}

Page({
  data: { user: null, balanceText: '', points: 0, couponCount: 0, showMerchant: false, pending: 0 },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    if (app.globalData.user) this.render(app.globalData.user);
    api.call('user.get').then(r => {
      const u = r && r.user;
      if (u) {
        // 管理员标识：云端由云函数按 superman openid 白名单返回（顶层字段），演示模式在 user 对象内
        if (r && typeof r.isAdmin === 'boolean') u.isAdmin = r.isAdmin;
        app.globalData.user = u;
        this.render(u);
      }
    });
  },
  // 未处理订单数：入口上挂红角标，店长/店员打开小程序一眼看到还有几单没接
  loadPending() {
    api.call('order.pending').then(r => {
      this.setData({ pending: (r && r.ok !== false && Number(r.pending)) || 0 });
    }).catch(() => {});
  },
  render(u) {
    const showMerchant = !!(u.isAdmin || isAdminPhone(u));
    this.setData({
      user: u,
      balanceText: (Math.floor(u.balance * 100) / 100).toFixed(2) + '元',
      points: u.points || 0,
      couponCount: util.couponCount(u),
      // 仅管理员可见商家管理：云端以 superman openid 白名单为准；演示模式按演示账号/商家登录态
      showMerchant
    }, () => { if (showMerchant) this.loadPending(); else this.setData({ pending: 0 }); });
  },
  go(e) { wx.navigateTo({ url: e.currentTarget.dataset.url }); },

  goOrders() { wx.switchTab({ url: '/pages/orders/index' }); },
  login() {
    const u = this.data.user;
    // 云端模式：openID 已作为唯一标识，启动时已自动建号/读号，此处同步最新资料
    if (!config.MOCK) {
      api.call('user.login', {}).then(r => {
        if (r && r.user) getApp().globalData.user = r.user;
        this.load();
        if (r && r.user && !r.user.phone) wx.showToast({ title: '账号已就绪，手机号待授权绑定', icon: 'none' });
      });
      return;
    }
    if (u && u.logged) return;
    wx.showModal({
      title: '演示登录', content: '使用演示账号（133****7787）登录？',
      success: r => { if (r.confirm) api.call('user.login', { phone: '13349117787' }).then(() => this.load()); }
    });
  }
});
