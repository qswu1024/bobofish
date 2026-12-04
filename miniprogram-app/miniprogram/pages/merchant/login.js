// 商家登录
// 演示模式（MOCK）：手机号 + 口令本地校验，手机号决定角色（店长 / 店员）
// 云端模式：角色由云函数按 openid 现算——superman 名单 = 店长，staff 名单 = 店员
const config = require('../../config/index.js');
const api = require('../../utils/api');
const role = require('../../utils/role');
const notify = require('../../utils/notify');

// 演示账号：店长拥有后台全部功能；店员只有订单 / 菜品 / 配菜柜
const OWNER_PHONES = ['13349117787', '13882709647'];
const STAFF_PHONES = ['13500001111'];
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
      // 云端模式：角色在云端判定（openid 是否在 superman / staff 名单中）
      wx.showLoading({ title: '验证中', mask: true });
      api.call('merchant.check').then(r => {
        wx.hideLoading();
        if (r && r.isAdmin) {
          role.set(r.role);
          wx.setStorageSync('merchantLogged', true);
          wx.setStorageSync('merchantToken', ADMIN_TOKEN); // 仅作页面跳转标记，云端鉴权不依赖它
          notify.setRole(r.role); // 登录成功即开启「未处理订单」提醒（每 1 分钟两次）
          wx.showToast({ title: '验证通过 · ' + (r.roleName || role.label()), icon: 'none' });
          setTimeout(() => this.go(), 400);
        } else if (r && r.configured === false) {
          wx.showToast({ title: '云端未配置 superman 店长名单', icon: 'none' });
        } else {
          wx.showToast({ title: '当前微信不在商家名单中', icon: 'none' });
        }
      }).catch(() => { wx.hideLoading(); wx.showToast({ title: '网络异常，请重试', icon: 'none' }); });
      return;
    }
    // 演示模式：本地校验
    const phone = (this.data.phone || '').trim();
    if (!/^1\d{10}$/.test(phone)) { wx.showToast({ title: '请输入11位手机号', icon: 'none' }); return; }
    const isOwner = OWNER_PHONES.indexOf(phone) > -1;
    const isStaff = STAFF_PHONES.indexOf(phone) > -1;
    if (!isOwner && !isStaff) { wx.showToast({ title: '该手机号无商家管理权限', icon: 'none' }); return; }
    if (this.data.pwd !== ADMIN_PWD) { wx.showToast({ title: '登录口令错误', icon: 'none' }); return; }
    role.set(isOwner ? 'owner' : 'staff');
    wx.setStorageSync('merchantLogged', true);
    wx.setStorageSync('merchantPhone', phone);
    wx.setStorageSync('merchantToken', ADMIN_TOKEN);
    notify.setRole(isOwner ? 'owner' : 'staff');
    wx.showToast({ title: '登录成功 · ' + (isOwner ? '店长' : '店员'), icon: 'none' });
    setTimeout(() => this.go(), 400);
  },
  go() { wx.redirectTo({ url: role.homeUrl() }); }
});
