// 订单列表：tabs 全部/待接单/制作中/待取餐/已完成
const api = require('../../utils/api');
const util = require('../../utils/util');
const TABS = ['全部', '待支付', '待接单', '制作中', '待取餐', '已完成', '已退款'];

Page({
  data: { tabs: TABS, cur: '全部', orders: [], shown: [], loading: true },
  onShow() { this.load(); this.setData({ cartCount: util.cartCount() }); },
  goCart: util.goCart,
  load() {
    this.setData({ loading: true });
    api.call('order.list').then(r => {
      const orders = ((r && r.orders) || []).map(o => {
        const first = o.items && o.items[0];
        const count = (o.items || []).reduce((s, i) => s + i.qty, 0);
        return {
          no: o.no, status: o.status,
          // 优先用 createTime 重新格式化：老订单的 time 字符串可能因云端时区写错
          time: util.fmtTime(o.createTime) || o.time || '',
          refunded: o.status === '已退款',
          done: o.status === '已完成',
          title: first ? first.name + (first.spec ? '（' + first.spec + '）' : '') : '订单',
          more: (o.pickupCode ? '取餐码 ' + o.pickupCode + ((o.items || []).length > 1 ? ' · 等' + count + '件' : '') : ((o.items || []).length > 1 ? '等' + count + '件' : '')),
          totalText: util.fmt(o.total || 0),
          payTotal: o.payTotal || o.total || 0
        };
      });
      this.setData({ orders, loading: false });
      this.filter();
    }).catch(() => this.setData({ loading: false, orders: [], shown: [] }));
  },
  filter() {
    const c = this.data.cur;
    this.setData({ shown: c === '全部' ? this.data.orders : this.data.orders.filter(o => o.status === c) });
  },
  pick(e) { this.setData({ cur: e.currentTarget.dataset.t }); this.filter(); },
  goDetail(e) { wx.navigateTo({ url: '/pages/orders/detail?no=' + e.currentTarget.dataset.no }); },
  goMenu() { wx.switchTab({ url: '/pages/menu/index' }); }
});
