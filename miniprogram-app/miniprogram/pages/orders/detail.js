// 订单详情：状态时间线 + 明细 + 再来一单
const api = require('../../utils/api');
const util = require('../../utils/util');

Page({
  data: { o: null, steps: [], curStep: 0, items: [], loading: true },
  onLoad(q) { this.no = q.no; },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    api.call('order.detail', { no: this.no }).then(r => {
      const o = r && r.order;
      if (!o) { this.setData({ loading: false, o: null }); return; }
      // 与商家端流转一致：外送 待接单→制作中→配送中→已完成
      const steps = o.type === '外送'
        ? ['下单成功', '商家已接单', '配送中', '已完成']
        : ['下单成功', '商家已接单', '待取餐', '已完成'];
      const inSteps = steps.indexOf(o.status);
      const curStep = inSteps > -1 ? inSteps + 1 : 1;
      const items = (o.items || []).map(it => ({
        key: it.key, name: it.name, spec: it.spec, qty: it.qty,
        priceText: util.fmt((it.price || 0) * (it.qty || 0))
      }));
      this.setData({
        loading: false, o,
        steps, curStep,
        items,
        subtotalText: util.fmt(o.subtotal || 0),
        memberOffText: o.memberOff > 0 ? '-' + util.fmt(o.memberOff) : '',
        couponOffText: o.couponOff > 0 ? '-' + util.fmt(o.couponOff) + (o.couponName ? '（' + o.couponName + '）' : '') : '',
        deductText: o.deduct > 0 ? '-' + util.fmt(o.deduct) : '',
        feeText: o.fee > 0 ? util.fmt(o.fee) : '',
        payTypeText: o.payType || (o.paid === false ? '未支付' : ''),
        totalText: util.fmt(o.total || 0)
      });
      wx.setNavigationBarTitle({ title: '订单 ' + o.no });
    }).catch(() => this.setData({ loading: false, o: null }));
  },
  payNow() {
    const o = this.data.o;
    if (!o || o.paid || this.data.paying) return;
    this.setData({ paying: true });
    wx.showLoading({ title: '支付中', mask: true });
    // 与结算页一致：模拟支付环境默认微信支付；接入商户号后可在此扩展支付方式选择
    api.call('order.pay', { no: o.no, method: '微信', balanceUse: 0 }).then(res => {
      wx.hideLoading();
      if (res && res.ok === false) { wx.showToast({ title: res.msg || '支付失败', icon: 'none' }); this.setData({ paying: false }); return; }
      if (res && res.user) getApp().globalData.user = res.user;
      wx.showToast({ title: '支付成功', icon: 'success' });
      this.load();
    }).catch(() => { wx.hideLoading(); wx.showToast({ title: '网络异常，请重试', icon: 'none' }); this.setData({ paying: false }); });
  },
  again() {
    const o = this.data.o;
    if (!o) return;
    const menu = getApp().globalData.menu || {};
    // 价格兜底：老订单条目可能无 price 或缺 zone，按当前菜单重新计价
    const priceOf = it => {
      if (typeof it.price === 'number' && it.price > 0) return it.price;
      if (it.cat === '锅底') { const g = (menu.guodi || []).find(x => x.name === it.name); return g ? g.price : 0; }
      if (it.cat === '配菜柜') {
        let zn = it.zone || parseInt(it.spec, 10) || 0;
        let z = (menu.zones || []).find(x => x.zone === zn);
        if (!z) z = (menu.zones || []).find(x => (x.items || []).some(v => (typeof v === 'string' ? v : v.name) === it.name));
        return z ? z.price : 0;
      }
      if (it.cat === '饮料') { const dk = (menu.drinks || []).find(x => x.name === it.name); return dk ? dk.price : 0; }
      if (it.cat === '套餐') { const pk = (menu.packs || []).find(x => x.name === it.name); return pk ? pk.price : 0; }
      return 0;
    };
    getApp().globalData.cart = (o.items || []).map(it => Object.assign({}, it, { price: priceOf(it) }));
    wx.switchTab({ url: '/pages/menu/index' });
  }
});
