// 商家订单管理：状态筛选 + 接单/出餐/完成
const api = require('../../utils/api');
const util = require('../../utils/util');
const nav = require('./nav');
const TABS = ['全部', '待接单', '制作中', '待取餐', '配送中', '已完成'];

Page(Object.assign({}, nav, {
  data: Object.assign(nav.data(), { tabs: TABS, cur: '/pages/merchant/orders', tab: '全部', orders: [], shown: [], loading: true }),
  onShow() {
    if (!nav.guard()) return;
    this.setData({ cur: '/pages/merchant/orders' });
    this.load();
  },
  load() {
    this.setData({ loading: true });
    api.call('order.merchantList').then(r => {
      const orders = ((r && r.orders) || []).map(o => {
        const count = (o.items || []).reduce((s, i) => s + i.qty, 0);
        const first = o.items && o.items[0];
        return {
          no: o.no, status: o.status, type: o.type, tableNo: o.tableNo, time: o.time,
          title: first ? first.name + ' ×' + first.qty : '订单',
          more: (o.pickupCode ? '取餐码 ' + o.pickupCode + ((o.items || []).length > 1 ? ' · 等' + count + '件' : '') : ((o.items || []).length > 1 ? '等' + count + '件' : '')),
          totalText: util.fmt(o.total || 0),
          act: o.status === '待接单' ? '接单' : (o.status === '制作中' ? (o.type === '外送' ? '开始配送' : '出餐') : (o.status === '待取餐' || o.status === '配送中') ? '完成' : '')
        };
      });
      this.setData({ orders, loading: false });
      this.filter();
    }).catch(() => this.setData({ loading: false }));
  },
  filter() {
    const t = this.data.tab;
    this.setData({ shown: t === '全部' ? this.data.orders : this.data.orders.filter(o => o.status === t) });
  },
  pick(e) { this.setData({ tab: e.currentTarget.dataset.t }); this.filter(); },
  act(e) {
    const no = e.currentTarget.dataset.no;
    const o = this.data.orders.find(x => x.no === no);
    if (!o || !o.act) return;
    const to = o.act === '接单' ? '制作中'
      : o.act === '开始配送' ? '配送中'
      : o.act === '出餐' ? '待取餐' : '已完成';
    api.call('order.updateStatus', { no, status: to }).then(() => {
      wx.showToast({ title: '已更新为「' + to + '」', icon: 'none' });
      this.load();
    });
  },
  detail(e) { wx.navigateTo({ url: '/pages/orders/detail?no=' + e.currentTarget.dataset.no }); }
}));
