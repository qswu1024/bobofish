// 会员中心：权益说明 + 开通/续费（8元/月）
const api = require('../../utils/api');
const util = require('../../utils/util');
const pay = require('../../utils/pay');

Page({
  data: { user: null, fee: 8, discount: 88, maxOff: 5, mon: 3, wed: 5, monText: '3.00元', wedText: '5.00元', buying: false },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    const app = getApp();
    const menu = app.globalData.menu;
    if (menu && menu.rules) {
      const r = menu.rules;
      this.setData({ fee: r.fee, discount: r.discount, maxOff: r.maxOff, mon: r.mon, wed: r.wed, monText: util.fmt(r.mon), wedText: util.fmt(r.wed) });
    }
    if (app.globalData.user) this.render(app.globalData.user);
    api.call('user.get').then(r2 => {
      const u = r2 && r2.user;
      if (u) { app.globalData.user = u; this.render(u); }
    });
  },
  render(u) { this.setData({ user: u }); },
  buy() {
    if (this.data.buying) return;
    const u = this.data.user;
    const renew = !!(u && u.member);
    wx.showModal({
      title: renew ? '续费会员' : '开通会员',
      content: '本月会员费 ' + this.data.fee + '元，权益：全单' + this.data.discount + '折（最高减' + this.data.maxOff + '元）；生效日起一个月内每周一发 ' + this.data.mon + ' 元、每周三发 ' + this.data.wed + ' 元抵用券（仅对应日期可用，限抵一份券面额内的配菜/饮料），可与' + this.data.discount + '折叠加：先抵扣后打折。确认支付？',
      success: r => {
        if (!r.confirm) return;
        if (this.data.buying) return;
        this.setData({ buying: true });
        wx.showLoading({ title: '支付中', mask: true });
        // 无论成功失败都要关掉 loading / 复位状态，避免卡在「支付中」
        const done = () => {
          try { wx.hideLoading(); } catch (err) {}
          this.setData({ buying: false });
        };
        let task;
        try {
          task = pay.start({ bizType: 'member' });
        } catch (err) {
          done();
          pay.showError(err, '支付未完成');
          return;
        }
        task.then(() => {
          done();
          wx.showToast({ title: renew ? '续费成功' : '开通成功', icon: 'success' });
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
