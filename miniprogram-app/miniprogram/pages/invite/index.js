// 邀请有礼：邀请码 + 复制 + 分享 + 记录
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  // newUserCoupon 先给 0：菜单规则没读到时宁可不显示券文案，也不要先亮一个假的「10 元」
  data: { code: '', count: 0, records: [], inviterPoints: 500, newUserCoupon: 0 },
  onLoad() { this.load(); },
  onShow() { this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    // 邀请文案里的新人券面额跟随后台配置，0 元（停发）时不显示券相关文案
    if (menu && menu.rules) {
      const nr = util.normRules(menu.rules);
      this.setData({ inviterPoints: nr.inviterPoints, newUserCoupon: nr.newUserCoupon });
    }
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
