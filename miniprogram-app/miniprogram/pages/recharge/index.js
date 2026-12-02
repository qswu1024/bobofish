// 余额充值：充值档位（充X送Y）+ 自定义金额 + 充值记录
const api = require('../../utils/api');
const util = require('../../utils/util');
const pay = require('../../utils/pay');

Page({
  data: { user: null, balanceText: '', rcOn: true, tiers: [], sel: 0, custom: '', logs: [], paying: false },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu && menu.rules) {
      const r = menu.rules;
      this.setData({ rcOn: !!r.rcOn, tiers: r.rcTiers || [] });
    }
    if (app.globalData.user) this.render(app.globalData.user);
    api.call('user.get').then(r2 => {
      const u = r2 && r2.user;
      if (u) { app.globalData.user = u; this.render(u); }
    });
    api.call('user.rechargeLogs').then(r2 => this.setData({ logs: (r2 && r2.logs) || [] }));
  },
  render(u) { this.setData({ user: u, balanceText: (Math.floor(u.balance * 100) / 100).toFixed(2) + '元' }); },
  pick(e) { this.setData({ sel: Number(e.currentTarget.dataset.i), custom: '' }); },
  onCustom(e) { this.setData({ custom: e.detail.value, sel: -1 }); },
  pay() {
    if (this.data.paying) return;
    // 注意：这里的变量不能叫 pay，否则会把顶部引入的支付模块 pay 覆盖掉（pay.start 就不是函数了）
    const tier = this.data.sel >= 0 ? this.data.tiers[this.data.sel] : null;
    let amount = 0;
    let gift = 0;
    if (tier) {
      amount = Number(tier.r) || 0;
      if (this.data.rcOn) gift = Number(tier.g) || 0;
    } else {
      amount = Math.floor(Number(this.data.custom) || 0);
    }
    if (amount < 1) { wx.showToast({ title: '请输入有效金额', icon: 'none' }); return; }

    wx.showModal({
      title: '确认充值',
      content: '本次充值 ' + amount + ' 元' + (tier && gift > 0 ? '，到账 ' + (amount + gift) + ' 元（含赠送 ' + gift + ' 元）' : '') + '。确认支付？',
      success: r => {
        if (!r.confirm) return;
        if (this.data.paying) return;
        this.setData({ paying: true });
        wx.showLoading({ title: '支付中', mask: true });
        // 无论成功失败都要关掉 loading / 复位状态，避免卡在「支付中」
        const done = () => {
          try { wx.hideLoading(); } catch (err) {}
          this.setData({ paying: false });
        };
        let task;
        try {
          task = pay.start({ bizType: 'recharge', pay: amount });
        } catch (err) {
          done();
          pay.showError(err, '支付未完成');
          return;
        }
        task.then(() => {
          done();
          wx.showToast({ title: '充值成功', icon: 'success' });
          this.load();
        }).catch(e => {
          done();
          if (e && e.pending) { this.load(); wx.showToast({ title: '支付确认中，请稍后刷新', icon: 'none' }); return; }
          pay.showError(e, '支付未完成');
        });
      }
    });
  }
});
