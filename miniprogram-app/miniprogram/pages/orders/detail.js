// 订单详情：状态时间线 + 明细 + 未支付继续支付 / 再来一单
const api = require('../../utils/api');
const util = require('../../utils/util');
const pay = require('../../utils/pay');

Page({
  data: { o: null, steps: [], curStep: 0, showTimeline: false, statusGray: false, cancelReason: '', items: [], loading: true, needPay: false, paying: false, canRefund: false, refunding: false, err: '' },
  onLoad(q) { this.no = q.no; this.fromMerchant = q.m === '1'; },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    this.setData({ loading: true, err: '' });
    api.call('order.detail', { no: this.no }).then(r => {
      const o = (r && r.order) || null;
      if (!o) { this.setData({ loading: false, o: null, err: (r && r.msg) || '订单不存在或已过期' }); return; }
      // 与商家端流转一致：外送 待接单→制作中→配送中→已完成
      // curStep = 已完成的步数：待接单=1、制作中=2、待取餐/配送中=3、已完成=4
      // 原来用 steps.indexOf(status)，而「待接单/制作中/配送中」根本不在数组里，所以永远只亮第一个点
      const steps = o.type === '外送'
        ? ['下单成功', '商家已接单', '配送中', '已完成']
        : ['下单成功', '商家已接单', '待取餐', '已完成'];
      const STEP_MAP = { '待接单': 1, '制作中': 2, '待取餐': 3, '配送中': 3, '已完成': 4 };
      const curStep = STEP_MAP[o.status] || 0;
      // 未支付还没有「下单成功」；已取消/已退款是终态，流程图没有意义
      const isDead = o.status === '已取消' || o.status === '已退款';
      const showTimeline = !isDead && o.paid !== false && curStep > 0;
      const items = (o.items || []).map(it => ({
        key: it.key, name: it.name, spec: it.spec, qty: it.qty,
        priceText: util.fmt((it.price || 0) * (it.qty || 0))
      }));
      this.setData({
        loading: false, o,
        steps, curStep, showTimeline,
        statusGray: isDead,
        cancelReason: o.cancelReason || '',
        items,
        // 时间统一用 createTime 格式化：不信任库里可能写错的 time 字符串
        timeText: o.timeText || util.fmtTime(o.createTime) || o.time || '',
        refundTimeText: o.refundTime ? util.fmtTime(o.refundTime) : '',
        subtotalText: util.fmt(o.subtotal || 0),
        memberOffText: o.memberOff > 0 ? '-' + util.fmt(o.memberOff) : '',
        couponOffText: o.couponOff > 0 ? '-' + util.fmt(o.couponOff) + (o.couponName ? '（' + o.couponName + '）' : '') : '',
        deductText: o.deduct > 0 ? '-' + util.fmt(o.deduct) : '',
        feeText: o.fee > 0 ? util.fmt(o.fee) : '',
        packFeeText: o.packFee > 0 ? util.fmt(o.packFee) : '',
        // 打包费带盒数：商家/顾客一眼看出「2 个大盒 + 2 个米饭盒」是怎么算的
        packFeeLabel: (() => {
          const parts = [];
          if (o.packPot > 0) parts.push('大盒×' + o.packPot);
          if (o.packRice > 0) parts.push('米饭盒×' + o.packRice);
          return parts.length ? '打包费（' + parts.join('、') + '）' : '打包费';
        })(),
        payTypeText: o.payType || (o.paid === false ? '未支付' : ''),
        totalText: util.fmt(o.total || 0),
        needPay: o.paid === false && o.status === '待支付',
        // 已支付且商家还没接单 → 用户可自助退款；从商家端进来的（?m=1）只要没退过都能退
        canRefund: o.paid === true && (o.status === '待接单' || (this.fromMerchant && o.status !== '已退款'))
      });
      wx.setNavigationBarTitle({ title: '订单 ' + o.no });
    }).catch(e => {
      // 不要把失败笼统显示成「订单不存在」，把原因带出来
      const msg = (e && (e.msg || e.errMsg)) || '加载失败，请重试';
      this.setData({ loading: false, o: null, err: msg });
    });
  },

  // 未支付订单继续支付：微信 / 余额二选一
  payNow() {
    if (this.data.paying) return;
    wx.showActionSheet({
      itemList: ['微信支付', '余额支付'],
      success: r => this.doPay(r.tapIndex === 1 ? 'balance' : 'wechat'),
      fail: () => {}
    });
  },
  doPay(kind) {
    const o = this.data.o;
    if (!o) return;
    const useBalance = kind === 'balance' ? (o.total || 0) : 0;
    this.setData({ paying: true });
    wx.showLoading({ title: '支付中', mask: true });
    pay.start({ bizType: 'order', no: this.no, useBalance }).then(res => {
      wx.hideLoading();
      this.setData({ paying: false });
      if (res && res.user) getApp().globalData.user = res.user;
      wx.showToast({ title: '支付成功', icon: 'success' });
      this.load();
    }).catch(e => {
      wx.hideLoading();
      this.setData({ paying: false });
      if (e && e.pending) { wx.showToast({ title: '支付确认中，请稍后刷新', icon: 'none' }); this.load(); return; }
      pay.showError(e, '支付失败');
    });
  },
  cancelOrder() {
    wx.showModal({
      title: '取消订单',
      content: '取消后本单优惠券与积分不会被扣减，确定取消吗？',
      success: r => {
        if (!r.confirm) return;
        api.call('order.cancel', { no: this.no }).then(() => {
          wx.showToast({ title: '订单已取消', icon: 'none' });
          this.load();
        }).catch(() => wx.showToast({ title: '取消失败，请重试', icon: 'none' }));
      }
    });
  },
  // 申请退款：微信支付的走微信原路退回，余额支付的加回余额，积分/券一并回滚
  refundOrder() {
    const o = this.data.o;
    if (!o || this.data.refunding) return;
    wx.showModal({
      title: '申请退款',
      content: '将按原支付方式退回 ' + util.fmt(o.total || 0) + '（微信支付约 1~3 个工作日到账），本单获得的积分与使用的优惠券会一并回滚，确定退款吗？',
      confirmText: '退款',
      confirmColor: '#e4393c',
      success: r => {
        if (!r.confirm) return;
        this.setData({ refunding: true });
        wx.showLoading({ title: '退款中', mask: true });
        api.call('order.refund', { no: this.no }).then(res => {
          wx.hideLoading();
          this.setData({ refunding: false });
          if (res && res.ok === false) {
            wx.showModal({ title: '退款失败', content: res.msg || '请稍后重试或联系商家', showCancel: false });
            return;
          }
          wx.showToast({ title: '已退款 ' + util.fmt((res && res.refundAmount) || o.total), icon: 'none' });
          this.load();
        }).catch(e => {
          wx.hideLoading();
          this.setData({ refunding: false });
          wx.showModal({ title: '退款失败', content: (e && (e.msg || e.errMsg)) || '网络异常，请重试', showCancel: false });
        });
      }
    });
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
      if (it.cat === '主食' || it.cat === '打包盒') {
        const ex = (menu.extras || []).find(x => x.name === it.name && (x.cat || '') === it.cat);
        return ex ? ex.price : 0;
      }
      return 0;
    };
    getApp().globalData.cart = (o.items || []).map(it => Object.assign({}, it, { price: priceOf(it) }));
    wx.switchTab({ url: '/pages/menu/index' });
  }
});
