// 邀请有礼：邀请码 + 复制 + 分享 + 记录
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { code: '', count: 0, records: [], inviterPoints: 500, newUserCoupon: 10 },
  onLoad() { this.load(); },
  onShow() { this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu && menu.rules) this.setData({ inviterPoints: menu.rules.inviterPoints, newUserCoupon: menu.rules.newUserCoupon });
    api.call('invite.info').then(r => {
      this.setData({ code: (r && r.code) || '', count: (r && r.count) || 0, records: (r && r.records) || [] });
    });
  },
  copy() {
    if (!this.data.code) return;
    wx.setClipboardData({ data: this.data.code });
  },
  onShareAppMessage() {
    return {
      title: '辣想想啵啵鱼 · 邀你尝鲜，首单有礼！',
      path: '/pages/home/index?inviter=' + this.data.code
    };
  }
});
