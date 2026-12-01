// 商家设置：门店信息 + 会员/积分规则 + 调试工具 + 退出登录
const api = require('../../utils/api');
const config = require('../../config/index.js');
const nav = require('./nav');

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), {
    cur: '/pages/merchant/settings',
    store: null, rules: null, saving: false,
    showDebug: !!config.DEBUG, busy: false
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
  /* ============ 调试工具（config.DEBUG 为 false 时整块隐藏） ============ */
  // 支付自检：用 1 分钱测试单直接向微信下单，看微信原始应答（不会真扣钱，下单后立即关单）
  payCheck() {
    if (config.MOCK) { wx.showToast({ title: '演示模式不走真实支付', icon: 'none' }); return; }
    if (this.data.busy) return;
    this.setData({ busy: true });
    wx.showLoading({ title: '正在向微信下单', mask: true });
    api.call('pay.debug').then(r => {
      wx.hideLoading();
      this.setData({ busy: false });
      console.log('[pay.debug]', r);
      if (!r || typeof r.ok === 'undefined') {
        wx.showModal({ title: '支付自检', content: '云端返回异常，可能云函数还没上传最新代码：\n' + JSON.stringify(r), showCancel: false });
        return;
      }
      const info = r.info || {};
      const lines = [
        r.ok ? '结论：微信已受理，下单链路正常' : '结论：被微信拒绝',
        '商户号：' + (info.mchId || '-') + '　环境：' + (info.envId || '-'),
        'openid：' + (r.openid || '-')
      ];
      if (r.hint) lines.push('建议：' + r.hint);
      if (r.error) lines.push('异常：' + r.error);
      if (r.raw) lines.push('原始应答：' + JSON.stringify(r.raw));
      const text = lines.join('\n');
      wx.showModal({
        title: '支付自检结果',
        content: text.length > 600 ? text.slice(0, 600) + '…' : text,
        confirmText: '复制全文', cancelText: '关闭',
        success: m => { if (m.confirm) wx.setClipboardData({ data: JSON.stringify(r, null, 2) }); }
      });
    }).catch(e => {
      wx.hideLoading();
      this.setData({ busy: false });
      wx.showModal({
        title: '支付自检失败', showCancel: false,
        content: '云函数调用失败，先确认已「上传并部署」api 云函数。\n' + ((e && (e.errMsg || e.message)) || '')
      });
    });
  },
  // 0.01 元测试锅底：真机小额支付验证用，测试完请点「移除测试商品」
  addTestDish() { this.toggleTestDish(false); },
  removeTestDish() { this.toggleTestDish(true); },
  toggleTestDish(remove) {
    if (config.MOCK) { wx.showToast({ title: '演示模式请直接改 mock 数据', icon: 'none' }); return; }
    if (this.data.busy) return;
    this.setData({ busy: true });
    wx.showLoading({ title: remove ? '删除中' : '添加中', mask: true });
    api.call('debug.testDish', { remove }).then(r => {
      if (!r || r.ok === false) {
        wx.hideLoading();
        this.setData({ busy: false });
        wx.showToast({ title: (r && r.msg) || '操作失败', icon: 'none' });
        return;
      }
      // 菜单缓存在 globalData，刷新一下点餐页才能看到新商品
      return api.call('menu.get').then(m => {
        getApp().globalData.menu = m;
        wx.hideLoading();
        this.setData({ busy: false });
        wx.showToast({
          title: remove ? ('已删除 ' + (r.removed || 0) + ' 个测试商品') : '已添加 0.01 元测试锅底',
          icon: 'none'
        });
      });
    }).catch(() => {
      wx.hideLoading();
      this.setData({ busy: false });
      wx.showToast({ title: '调用失败，检查云函数是否已部署', icon: 'none' });
    });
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
