// 我的积分：余额 + 规则 + 明细
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { points: 0, earnPerYuan: 1, pointsPerYuan: 100, maxDeductRatio: 50, logs: [] },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu && menu.rules) {
      const r = menu.rules;
      this.setData({ earnPerYuan: r.earnPerYuan, pointsPerYuan: r.pointsPerYuan, maxDeductRatio: r.maxDeductRatio });
    }
    if (app.globalData.user) this.setData({ points: app.globalData.user.points || 0 });
    api.call('user.pointsLog').then(r => this.setData({ logs: (r && r.logs) || [] }));
  }
});
