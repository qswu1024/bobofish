// 商家登录
// 演示模式（MOCK）：白名单手机号 + 口令本地校验
// 云端模式：管理员以云函数环境变量 superman 中的 openid 白名单为准，登录时云端逐一验证
const config = require('../../config/index.js');
const api = require('../../utils/api');

const ADMIN_PHONES = ['13349117787', '13882709647'];
const ADMIN_PWD = '198973';
const ADMIN_TOKEN = 'LAXN_ADMIN_198973';

Page({
  data: { phone: '', pwd: '', ok: false, mock: true },
  onLoad() {
    this.setData({ ok: !!wx.getStorageSync('merchantLogged'), mock: config.MOCK });
    if (this.data.ok) this.go();
  },
  onPhone(e) { this.setData({ phone: e.detail.value }); },
  onPwd(e) { this.setData({ pwd: e.detail.value }); },
  login() {
    if (!config.MOCK) {
      // 云端模式：身份验证在云端完成（调用者 openid 是否在 superman 白名单中）
      wx.showLoading({ title: '验证中', mask: true });
      api.call('merchant.check').then(r => {
        wx.hideLoading();
        if (r && r.isAdmin) {
          wx.setStorageSync('merchantLogged', true);
          wx.setStorageSync('merchantToken', ADMIN_TOKEN); // 仅作页面跳转标记，云端鉴权不依赖它
          wx.showToast({ title: '验证通过', icon: 'success' });
          setTimeout(() => this.go(), 400);
        } else if (r && r.configured === false) {
          wx.showToast({ title: '云端未配置 superman 管理员名单', icon: 'none' });
        } else {
          wx.showToast({ title: '当前微信不在管理员名单中', icon: 'none' });
        }
      }).catch(() => { wx.hideLoading(); wx.showToast({ title: '网络异常，请重试', icon: 'none' }); });
      return;
    }
    // 演示模式：本地校验
    const phone = (this.data.phone || '').trim();
    if (!/^1\d{10}$/.test(phone)) { wx.showToast({ title: '请输入11位手机号', icon: 'none' }); return; }
    if (ADMIN_PHONES.indexOf(phone) < 0) { wx.showToast({ title: '该手机号无商家管理权限', icon: 'none' }); return; }
    if (this.data.pwd !== ADMIN_PWD) { wx.showToast({ title: '登录口令错误', icon: 'none' }); return; }
    wx.setStorageSync('merchantLogged', true);
    wx.setStorageSync('merchantPhone', phone);
    wx.setStorageSync('merchantToken', ADMIN_TOKEN);
    wx.showToast({ title: '登录成功', icon: 'success' });
    setTimeout(() => this.go(), 400);
  },
  go() { wx.redirectTo({ url: '/pages/merchant/home' }); }
});
