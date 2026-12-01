// 商家设置：门店信息 + 会员/积分规则 + 退出登录
const api = require('../../utils/api');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/settings',
    store: null, rules: null, saving: false
  }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/settings' });
    this.load();
  },
  load() {
    api.call('menu.get').then(m => {
      getApp().globalData.menu = m;
      this.setData({ store: Object.assign({}, m.store), rules: Object.assign({}, m.rules) });
    });
  },
  fStore(e) {
    const k = e.currentTarget.dataset.k;
    const store = Object.assign({}, this.data.store);
    store[k] = e.detail.value;
    this.setData({ store });
  },
  fRules(e) {
    const k = e.currentTarget.dataset.k;
    const rules = Object.assign({}, this.data.rules);
    rules[k] = Number(e.detail.value) || 0;
    this.setData({ rules });
  },
  togOpen() {
    const store = Object.assign({}, this.data.store);
    store.open = !store.open;
    this.setData({ store });
    api.call('settings.save', { store: { open: store.open } }).then(() => {
      wx.showToast({ title: store.open ? '已开门营业' : '已打烊', icon: 'none' });
    });
  },
  save() {
    if (this.data.saving) return;
    const s = this.data.store, r = this.data.rules;
    this.setData({ saving: true });
    api.call('settings.save', {
      store: {
        hours: s.hours, minOrder: Number(s.minOrder) || 0,
        deliveryFee: Number(s.deliveryFee) || 0, phone: s.phone, addr: s.addr, notice: s.notice
      },
      rules: {
        discount: Number(r.discount) || 0, maxOff: Number(r.maxOff) || 0, fee: Number(r.fee) || 0,
        mon: Number(r.mon) || 0, wed: Number(r.wed) || 0,
        earnPerYuan: Number(r.earnPerYuan) || 1, pointsPerYuan: Number(r.pointsPerYuan) || 100,
        maxDeductRatio: Number(r.maxDeductRatio) || 50,
        newUserCoupon: Number(r.newUserCoupon) || 0, inviterPoints: Number(r.inviterPoints) || 0
      }
    }).then(() => {
      this.setData({ saving: false });
      wx.showToast({ title: '设置已保存', icon: 'success' });
      this.load();
    }).catch(() => this.setData({ saving: false }));
  },
  logout() {
    wx.showModal({
      title: '退出商家管理？',
      success: r => {
        if (!r.confirm) return;
        wx.removeStorageSync('merchantLogged');
        wx.redirectTo({ url: '/pages/merchant/login' });
      }
    });
  }
}));
